"""SQLite persistence for SPECTRE.

Design goals given ~50-60 frames/sec:

* **Batched ingest writes** — the pipeline buffers frames, board lifecycle
  lines, ap_info and threats and calls :meth:`write_batch` on a timer from a
  worker thread, one transaction per flush, never one INSERT per frame.
* **Reads never wait for writes** — one locked writer connection, plus a
  read-only connection per thread for every read (see :class:`Store`).
* **Rolling retention** — raw ``frames`` are pruned to a time window; the
  device / AP inventory, threats and summaries are kept long-term.
* **Disk guard** — if the data partition crosses a usage threshold, the raw
  window is trimmed aggressively so the box never fills.

Only the standard library is used (``sqlite3``) so the storage + detection core
runs without any pip install (handy for the local smoke test).

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
import threading
import time
import urllib.parse
from typing import Any, Iterable, Optional

from .models import FRAME_COLUMNS, Event, Threat, SEVERITY
from .query import Query, fts_expression, parse_query
from .roles import PROBED_CAP, ROLE_FILTERS

log = logging.getLogger(__name__)

# Rows per write-lock hold when pruning or upserting, so a big batch never holds
# the lock long enough to keep the ingest flush waiting.
PRUNE_CHUNK = 5000
UPSERT_CHUNK = 500

# Inventory sort orders. Ties break on last_seen, then the key, so a poll never
# reshuffles equal rows; a missing RSSI sorts last in both directions.
SORTS = {
    "recent": "last_seen DESC",
    "rssi_desc": "(last_rssi IS NULL), last_rssi DESC, last_seen DESC",
    "rssi_asc": "(last_rssi IS NULL), last_rssi ASC, last_seen DESC",
    "beacons": "beacons DESC, last_seen DESC",
}
BANDS = {"all", "2.4", "5"}
# An AP is trusted when the evil-twin allowlist names its exact BSSID. Read live:
# access_points.is_known is only rewritten when a beacon arrives, so it goes stale
# for an AP trusted or untrusted while quiet.
# An inferred AP (#207, heard only through client data) is never trusted until a
# beacon confirms it, so a hand-added allowlist entry applies once one arrives.
_TRUSTED = ("observed_via='beacon' AND upper(bssid) IN (SELECT upper(bssid) "
            "FROM known_networks WHERE bssid IS NOT NULL)")
_AP_COLUMNS = ("bssid,ssid,band,channels,first_seen,last_seen,last_rssi,beacons,"
               f"observed_via,({_TRUSTED}) AS is_known")
INFERRED_FILTERS = ("show", "hide")
# A device MAC has AP evidence when it beacons (any access_points row) or Known
# Networks names it. Role is derived from that and the ToDS data count on every
# read (#205), so a late beacon or an allowlist edit needs no reclassify step.
_AP_EVIDENCE = ("(EXISTS (SELECT 1 FROM access_points a WHERE a.bssid = devices.mac)"
                " OR upper(devices.mac) IN (SELECT upper(bssid) FROM known_networks"
                " WHERE bssid IS NOT NULL))")
# One bound parameter: the client-evidence minimum.
_ROLE_SQL = (f"(CASE WHEN {_AP_EVIDENCE} THEN (CASE WHEN coalesce(client_frames,0) >= ?"
             " THEN 'both' ELSE 'ap' END) ELSE 'client' END)")
# Role filter -> condition on the role expression (None = no filter).
_ROLE_WHERE = {"clients": "!= 'ap'", "client": "= 'client'", "ap": "= 'ap'",
               "both": "= 'both'", "all": None}
# (table, key column, SSID column) per inventory kind.
_INV = {"devices": ("devices", "mac", "last_probed_ssid"),
        "aps": ("access_points", "bssid", "ssid")}


# Device columns an inventory read returns. `last_ssid` stays in the table (no
# destructive migration) but is retired (#206): what a device probes for and
# the AP it is connected to are separate fields.
_DEVICE_COLUMNS = ("mac,first_seen,last_seen,bands,last_rssi,min_rssi,max_rssi,frames,"
                   "is_random,client_frames,assoc_bssid,assoc_seen,last_probed_ssid,"
                   "probed_ssids")
# The connected AP's SSID, read now so a beacon heard later fills it in.
_ASSOC_SSID = ("(SELECT nullif(a.ssid,'') FROM access_points a"
               " WHERE a.bssid = devices.assoc_bssid) AS assoc_ssid")
# Each probed SSID of a device row (a JSON array; anything else reads as none).
_PROBED_EACH = ("json_each(CASE WHEN json_valid(devices.probed_ssids)"
                " AND json_type(devices.probed_ssids) = 'array'"
                " THEN devices.probed_ssids ELSE '[]' END)")


def _probed_list(raw: Any) -> list[str]:
    """A stored ``probed_ssids`` value as a list of SSIDs; [] when it is not a
    JSON array of strings."""
    try:
        v = json.loads(raw) if isinstance(raw, str) else None
    except ValueError:
        return []
    if not isinstance(v, list) or not all(isinstance(x, str) for x in v):
        return []
    return v


def _norm_sql(col: str) -> str:
    return f"lower(replace(replace({col},':',''),'-',''))"


def _key_forms(mac: str) -> list[str]:
    """A full 12-hex MAC term as it may be stored: keys are uppercase, in the
    separator form the radio sent. Matching these hits the primary key."""
    u = mac.upper()
    pairs = [u[i:i + 2] for i in range(0, 12, 2)]
    return [":".join(pairs), "-".join(pairs), u]


def _split_macs(macs: Iterable[str]) -> tuple[list[str], list[str]]:
    """(full MACs, partial MACs). A full MAC is an exact key lookup; a partial
    one is a contains match, one pass over the table."""
    full = [m for m in macs if len(m) == 12]
    return full, [m for m in macs if len(m) != 12]


def _like_escape(term: str) -> str:
    return term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS frames (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at REAL    NOT NULL,
    sensor_id  TEXT,
    band       TEXT,
    frame_type TEXT,
    ch         INTEGER,
    rssi       INTEGER,
    seq        INTEGER,
    uptime_ms  INTEGER,
    src        TEXT,
    dst        TEXT,
    bssid      TEXT,
    ssid       TEXT
);
CREATE INDEX IF NOT EXISTS idx_frames_ts    ON frames(received_at);
CREATE INDEX IF NOT EXISTS idx_frames_bssid ON frames(bssid);
CREATE INDEX IF NOT EXISTS idx_frames_type  ON frames(frame_type);

CREATE TABLE IF NOT EXISTS devices (
    mac         TEXT PRIMARY KEY,
    first_seen  REAL,
    last_seen   REAL,
    bands       TEXT,          -- comma list
    last_rssi   INTEGER,
    min_rssi    INTEGER,
    max_rssi    INTEGER,
    frames      INTEGER DEFAULT 0,
    is_random   INTEGER DEFAULT 0,
    last_ssid   TEXT,             -- retired (#206): no longer written or read
    client_frames INTEGER DEFAULT 0,  -- ToDS data frames sent (#205)
    assoc_bssid TEXT,             -- AP of the newest data frame to/from it (#206)
    assoc_seen  REAL,
    last_probed_ssid TEXT,
    probed_ssids TEXT             -- JSON array, most recent first, capped
);

CREATE TABLE IF NOT EXISTS access_points (
    bssid       TEXT PRIMARY KEY,
    ssid        TEXT,
    band        TEXT,
    channels    TEXT,          -- comma list
    first_seen  REAL,
    last_seen   REAL,
    last_rssi   INTEGER,
    beacons     INTEGER DEFAULT 0,
    is_known    INTEGER DEFAULT 0,
    observed_via TEXT DEFAULT 'beacon'  -- 'beacon' or 'data' (inferred, #207)
);

CREATE TABLE IF NOT EXISTS known_networks (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    ssid   TEXT,
    bssid  TEXT,
    band   TEXT,
    note   TEXT,
    added_at REAL
);

CREATE TABLE IF NOT EXISTS threats (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        REAL NOT NULL,
    rule      TEXT,
    severity  TEXT,
    rank      INTEGER,
    title     TEXT,
    band      TEXT,
    bssid     TEXT,
    ssid      TEXT,
    src       TEXT,
    detail    TEXT,           -- JSON
    wazuh_sent INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_threats_ts ON threats(ts);

CREATE TABLE IF NOT EXISTS summaries (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    ts        REAL NOT NULL,
    payload   TEXT             -- JSON
);
CREATE INDEX IF NOT EXISTS idx_summaries_ts ON summaries(ts);

-- Board lifecycle lines (boot, sniffer_started, channel_sweep_complete).
-- Same retention as raw frames.
CREATE TABLE IF NOT EXISTS board_events (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at REAL NOT NULL,
    sensor_id   TEXT,
    band        TEXT,
    kind        TEXT,
    payload     TEXT             -- JSON
);
CREATE INDEX IF NOT EXISTS idx_board_events_ts ON board_events(received_at);
-- The console reads the newest row of each kind per board.
CREATE INDEX IF NOT EXISTS idx_board_events_sensor_kind ON board_events(sensor_id, kind);

-- One row per ap_info line from the v2 firmware: an AP's advertised security
-- and capabilities, on first sighting, on change and periodically. Typed
-- columns for the common questions, the whole line in payload. Same retention
-- as raw frames.
CREATE TABLE IF NOT EXISTS ap_info (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    received_at REAL NOT NULL,
    sensor_id   TEXT,
    band        TEXT,
    bssid       TEXT,
    why         TEXT,            -- new | changed | periodic
    ch          INTEGER,         -- channel the radio was on
    ds_ch       INTEGER,         -- channel the AP advertises
    ssid        TEXT,
    sec         TEXT,
    pmf         TEXT,            -- none | capable | required
    wpa1        INTEGER,
    ht          INTEGER,
    vht         INTEGER,
    he          INTEGER,
    eht         INTEGER,
    wps         INTEGER,
    hash        TEXT,
    payload     TEXT             -- JSON
);
CREATE INDEX IF NOT EXISTS idx_ap_info_ts    ON ap_info(received_at);
CREATE INDEX IF NOT EXISTS idx_ap_info_bssid ON ap_info(bssid);

CREATE TABLE IF NOT EXISTS config (
    key       TEXT PRIMARY KEY,
    value     TEXT,            -- JSON-encoded
    encrypted INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS users (
    username  TEXT PRIMARY KEY,
    pwd_hash  TEXT,
    salt      TEXT,
    created_at REAL
);

CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    username   TEXT,
    created_at REAL,
    expires_at REAL
);
"""


# ── Search index builders ──────────────────────────────────────────────
# Each returns (text, label, sub, band): `text` is tokenized/indexed; the rest
# are stored UNINDEXED for rendering results without a join. MACs/BSSIDs are also
# indexed colon-stripped so a partial like "2a2fd0" prefix-matches.
# Columns added to `frames` for the v2 firmware, in FRAME_COLUMNS order.
# `_migrate` adds whichever are missing, so a fresh database and an upgraded one
# end up with the same columns in the same order. Never reorder or remove.
_FRAME_V2_COLUMNS = (
    ("sub", "INTEGER"), ("nf", "INTEGER"), ("phy", "TEXT"), ("mcs", "INTEGER"),
    ("bw", "INTEGER"), ("rate", "INTEGER"), ("ts_us", "INTEGER"), ("sn", "INTEGER"),
    ("fc_flags", "INTEGER"), ("dur", "INTEGER"), ("reason", "INTEGER"),
    ("auth_alg", "INTEGER"), ("auth_seq", "INTEGER"), ("status", "INTEGER"),
    ("eapol", "INTEGER"), ("probe_fp", "TEXT"), ("ouis", "TEXT"),
)
# Columns added to `devices` after the first release, added by `_migrate`.
_DEVICE_ADDED_COLUMNS = (("client_frames", "INTEGER DEFAULT 0"), ("assoc_bssid", "TEXT"),
                         ("assoc_seen", "REAL"), ("last_probed_ssid", "TEXT"),
                         ("probed_ssids", "TEXT"))
# Every AP stored before #207 came from a beacon, so the column defaults to it.
_AP_ADDED_COLUMNS = (("observed_via", "TEXT DEFAULT 'beacon'"),)
# Defaults for device dict keys a caller may leave out.
_DEVICE_DEFAULTS = {"client_frames": 0, "assoc_bssid": None, "assoc_seen": None,
                    "last_probed_ssid": None, "probed_ssids": None}
_INSERT_FRAME = (f"INSERT INTO frames({','.join(FRAME_COLUMNS)}) "
                 f"VALUES({','.join('?' * len(FRAME_COLUMNS))})")

# A board's newest rx_total readings of one kind, newest first. Walks the
# (sensor_id, kind) index backwards, so it never sorts a board's whole retention window,
# and stops after RX_WALK_FACTOR rows per reading wanted: a v1 board's rows carry no
# rx_total, and filtering without that bound would parse all of them on every poll.
RX_WALK_FACTOR = 4
_RX_HISTORY_SQL = (
    "SELECT received_at, json_extract(payload,'$.rx_total') AS rx FROM ("
    "SELECT id, received_at, payload FROM board_events"
    " WHERE sensor_id=? AND kind=? ORDER BY id DESC LIMIT ?)"
    " WHERE json_type(payload,'$.rx_total') IN ('integer','real')"
    " ORDER BY id DESC LIMIT ?")
_AP_INFO_BOOLS = ("wpa1", "ht", "vht", "he", "eht", "wps")


def _flag(v: Any) -> Optional[int]:
    return int(v) if isinstance(v, bool) else None


def _int_or_none(v: Any) -> Optional[int]:
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def _str_or_none(v: Any) -> Optional[str]:
    return v if isinstance(v, str) and v else None


def _norm(mac: Optional[str]) -> str:
    return (mac or "").replace(":", "")


def _device_index(d: dict) -> tuple[str, str, str, str]:
    mac = d.get("mac") or ""
    ssid = d.get("last_probed_ssid") or ""
    probed = " ".join(_probed_list(d.get("probed_ssids")))
    rnd = "random randomized" if d.get("is_random") else ""
    return (" ".join(p for p in (mac, _norm(mac), ssid, probed, rnd) if p),
            ssid or mac, mac, d.get("bands") or "")


def _ap_index(a: dict) -> tuple[str, str, str, str]:
    bssid = a.get("bssid") or ""
    ssid = a.get("ssid") or ""
    ch = a.get("channels") or ""
    return (f"{bssid} {_norm(bssid)} {ssid} ch{ch}".strip(), ssid or bssid,
            bssid, a.get("band") or "")


def _threat_index(title: Optional[str], rule: Optional[str], severity: Optional[str],
                  band: Optional[str], bssid: Optional[str], ssid: Optional[str],
                  src: Optional[str]) -> tuple[str, str, str, str]:
    text = " ".join(x for x in (title, rule, severity, bssid, _norm(bssid),
                                ssid, src) if x).strip()
    return (text, title or rule or "threat", rule or "", band or "")


def _known_index(ssid: Optional[str], bssid: Optional[str],
                 band: Optional[str]) -> tuple[str, str, str, str]:
    return (f"{ssid or ''} {bssid or ''} {_norm(bssid)}".strip(),
            ssid or bssid or "known", bssid or "any BSSID", band or "")


class Store:
    """Thread-safe SQLite wrapper.

    One writer connection, guarded by ``_lock``, takes every write. Reads go
    through a read-only connection per thread (:meth:`_read`) and never take the
    lock: in WAL mode they read the last committed state while a write is in
    progress, so a slow API query cannot hold up ingest.
    """

    def __init__(self, path: str) -> None:
        self.path = path
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        # check_same_thread=False: the writer is used from the asyncio loop and
        # from worker threads; the lock serializes them.
        self._db = sqlite3.connect(path, check_same_thread=False)
        self._db.row_factory = sqlite3.Row
        self._lock = threading.Lock()
        with self._lock:
            self._db.execute("PRAGMA journal_mode=WAL")
            self._db.execute("PRAGMA synchronous=NORMAL")
            self._db.execute("PRAGMA foreign_keys=ON")
            self._db.executescript(_SCHEMA)
            self._migrate()
            self._db.commit()
        self._local = threading.local()
        self._readers: list[tuple[threading.Thread, sqlite3.Connection]] = []
        self._readers_lock = threading.Lock()
        # Full-text search index (FTS5). Created separately so a SQLite build
        # without FTS5 degrades to a LIKE fallback rather than failing startup.
        self._fts = self._init_fts()
        if self._fts:
            self._reindex_all()

    def _read(self) -> sqlite3.Connection:
        """This thread's read-only connection, opened on first use."""
        db = getattr(self._local, "db", None)
        if db is None:
            uri = "file:" + urllib.parse.quote(os.path.abspath(self.path)) + "?mode=ro"
            # check_same_thread=False only so another thread can close it.
            db = sqlite3.connect(uri, uri=True, check_same_thread=False, timeout=5.0)
            db.row_factory = sqlite3.Row
            self._local.db = db
            with self._readers_lock:
                # Worker threads come and go (an idle pool thread exits); close
                # what dead threads left behind so connections never pile up.
                for owner, old in [r for r in self._readers if not r[0].is_alive()]:
                    old.close()
                self._readers = [r for r in self._readers if r[0].is_alive()]
                self._readers.append((threading.current_thread(), db))
        return db

    def _migrate(self) -> None:
        """Bring an older database up to the current schema. Idempotent.

        ``CREATE TABLE IF NOT EXISTS`` never changes an existing table, so new
        ``frames`` columns are added here. ``ADD COLUMN`` with no default only
        rewrites the schema, not the rows, so it is instant on a large table;
        existing rows read the new columns as NULL. Caller holds the lock.
        """
        for table, columns in (("frames", _FRAME_V2_COLUMNS),
                               ("devices", _DEVICE_ADDED_COLUMNS),
                               ("access_points", _AP_ADDED_COLUMNS)):
            have = {r[1] for r in self._db.execute(f"PRAGMA table_info({table})")}
            for name, sql_type in columns:
                if name not in have:
                    self._db.execute(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}")
                    log.info("migrated %s: added column %s", table, name)

    # ── Frames (high volume, batched) ──────────────────────────────────
    def insert_frames(self, events: Iterable[Event]) -> int:
        rows = [e.to_row() for e in events]
        if not rows:
            return 0
        with self._lock:
            self._db.executemany(_INSERT_FRAME, rows)
            self._db.commit()
        return len(rows)

    def recent_frames(self, limit: int = 200, band: Optional[str] = None,
                      frame_type: Optional[str] = None) -> list[dict]:
        q = "SELECT received_at,sensor_id,band,frame_type,ch,rssi,src,dst,bssid,ssid FROM frames"
        clauses, args = [], []
        if band:
            clauses.append("band=?"); args.append(band)
        if frame_type:
            clauses.append("frame_type=?"); args.append(frame_type.upper())
        if clauses:
            q += " WHERE " + " AND ".join(clauses)
        q += " ORDER BY id DESC LIMIT ?"; args.append(limit)
        rows = self._read().execute(q, args).fetchall()
        return [dict(r) for r in rows]

    # ── Inventory upserts (batched from the pipeline's dirty maps) ─────
    def upsert_devices(self, devices: list[dict]) -> None:
        if not devices:
            return
        for i in range(0, len(devices), UPSERT_CHUNK):
            with self._lock:
                for d in devices[i:i + UPSERT_CHUNK]:
                    # A fresh in-memory row (after a restart) knows nothing yet, so
                    # evidence merges: the larger count, the newer association, and
                    # the stored probes while the fresh list is empty.
                    row = self._db.execute(
                        "INSERT INTO devices(mac,first_seen,last_seen,bands,last_rssi,"
                        "min_rssi,max_rssi,frames,is_random,client_frames,assoc_bssid,"
                        "assoc_seen,last_probed_ssid,probed_ssids) "
                        "VALUES(:mac,:first_seen,:last_seen,:bands,:last_rssi,"
                        ":min_rssi,:max_rssi,:frames,:is_random,:client_frames,"
                        ":assoc_bssid,:assoc_seen,:last_probed_ssid,:probed_ssids) "
                        "ON CONFLICT(mac) DO UPDATE SET "
                        "last_seen=excluded.last_seen, bands=excluded.bands, "
                        # A receive-only row has no RSSI of its own (#206), and
                        # SQLite's MIN/MAX of a NULL is NULL: keep what is known.
                        "last_rssi=coalesce(excluded.last_rssi,devices.last_rssi), "
                        "min_rssi=coalesce(MIN(devices.min_rssi,excluded.min_rssi),"
                        "devices.min_rssi,excluded.min_rssi), "
                        "max_rssi=coalesce(MAX(devices.max_rssi,excluded.max_rssi),"
                        "devices.max_rssi,excluded.max_rssi), "
                        "frames=excluded.frames, "
                        "client_frames=MAX(coalesce(devices.client_frames,0),"
                        "excluded.client_frames), "
                        "assoc_bssid=CASE WHEN excluded.assoc_seen > "
                        "coalesce(devices.assoc_seen,0) THEN excluded.assoc_bssid "
                        "ELSE devices.assoc_bssid END, "
                        "assoc_seen=CASE WHEN excluded.assoc_seen > "
                        "coalesce(devices.assoc_seen,0) THEN excluded.assoc_seen "
                        "ELSE devices.assoc_seen END, "
                        "probed_ssids=CASE WHEN excluded.probed_ssids IS NULL OR "
                        "excluded.probed_ssids = '[]' THEN devices.probed_ssids "
                        "ELSE excluded.probed_ssids END, "
                        "last_probed_ssid=coalesce(excluded.last_probed_ssid,"
                        "devices.last_probed_ssid) "
                        "RETURNING mac,last_probed_ssid,probed_ssids,is_random,bands",
                        {**_DEVICE_DEFAULTS, **d,
                         "probed_ssids": self._merged_probes(d)}).fetchone()
                    if self._fts:
                        # Index the merged row, so stored probes stay searchable.
                        self._fts_put("device", d["mac"], _device_index(dict(row)))
                self._db.commit()

    def _merged_probes(self, d: dict) -> Optional[str]:
        """The fresh probed list ahead of the stored history it does not repeat,
        capped. After a restart the in-memory list holds only new probes, so
        writing it alone would cut the history to them. Caller holds the lock;
        one primary-key read, on the flush worker, only when there are probes."""
        fresh = _probed_list(d.get("probed_ssids"))
        if not fresh:
            return d.get("probed_ssids")
        row = self._db.execute("SELECT probed_ssids FROM devices WHERE mac=?",
                               (d["mac"],)).fetchone()
        stored = _probed_list(row[0]) if row else []
        return json.dumps((fresh + [s for s in stored if s not in fresh])[:PROBED_CAP])

    def upsert_aps(self, aps: list[dict]) -> None:
        if not aps:
            return
        for i in range(0, len(aps), UPSERT_CHUNK):
            with self._lock:
                for a in aps[i:i + UPSERT_CHUNK]:
                    # Merge, never downgrade (#207): a beacon wins over data, and
                    # an empty SSID (an inferred or fresh row) keeps the stored one.
                    row = self._db.execute(
                        "INSERT INTO access_points(bssid,ssid,band,channels,first_seen,"
                        "last_seen,last_rssi,beacons,is_known,observed_via) "
                        "VALUES(:bssid,:ssid,:band,:channels,:first_seen,:last_seen,"
                        ":last_rssi,:beacons,:is_known,:observed_via) "
                        "ON CONFLICT(bssid) DO UPDATE SET "
                        "ssid=CASE WHEN coalesce(excluded.ssid,'')='' "
                        "THEN access_points.ssid ELSE excluded.ssid END, "
                        "band=excluded.band, "
                        "channels=excluded.channels, last_seen=excluded.last_seen, "
                        "last_rssi=excluded.last_rssi, beacons=excluded.beacons, "
                        "is_known=excluded.is_known, "
                        "observed_via=CASE WHEN access_points.observed_via='beacon' "
                        "OR excluded.observed_via='beacon' THEN 'beacon' ELSE 'data' END "
                        "RETURNING bssid,ssid,channels,band",
                        {"observed_via": "beacon", **a}).fetchone()
                    if self._fts:
                        # Index the merged row, so a kept SSID stays searchable.
                        self._fts_put("ap", a["bssid"], _ap_index(dict(row)))
                self._db.commit()

    def get_ap(self, bssid: str) -> Optional[dict]:
        """One stored AP row by exact BSSID, or None (#207 restart seeding)."""
        row = self._read().execute(
            f"SELECT {_AP_COLUMNS} FROM access_points WHERE bssid=?", (bssid,)).fetchone()
        return dict(row) if row else None

    def list_devices(self, limit: int = 500, since: Optional[float] = None,
                     until: Optional[float] = None, *, q: Optional[Query] = None,
                     band: str = "all", muted: Optional[Iterable[str]] = None,
                     sort: str = "recent", role: str = "clients",
                     client_min: int = 5, assoc_expiry: float = 300.0,
                     now: Optional[float] = None) -> list[dict]:
        """Scoped device list. ``muted`` is the set to filter TO (None = no filter).
        ``role`` filters on the derived role (default: clients, i.e. not pure APs);
        ``client_min`` is the ToDS data count that makes an AP also a client.
        An association older than ``assoc_expiry`` seconds at ``now`` reads as
        null (the stored fields are kept)."""
        if sort == "beacons":
            raise ValueError("devices have no beacon count")
        rows = self._list_inventory("devices", limit, since, until, q=q, band=band,
                                    muted=muted, sort=sort, role=role,
                                    client_min=client_min)
        now = time.time() if now is None else now
        for r in rows:
            if r["assoc_seen"] is None or now - r["assoc_seen"] > assoc_expiry:
                r["assoc_bssid"] = r["assoc_seen"] = r["assoc_ssid"] = None
            r["probed_ssids"] = _probed_list(r["probed_ssids"])
        return rows

    def list_aps(self, limit: int = 500, since: Optional[float] = None,
                 until: Optional[float] = None, *, q: Optional[Query] = None,
                 band: str = "all", trusted: bool = False,
                 sort: str = "recent", inferred: str = "show") -> list[dict]:
        """Scoped AP list. ``inferred="hide"`` leaves out APs heard only through
        client data (#207)."""
        return self._list_inventory("aps", limit, since, until, q=q, band=band,
                                    trusted=trusted, sort=sort, inferred=inferred)

    def _inventory_where(self, kind: str, since: Optional[float], until: Optional[float],
                         q: Optional[Query] = None, band: str = "all",
                         muted: Optional[Iterable[str]] = None,
                         trusted: bool = False, role: str = "all",
                         client_min: int = 5,
                         inferred: str = "show") -> tuple[list[str], list]:
        """WHERE clauses for a scoped, searched, filtered inventory read.
        `since` = last_seen >= (active), `until` = last_seen < (archived).
        `role` applies to devices only."""
        if band not in BANDS:
            raise ValueError(f"unknown band {band!r}")
        if role not in ROLE_FILTERS:
            raise ValueError(f"unknown role {role!r}")
        if inferred not in INFERRED_FILTERS:
            raise ValueError(f"unknown inferred filter {inferred!r}")
        _table, key, ssid = _INV[kind]
        clauses: list[str] = []
        args: list = []
        if since is not None:
            clauses.append("last_seen>=?"); args.append(since)
        if until is not None:
            clauses.append("last_seen<?"); args.append(until)
        if q is not None and (q.macs or q.text):
            # (any MAC term) OR (all text terms)
            ors: list[str] = []
            full, partial = _split_macs(q.macs)
            if full:
                forms = [f for m in full for f in _key_forms(m)]
                ors.append(f"{key} IN ({','.join('?' * len(forms))})")
                args.extend(forms)
            for m in partial:
                ors.append(f"{_norm_sql(key)} LIKE ? ESCAPE '\\'")
                args.append(f"%{_like_escape(m)}%")
            if q.text:
                ands = []
                probed = ("OR EXISTS(SELECT 1 FROM " + _PROBED_EACH +
                          " WHERE lower(value) LIKE ? ESCAPE '\\') "
                          if kind == "devices" else "")
                for t in q.text:
                    ands.append(f"(lower(coalesce({ssid},'')) LIKE ? ESCAPE '\\' "
                                f"{probed}"
                                f"OR lower({key}) LIKE ? ESCAPE '\\' "
                                f"OR {_norm_sql(key)} LIKE ? ESCAPE '\\')")
                    pat = f"%{_like_escape(t)}%"
                    args.extend([pat] * (4 if probed else 3))
                ors.append("(" + " AND ".join(ands) + ")")
            clauses.append("(" + " OR ".join(ors) + ")")
        if band != "all":
            if kind == "devices":
                clauses.append("(',' || coalesce(bands,'') || ',') LIKE ?")
                args.append(f"%,{band}%")
            else:
                clauses.append("coalesce(band,'') LIKE ?")
                args.append(f"{band}%")
        if muted is not None:
            macs = sorted({str(m).upper() for m in muted if m})
            if macs:
                clauses.append(f"upper(mac) IN ({','.join('?' * len(macs))})")
                args.extend(macs)
            else:
                clauses.append("0")
        if trusted:
            clauses.append(f"({_TRUSTED})")
        if kind == "aps" and inferred == "hide":
            clauses.append("observed_via='beacon'")
        if kind == "devices" and _ROLE_WHERE[role] is not None:
            clauses.append(f"{_ROLE_SQL} {_ROLE_WHERE[role]}")
            args.append(int(client_min))
        return clauses, args

    def _list_inventory(self, kind: str, limit: int, since: Optional[float],
                        until: Optional[float], *, q: Optional[Query] = None,
                        band: str = "all", muted: Optional[Iterable[str]] = None,
                        trusted: bool = False, sort: str = "recent",
                        role: str = "all", client_min: int = 5,
                        inferred: str = "show") -> list[dict]:
        if sort not in SORTS:
            raise ValueError(f"unknown sort {sort!r}")
        table, key, _ssid = _INV[kind]
        clauses, where_args = self._inventory_where(kind, since, until, q, band, muted,
                                                    trusted, role, client_min, inferred)
        if kind == "aps":
            cols, args = _AP_COLUMNS, []
        else:
            cols, args = f"{_DEVICE_COLUMNS}, {_ASSOC_SSID}, {_ROLE_SQL} AS role", \
                [int(client_min)]
        args += where_args
        sql = f"SELECT {cols} FROM {table}"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += f" ORDER BY {SORTS[sort]}, {key} LIMIT ?"; args.append(limit)
        rows = self._read().execute(sql, args).fetchall()
        return [dict(r) for r in rows]

    def inventory_coverage(self, kind: str, q: Query, since: Optional[float],
                           until: Optional[float], *, band: str = "all",
                           muted: Optional[Iterable[str]] = None,
                           trusted: bool = False, role: str = "clients",
                           client_min: int = 5, inferred: str = "show") -> dict:
        """Which MAC terms of a list match no row in this scope with these filters,
        and which of those the other inventory table holds (same scope, no filters
        but the Devices tab's default role, so a pure AP is never pointed there).
        ``role`` applies when *kind* is devices."""
        missing = self._terms_missing(kind, q.macs, since, until, band=band,
                                      muted=muted, trusted=trusted, role=role,
                                      client_min=client_min, inferred=inferred)
        other = "aps" if kind == "devices" else "devices"
        absent_there = set(self._terms_missing(other, tuple(missing), since, until,
                                               role="clients", client_min=client_min))
        return {"asked": len(q.macs), "missing": missing,
                "other_tab": [m for m in missing if m not in absent_there],
                "truncated": q.truncated}

    def _terms_missing(self, kind: str, macs: tuple[str, ...], since: Optional[float],
                       until: Optional[float], **filters) -> list[str]:
        if not macs:
            return []
        table, key, _ssid = _INV[kind]
        base, base_args = self._inventory_where(kind, since, until, **filters)
        full, partial = _split_macs(macs)
        hit: set[str] = set()
        if full:
            forms = [f for m in full for f in _key_forms(m)]
            where = base + [f"{key} IN ({','.join('?' * len(forms))})"]
            rows = self._read().execute(
                f"SELECT {key} FROM {table} WHERE {' AND '.join(where)}",
                base_args + forms).fetchall()
            hit |= {r[0].lower().replace(":", "").replace("-", "") for r in rows}
        if partial:
            exists, args = [], []
            for m in partial:
                where = base + [f"{_norm_sql(key)} LIKE ? ESCAPE '\\'"]
                exists.append(f"EXISTS(SELECT 1 FROM {table} WHERE {' AND '.join(where)})")
                args.extend(base_args + [f"%{_like_escape(m)}%"])
            row = self._read().execute("SELECT " + ", ".join(exists), args).fetchone()
            hit |= {m for m, found in zip(partial, tuple(row)) if found}
        return [m for m in macs if m not in hit]

    # ── Threats ────────────────────────────────────────────────────────
    def insert_threat(self, t: Threat, wazuh_sent: bool = False) -> int:
        with self._lock:
            row_id = self._insert_threat(t, wazuh_sent)
            self._db.commit()
            return row_id

    def _insert_threat(self, t: Threat, wazuh_sent: bool) -> int:
        """Caller holds the lock and commits."""
        rank = SEVERITY.get(t.severity, (9, 7))[0]
        cur = self._db.execute(
            "INSERT INTO threats(ts,rule,severity,rank,title,band,bssid,ssid,"
            "src,detail,wazuh_sent) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (t.ts, t.rule, t.severity, rank, t.title, t.band, t.bssid,
             t.ssid, t.src, json.dumps(t.detail), int(wazuh_sent)))
        if self._fts:
            self._fts_put("threat", str(cur.lastrowid), _threat_index(
                t.title, t.rule, t.severity, t.band, t.bssid, t.ssid, t.src))
        return cur.lastrowid

    def list_threats(self, limit: int = 200) -> list[dict]:
        rows = self._read().execute(
            "SELECT * FROM threats ORDER BY ts DESC LIMIT ?", (limit,)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d["detail"] = json.loads(d["detail"]) if d.get("detail") else {}
            out.append(d)
        return out

    def get_threat(self, threat_id: int) -> Optional[dict]:
        row = self._read().execute(
            "SELECT * FROM threats WHERE id=?", (threat_id,)).fetchone()
        if row is None:
            return None
        d = dict(row)
        d["detail"] = json.loads(d["detail"]) if d.get("detail") else {}
        return d

    def count_threats_since(self, since: float) -> int:
        row = self._read().execute(
            "SELECT COUNT(*) c FROM threats WHERE ts>=?", (since,)).fetchone()
        return int(row["c"])

    # ── Summaries ──────────────────────────────────────────────────────
    def insert_summary(self, payload: dict) -> None:
        with self._lock:
            self._db.execute("INSERT INTO summaries(ts,payload) VALUES(?,?)",
                             (payload.get("ts", time.time()), json.dumps(payload)))
            self._db.commit()

    def recent_summaries(self, limit: int = 120) -> list[dict]:
        rows = self._read().execute(
            "SELECT payload FROM summaries ORDER BY ts DESC LIMIT ?",
            (limit,)).fetchall()
        return [json.loads(r["payload"]) for r in rows][::-1]

    # ── Board lifecycle events ─────────────────────────────────────────
    def insert_board_event(self, rec: dict) -> None:
        with self._lock:
            self._insert_board_event(rec)
            self._db.commit()

    def _insert_board_event(self, rec: dict) -> None:
        """Caller holds the lock and commits."""
        self._db.execute(
            "INSERT INTO board_events(received_at,sensor_id,band,kind,payload)"
            " VALUES(?,?,?,?,?)",
            (rec.get("received_at", time.time()), rec.get("sensor_id"),
             rec.get("band"), rec.get("kind"), json.dumps(rec.get("payload") or {})))

    def board_events(self, since: float = 0.0, limit: int = 10000) -> list[dict]:
        rows = self._read().execute(
            "SELECT received_at,sensor_id,band,kind,payload FROM board_events"
            " WHERE received_at>=? ORDER BY received_at LIMIT ?",
            (since, limit)).fetchall()
        return [{"received_at": r["received_at"], "sensor_id": r["sensor_id"],
                 "band": r["band"], "kind": r["kind"],
                 "payload": json.loads(r["payload"] or "{}")} for r in rows]

    def latest_board_events(self) -> list[dict]:
        """The newest row of each kind for each board."""
        rows = self._read().execute(
            "SELECT b.received_at,b.sensor_id,b.band,b.kind,b.payload FROM board_events b"
            " JOIN (SELECT MAX(id) AS id FROM board_events GROUP BY sensor_id, kind) m"
            " ON b.id = m.id ORDER BY b.sensor_id, b.kind").fetchall()
        return [{"received_at": r["received_at"], "sensor_id": r["sensor_id"],
                 "band": r["band"], "kind": r["kind"],
                 "payload": json.loads(r["payload"] or "{}")} for r in rows]

    def rx_history(self, sensor_id: str, limit: int = 60) -> list[dict]:
        """A board's newest *limit* ``rx_total`` readings, oldest first.

        Telemetry rows only (one every 10 s); a board with none falls back to its
        sweep rows. Mixing the two kinds makes fake spikes: the firmware writes them
        back to back with slightly different counters. ``json_type`` refuses
        ``true``, which ``json_extract`` would turn into 1.
        """
        db = self._read()
        walk = limit * RX_WALK_FACTOR
        rows = db.execute(_RX_HISTORY_SQL, (sensor_id, "telemetry", walk, limit)).fetchall()
        if not rows:
            rows = db.execute(_RX_HISTORY_SQL,
                              (sensor_id, "channel_sweep_complete", walk, limit)).fetchall()
        return [{"t": r["received_at"], "rx": r["rx"]} for r in reversed(rows)]

    def find_cmd_ack(self, sensor_id: str, cmd_id: str, since: float) -> Optional[dict]:
        """The newest ``cmd_ack`` from *sensor_id* echoing *cmd_id*, at or after *since*."""
        r = self._read().execute(
            "SELECT received_at,payload FROM board_events WHERE sensor_id=?"
            " AND kind='cmd_ack' AND received_at>=? AND json_extract(payload,'$.id')=?"
            " ORDER BY id DESC LIMIT 1", (sensor_id, since, cmd_id)).fetchone()
        if r is None:
            return None
        return dict(json.loads(r["payload"] or "{}"), received_at=r["received_at"])

    # ── AP security / capability lines (v2 firmware) ───────────────────
    def insert_ap_info(self, rec: dict) -> None:
        with self._lock:
            self._insert_ap_info(rec)
            self._db.commit()

    def _insert_ap_info(self, rec: dict) -> None:
        """Caller holds the lock and commits."""
        p = rec.get("payload") or {}
        bssid = _str_or_none(p.get("bssid"))
        ssid = _str_or_none(p.get("ssid"))
        self._db.execute(
            "INSERT INTO ap_info(received_at,sensor_id,band,bssid,why,ch,ds_ch,"
            "ssid,sec,pmf,wpa1,ht,vht,he,eht,wps,hash,payload)"
            " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (rec.get("received_at", time.time()), rec.get("sensor_id"),
             rec.get("band"), bssid.upper() if bssid else None,
             _str_or_none(p.get("why")), _int_or_none(p.get("ch")),
             _int_or_none(p.get("ds_ch")), None if ssid == "?" else ssid,
             _str_or_none(p.get("sec")), _str_or_none(p.get("pmf")),
             *(_flag(p.get(k)) for k in _AP_INFO_BOOLS),
             _str_or_none(p.get("hash")), json.dumps(p)))

    def write_batch(self, frames: Iterable[Event] = (), board_events: Iterable[dict] = (),
                    ap_infos: Iterable[dict] = (),
                    threats: Iterable[tuple[Threat, bool]] = ()) -> list[int]:
        """Write one ingest flush in a single transaction, in arrival order per table.
        Returns the new threat row ids, in the order the threats were given."""
        rows = [e.to_row() for e in frames]
        board_events, ap_infos, threats = list(board_events), list(ap_infos), list(threats)
        if not (rows or board_events or ap_infos or threats):
            return []
        ids: list[int] = []
        with self._lock:
            if rows:
                self._db.executemany(_INSERT_FRAME, rows)
            for rec in board_events:
                self._insert_board_event(rec)
            for rec in ap_infos:
                self._insert_ap_info(rec)
            for t, sent in threats:
                ids.append(self._insert_threat(t, sent))
            self._db.commit()
        return ids

    def ap_info(self, since: float = 0.0, limit: int = 10000) -> list[dict]:
        rows = self._read().execute(
            "SELECT * FROM ap_info WHERE received_at>=?"
            " ORDER BY received_at LIMIT ?", (since, limit)).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d.pop("id", None)
            d["payload"] = json.loads(d["payload"] or "{}")
            out.append(d)
        return out

    def latest_ap_info(self) -> list[dict]:
        """The newest ap_info row for each (band, BSSID), shaped like :meth:`ap_info`."""
        rows = self._read().execute(
            "SELECT a.* FROM ap_info a"
            " JOIN (SELECT MAX(id) AS id FROM ap_info GROUP BY band, bssid) m"
            " ON a.id = m.id ORDER BY a.id").fetchall()
        out = []
        for r in rows:
            d = dict(r)
            d.pop("id", None)
            d["payload"] = json.loads(d["payload"] or "{}")
            out.append(d)
        return out

    # ── Known networks (evil-twin allowlist) ──────────────────────────
    def list_known_networks(self) -> list[dict]:
        rows = self._read().execute(
            "SELECT * FROM known_networks ORDER BY id").fetchall()
        return [dict(r) for r in rows]

    def add_known_network(self, ssid: str, bssid: Optional[str],
                          band: Optional[str], note: str = "") -> int:
        with self._lock:
            cur = self._db.execute(
                "INSERT INTO known_networks(ssid,bssid,band,note,added_at) "
                "VALUES(?,?,?,?,?)",
                (ssid, (bssid or "").upper() or None, band, note, time.time()))
            if self._fts:
                self._fts_put("known", str(cur.lastrowid),
                              _known_index(ssid, (bssid or "").upper() or None, band))
            self._db.commit()
            return cur.lastrowid

    def delete_known_network(self, row_id: int) -> None:
        with self._lock:
            self._db.execute("DELETE FROM known_networks WHERE id=?", (row_id,))
            if self._fts:
                self._fts_del("known", str(row_id))
            self._db.commit()

    def delete_known_by_bssid(self, bssid: str) -> int:
        """Remove every allowlist entry for a BSSID (used to 'untrust' an AP)."""
        with self._lock:
            ids = [r["id"] for r in self._db.execute(
                "SELECT id FROM known_networks WHERE bssid=?", (bssid.upper(),))]
            cur = self._db.execute("DELETE FROM known_networks WHERE bssid=?",
                                   (bssid.upper(),))
            if self._fts:
                for rid in ids:
                    self._fts_del("known", str(rid))
            self._db.commit()
            return cur.rowcount

    # ── Config (key/value, JSON-encoded) ───────────────────────────────
    def get_config(self, key: str, default: Any = None) -> Any:
        row = self._read().execute(
            "SELECT value FROM config WHERE key=?", (key,)).fetchone()
        if row is None:
            return default
        try:
            return json.loads(row["value"])
        except (ValueError, TypeError):
            return default

    def set_config(self, key: str, value: Any) -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO config(key,value) VALUES(?,?) "
                "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, json.dumps(value)))
            self._db.commit()

    def all_config(self) -> dict:
        rows = self._read().execute("SELECT key,value FROM config").fetchall()
        out = {}
        for r in rows:
            try:
                out[r["key"]] = json.loads(r["value"])
            except (ValueError, TypeError):
                out[r["key"]] = None
        return out

    # ── Users / sessions ───────────────────────────────────────────────
    def get_user(self, username: str) -> Optional[dict]:
        row = self._read().execute(
            "SELECT * FROM users WHERE username=?", (username,)).fetchone()
        return dict(row) if row else None

    def upsert_user(self, username: str, pwd_hash: str, salt: str) -> None:
        with self._lock:
            self._db.execute(
                "INSERT INTO users(username,pwd_hash,salt,created_at) "
                "VALUES(?,?,?,?) ON CONFLICT(username) DO UPDATE SET "
                "pwd_hash=excluded.pwd_hash, salt=excluded.salt",
                (username, pwd_hash, salt, time.time()))
            self._db.commit()

    def has_users(self) -> bool:
        row = self._read().execute("SELECT COUNT(*) c FROM users").fetchone()
        return int(row["c"]) > 0

    def create_session(self, token: str, username: str, ttl_seconds: int) -> None:
        now = time.time()
        with self._lock:
            self._db.execute(
                "INSERT INTO sessions(token,username,created_at,expires_at) "
                "VALUES(?,?,?,?)", (token, username, now, now + ttl_seconds))
            self._db.commit()

    def get_session(self, token: str) -> Optional[dict]:
        row = self._read().execute(
            "SELECT * FROM sessions WHERE token=?", (token,)).fetchone()
        if not row:
            return None
        if row["expires_at"] < time.time():
            self.delete_session(token)
            return None
        return dict(row)

    def delete_session(self, token: str) -> None:
        with self._lock:
            self._db.execute("DELETE FROM sessions WHERE token=?", (token,))
            self._db.commit()

    # ── Full-text search (FTS5, with a LIKE fallback) ──────────────────
    def _init_fts(self) -> bool:
        try:
            with self._lock:
                self._db.execute(
                    "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5("
                    "text, kind UNINDEXED, ref UNINDEXED, label UNINDEXED, "
                    "sub UNINDEXED, band UNINDEXED, tokenize='unicode61')")
                self._db.commit()
            return True
        except sqlite3.OperationalError as e:
            log.warning("FTS5 unavailable — search uses LIKE fallback: %s", e)
            return False

    def _fts_del(self, kind: str, ref: str) -> None:
        """Remove an index row. The caller holds the lock and commits."""
        self._db.execute("DELETE FROM search_fts WHERE kind=? AND ref=?", (kind, ref))

    def _fts_put(self, kind: str, ref: str, idx: tuple[str, str, str, str]) -> None:
        """Upsert an index row (delete + insert). Caller holds the lock/commits."""
        text, label, sub, band = idx
        self._db.execute("DELETE FROM search_fts WHERE kind=? AND ref=?", (kind, ref))
        self._db.execute(
            "INSERT INTO search_fts(text,kind,ref,label,sub,band) VALUES(?,?,?,?,?,?)",
            (text, kind, ref, label, sub, band))

    def _reindex_all(self) -> None:
        """Rebuild the index from the durable tables — covers rows that went
        archived (they stop re-upserting) so history stays searchable."""
        try:
            with self._lock:
                self._db.execute("DELETE FROM search_fts")
                for r in self._db.execute(
                        "SELECT mac,last_probed_ssid,probed_ssids,is_random,bands "
                        "FROM devices"):
                    self._fts_put("device", r["mac"], _device_index(dict(r)))
                for r in self._db.execute(
                        "SELECT bssid,ssid,channels,band FROM access_points"):
                    self._fts_put("ap", r["bssid"], _ap_index(dict(r)))
                for r in self._db.execute(
                        "SELECT id,title,rule,severity,band,bssid,ssid,src "
                        "FROM threats ORDER BY ts DESC LIMIT 1000"):
                    self._fts_put("threat", str(r["id"]), _threat_index(
                        r["title"], r["rule"], r["severity"], r["band"],
                        r["bssid"], r["ssid"], r["src"]))
                for r in self._db.execute(
                        "SELECT id,ssid,bssid,band FROM known_networks"):
                    self._fts_put("known", str(r["id"]),
                                  _known_index(r["ssid"], r["bssid"], r["band"]))
                self._db.commit()
        except sqlite3.Error:
            log.exception("search reindex failed")

    def search(self, query: str, limit: int = 20) -> dict:
        """Global search. A list of MACs returns one row per MAC (devices and APs
        first, then detections and allowlist entries in the room left); a single
        term or free text keeps FTS rank order. ``macs`` echoes the parsed MACs."""
        q = parse_query(query)
        out: dict = {"results": [], "macs": list(q.macs)}
        if not (q.macs or q.text):
            return out
        limit = min(50, max(limit, len(q.macs)))
        if self._fts:
            match = fts_expression(q)
            if match:
                try:
                    out["results"] = self._search_fts(match, limit, len(q.macs) >= 2)
                    return out
                except sqlite3.Error:
                    log.exception("FTS search failed — using LIKE fallback")
        out["results"] = self._search_like(q, limit)
        return out

    def _search_fts(self, match: str, limit: int, inventory_first: bool) -> list[dict]:
        sql = ("SELECT kind,ref,label,sub,band FROM search_fts "
               "WHERE search_fts MATCH ?{} ORDER BY rank LIMIT ?")
        db = self._read()
        if not inventory_first:
            return [dict(r) for r in db.execute(sql.format(""), (match, limit))]
        rows = [dict(r) for r in db.execute(
            sql.format(" AND kind IN ('device','ap')"), (match, limit))]
        if len(rows) < limit:
            rows += [dict(r) for r in db.execute(
                sql.format(" AND kind NOT IN ('device','ap')"), (match, limit - len(rows)))]
        return rows

    def _search_like(self, q: Query, limit: int) -> list[dict]:
        """No-FTS5 fallback over devices and APs: MAC terms as a prefix of the
        colon-stripped key, OR'd; text terms (``%``/``_`` dropped) as substrings,
        AND'd."""
        out: list[dict] = []
        for table, key, ssid, cols, kind in (
                ("devices", "mac", "last_probed_ssid", "mac,last_probed_ssid,bands",
                 "device"),
                ("access_points", "bssid", "ssid", "bssid,ssid,band", "ap")):
            ors, args = [], []
            for m in q.macs:
                ors.append(f"{_norm_sql(key)} LIKE ?"); args.append(f"{m}%")
            texts = [t.replace("%", "").replace("_", "") for t in q.text]
            texts = [t for t in texts if t]
            if texts:
                probed = (f"OR EXISTS(SELECT 1 FROM {_PROBED_EACH} WHERE value LIKE ?) "
                          if kind == "device" else "")
                ors.append("(" + " AND ".join(
                    f"({key} LIKE ? OR {ssid} LIKE ? {probed}OR {_norm_sql(key)} LIKE ?)"
                    for _ in texts) + ")")
                for t in texts:
                    args.extend([f"%{t}%"] * (4 if probed else 3))
            if not ors:
                continue
            for r in self._read().execute(
                    f"SELECT {cols} FROM {table} WHERE {' OR '.join(ors)} "
                    "ORDER BY last_seen DESC LIMIT ?", (*args, limit)):
                ref, label = r[key], r[ssid]
                out.append({"kind": kind, "ref": ref, "label": label or ref, "sub": ref,
                            "band": r["bands"] if kind == "device" else r["band"]})
        return out[:limit]

    def prune_inventory(self, device_purge_seconds: float, ap_purge_seconds: float,
                        muted_macs: Iterable[str]) -> dict:
        """Delete inventory not seen within its purge window. Muted devices and
        trusted APs (allowlisted BSSID, read live) are exempt — they never expire."""
        now = time.time()
        muted = {str(m).upper() for m in (muted_macs or []) if m}
        dev_cut = now - device_purge_seconds
        ap_cut = now - ap_purge_seconds
        with self._lock:
            stale_devs = [r["mac"] for r in self._db.execute(
                "SELECT mac FROM devices WHERE last_seen < ?", (dev_cut,))]
            drop_devs = [m for m in stale_devs if m.upper() not in muted]
            for m in drop_devs:
                self._db.execute("DELETE FROM devices WHERE mac=?", (m,))
                if self._fts:
                    self._fts_del("device", m)
            stale_aps = [r["bssid"] for r in self._db.execute(
                f"SELECT bssid FROM access_points WHERE last_seen < ? AND NOT ({_TRUSTED})",
                (ap_cut,))]
            for b in stale_aps:
                self._db.execute("DELETE FROM access_points WHERE bssid=?", (b,))
                if self._fts:
                    self._fts_del("ap", b)
            self._db.commit()
        return {"devices_purged": len(drop_devs), "aps_purged": len(stale_aps)}

    # ── Retention / disk guard ─────────────────────────────────────────
    def prune(self, raw_retention_hours: float, disk_guard_percent: float) -> dict:
        """Delete raw frames older than the window; trim harder if disk is tight.

        Returns a small report dict for logging/telemetry.
        """
        cutoff = time.time() - raw_retention_hours * 3600
        deleted = self._delete_frames_before(cutoff)

        # Disk guard: if the partition is over the threshold, keep halving the
        # retained window (down to 1h) until we're back under it.
        used_pct = self._disk_used_percent()
        window_h = raw_retention_hours
        guard_deleted = 0
        while used_pct >= disk_guard_percent and window_h > 1:
            window_h = max(1.0, window_h / 2)
            guard_deleted += self._delete_frames_before(time.time() - window_h * 3600)
            used_pct = self._disk_used_percent()

        # Expire stale sessions opportunistically.
        with self._lock:
            self._db.execute("DELETE FROM sessions WHERE expires_at < ?", (time.time(),))
            self._db.commit()

        if deleted or guard_deleted:
            with self._lock:
                # Reclaim pages incrementally; full VACUUM would block too long.
                self._db.execute("PRAGMA incremental_vacuum")
                self._db.commit()

        return {"deleted": deleted, "guard_deleted": guard_deleted,
                "disk_used_pct": round(used_pct, 1), "window_hours": window_h}

    def _delete_frames_before(self, cutoff: float) -> int:
        self._delete_before("board_events", cutoff)
        self._delete_before("ap_info", cutoff)
        return self._delete_before("frames", cutoff)

    def _delete_before(self, table: str, cutoff: float) -> int:
        """Delete rows older than *cutoff*, PRUNE_CHUNK rows per lock hold."""
        total = 0
        while True:
            with self._lock:
                n = self._db.execute(
                    f"DELETE FROM {table} WHERE id IN (SELECT id FROM {table}"
                    " WHERE received_at < ? LIMIT ?)",
                    (cutoff, PRUNE_CHUNK)).rowcount
                self._db.commit()
            total += n
            if n < PRUNE_CHUNK:
                return total

    def _disk_used_percent(self) -> float:
        try:
            usage = shutil.disk_usage(os.path.dirname(self.path) or ".")
            return usage.used / usage.total * 100.0
        except OSError:
            return 0.0

    def close(self) -> None:
        with self._readers_lock:
            for _, db in self._readers:
                db.close()
            self._readers.clear()
        with self._lock:
            self._db.close()
