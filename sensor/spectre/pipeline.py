"""The SPECTRE pipeline: ingest → inventory → detect → store → forward → stream.

One :class:`Pipeline` instance owns the live in-memory state (recent-frame ring,
device / AP inventory, rolling counters, WebSocket subscribers) and coordinates
the periodic background tasks (frame flush, inventory flush, summary tick,
retention prune). Reader tasks call :meth:`ingest` synchronously per frame — it
does no awaiting, so it stays fast under load.

The event loop never takes the store's write lock: everything ingest produces
(frames, board lifecycle lines, ap_info, threats) is buffered and written in one
transaction from a worker thread, as are the inventory, summary and prune writes.
The serial readers share this loop, so a write waiting for the lock must never
stall it.

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections import OrderedDict, deque
from typing import Optional

from .config import Config
from .detect import Engine, SlidingWindow
from .models import Event, Threat, now
from .roles import (PROBED_CAP, association, client_min as _client_min, device_role,
                    inferred_min, inferred_window, is_client_frame)
from .store import Store
from .wazuh import WazuhForwarder

log = logging.getLogger("spectre.pipeline")

RECENT_RING = 2000        # frames kept in memory for the overview/heatmap
FEED_BATCH_CAP = 300      # max frames pushed to the live feed per broadcast tick
SUBSCRIBER_QUEUE_CAP = 50
MALFORMED_WARN_S = 60.0   # at most one dropped-lifecycle-line warning per board per minute
BAD_LINE_ROW_S = 10.0     # at most one stored bad_line row per board per 10 s; the rest are counted
BAD_LINE_MAX_BYTES = 2048 # bytes of a bad line kept as hex; longer lines are cut
AP_CANDIDATE_CAP = 4096   # BSSIDs counted toward an inferred AP; past it the least recently heard go


def _is_random_mac(mac: Optional[str]) -> bool:
    if not mac:
        return False
    try:
        return bool(int(mac.split(":")[0], 16) & 0b10)
    except (ValueError, IndexError):
        return False


class Pipeline:
    def __init__(self, store: Store, config: Config) -> None:
        self.store = store
        self.cfg = config
        self.engine = Engine(config)
        self.wazuh = WazuhForwarder(config)
        self.started_at = now()

        # ── live in-memory state ──────────────────────────────────────
        self._recent: deque[Event] = deque(maxlen=RECENT_RING)
        self._frame_buffer: list[Event] = []          # pending DB writes
        self._board_buffer: list[dict] = []
        self._ap_info_buffer: list[dict] = []
        # (threat, forwarded, public copy): the copy is streamed once the
        # store has given the row its id, so every live threat carries one.
        self._threat_buffer: list[tuple[Threat, bool, dict]] = []
        self._devices: dict[str, dict] = {}
        self._aps: dict[str, dict] = {}
        self._dirty_devices: set[str] = set()
        self._dirty_aps: set[str] = set()
        self._known_bssids: set[str] = set()
        # BSSID -> recent gated data-frame times, for APs never heard beaconing
        # (#207). Least recently heard first: a forged-BSSID flood drops the
        # stalest candidates before one that was just heard again.
        self._ap_candidates: OrderedDict[str, deque[float]] = OrderedDict()

        # counters / rates
        self.total_frames = 0
        self._fps_win = SlidingWindow(5.0)
        self._sensor_fps: dict[str, SlidingWindow] = {}
        self._sensor_last: dict[str, dict] = {}       # sensor_id -> {band,last_seen,frames}
        self.malformed_lines: dict[str, int] = {}     # sensor_id -> lines that did not parse
        self._malformed_warned: dict[str, float] = {}  # sensor_id -> last warning
        self._bad_line_stored: dict[str, float] = {}   # sensor_id -> last bad_line row
        self._bad_line_skipped: dict[str, int] = {}    # sensor_id -> bad lines since that row

        # threat rate-limiting
        self._threat_cooldown: dict[str, float] = {}

        # live feed
        self._feed_batch: list[dict] = []
        self._threat_batch: list[dict] = []
        self.subscribers: set[asyncio.Queue] = set()
        self.ws_dropped = 0                           # batches discarded for slow clients

        self._tasks: list[asyncio.Task] = []
        self._in_flight: set[asyncio.Future] = set()  # worker-thread writes not yet done
        # background cadence, seconds
        self.flush_seconds = 1.0
        self.inventory_seconds = 3.0
        self.prune_seconds = 300.0
        self.refresh_known_networks()
        self.refresh_muted_devices()
        self.refresh_inferred_settings()
        self.restore_ap_info()

    # ── known networks (evil-twin allowlist) ──────────────────────────
    def refresh_known_networks(self) -> None:
        known = self.store.list_known_networks()
        self.engine.set_known_networks(known)
        self._known_bssids = {(k.get("bssid") or "").upper()
                              for k in known if k.get("bssid")}

    # ── muted devices (trusted clients — no anomaly alerts) ───────────
    def refresh_muted_devices(self) -> None:
        macs = self.cfg("muted_devices", []) or []
        self.engine.set_muted_devices([str(m) for m in macs])

    def refresh_inferred_settings(self) -> None:
        """Read the inferred-AP minimum and window (#207). Config reads hit
        SQLite, so candidate frames use these copies: refreshed at start, on
        each prune tick and when settings are saved through the API."""
        self._inferred_min = inferred_min(self.cfg("inferred_ap_min_frames"))
        self._inferred_window = inferred_window(self.cfg("inferred_ap_window_seconds"))

    # ── AP parameters across a restart ────────────────────────────────

    def restore_ap_info(self) -> None:
        """Seed detection with each AP's newest stored ap_info. A board sends it on
        first sighting after its own boot, then periodically, so a sensor-only
        restart would otherwise forget what an AP advertises until the next one."""
        for row in self.store.latest_ap_info():
            self.engine.set_ap_info(row)

    # ── board lifecycle (boot, sweep counters) ─────────────────────────
    def record_board_event(self, rec: dict) -> None:
        self._board_buffer.append(rec)

    def record_malformed(self, sensor_id: str, line: str, raw: Optional[bytes] = None,
                         band: str = "unknown") -> None:
        """Count a line from *sensor_id* that did not parse. A lost lifecycle line
        (boot, telemetry) is logged, at most once a minute per board. The line's
        bytes (*raw*, as read off the port; else *line* encoded) are stored as a
        ``bad_line`` board event, at most one row per board every BAD_LINE_ROW_S,
        with the lines in between counted in the next row's ``skipped``."""
        n = self.malformed_lines[sensor_id] = self.malformed_lines.get(sensor_id, 0) + 1
        t = now()
        last = self._malformed_warned.get(sensor_id)
        if '"event"' in line and (last is None or t - last >= MALFORMED_WARN_S):
            self._malformed_warned[sensor_id] = t
            log.warning("board %s dropped a lifecycle line that did not parse"
                        " (%d malformed lines so far)", sensor_id, n)
        stored = self._bad_line_stored.get(sensor_id)
        if stored is not None and t - stored < BAD_LINE_ROW_S:
            self._bad_line_skipped[sensor_id] = self._bad_line_skipped.get(sensor_id, 0) + 1
            return
        self._bad_line_stored[sensor_id] = t
        data = line.encode("utf-8") if raw is None else raw
        self._board_buffer.append({
            "received_at": t, "sensor_id": sensor_id, "band": band, "kind": "bad_line",
            "payload": {"n": n, "bytes": len(data), "hex": data[:BAD_LINE_MAX_BYTES].hex(),
                        "cut": len(data) > BAD_LINE_MAX_BYTES,
                        "skipped": self._bad_line_skipped.pop(sensor_id, 0)},
        })

    def record_ap_info(self, rec: dict) -> None:
        self._ap_info_buffer.append(rec)
        # Detection sees ap_info now, in order with the frames; only the write waits.
        self.engine.set_ap_info(rec)

    def pending_cmd_ack(self, sensor_id: str, cmd_id: str, since: float) -> Optional[dict]:
        """A ``cmd_ack`` received but not yet written, shaped like
        :meth:`Store.find_cmd_ack`. Safe from another thread: it reads a copy."""
        for rec in reversed(list(self._board_buffer)):
            p = rec.get("payload") or {}
            if (rec.get("kind") == "cmd_ack" and rec.get("sensor_id") == sensor_id
                    and p.get("id") == cmd_id and rec.get("received_at", 0.0) >= since):
                return dict(p, received_at=rec.get("received_at"))
        return None

    # ── ingest (hot path, synchronous) ────────────────────────────────
    def ingest(self, ev: Event) -> None:
        self.total_frames += 1
        self._recent.append(ev)
        self._frame_buffer.append(ev)
        self._fps_win.add(ev.received_at)
        self._update_sensor(ev)
        self._update_inventory(ev)

        # live feed (batched by the broadcaster)
        if len(self._feed_batch) < FEED_BATCH_CAP:
            self._feed_batch.append(ev.to_public())

        # detection
        for threat in self.engine.feed(ev):
            self._handle_threat(threat)

    def _update_sensor(self, ev: Event) -> None:
        s = self._sensor_last.setdefault(
            ev.sensor_id, {"band": ev.band, "last_seen": 0.0, "frames": 0})
        s["band"] = ev.band
        s["last_seen"] = ev.received_at
        s["frames"] += 1
        win = self._sensor_fps.get(ev.sensor_id)
        if win is None:
            win = self._sensor_fps[ev.sensor_id] = SlidingWindow(5.0)
        win.add(ev.received_at)

    def _update_inventory(self, ev: Event) -> None:
        # Access point (from AP-originated frames carrying a BSSID/SSID).
        own_ap_frame = bool(ev.bssid) and ev.bssid == ev.src and ev.frame_type in (
            "BEACON", "PROBE_RESP")
        if own_ap_frame:
            ap = self._aps.get(ev.bssid)
            if ap is None:
                ap = self._aps[ev.bssid] = {
                    "bssid": ev.bssid, "ssid": ev.ssid, "band": ev.band,
                    "channels": set(), "first_seen": ev.received_at,
                    "last_seen": ev.received_at, "last_rssi": ev.rssi,
                    "beacons": 0, "is_known": 0, "observed_via": "beacon"}
            # A beacon confirms an inferred AP in place (same first_seen).
            ap["observed_via"] = "beacon"
            self._ap_candidates.pop(ev.bssid, None)
            ap["last_seen"] = ev.received_at
            ap["last_rssi"] = ev.rssi if ev.rssi is not None else ap["last_rssi"]
            ap["band"] = ev.band
            if ev.ssid:
                ap["ssid"] = ev.ssid
            if ev.ch is not None:
                ap["channels"].add(ev.ch)
            if ev.frame_type == "BEACON":
                ap["beacons"] += 1
            ap["is_known"] = int(ev.bssid in self._known_bssids)
            self._dirty_aps.add(ev.bssid)

        # Client device (from src, excluding broadcast).
        mac = ev.src
        if mac and mac != "FF:FF:FF:FF:FF:FF":
            d = self._device(mac, ev, ev.rssi)
            d["last_seen"] = ev.received_at
            d["frames"] += 1
            # Client evidence for the role rule (roles.py): ToDS data only.
            if is_client_frame(ev):
                d["client_frames"] += 1
            if ev.band:
                d["bands"].add(ev.band)
            if ev.rssi is not None:
                d["last_rssi"] = ev.rssi
                d["min_rssi"] = min(d["min_rssi"] or ev.rssi, ev.rssi)
                d["max_rssi"] = max(d["max_rssi"] or ev.rssi, ev.rssi)
            # What a device looks for: probe requests naming a network (the
            # parser already turned a wildcard "?" or "" into None). The newest
            # first, de-duplicated, at most PROBED_CAP (O(cap)).
            if ev.frame_type == "PROBE_REQ" and ev.ssid:
                d["last_probed_ssid"] = ev.ssid
                probed = d["probed_ssids"]
                if ev.ssid in probed:
                    probed.remove(ev.ssid)
                probed.insert(0, ev.ssid)
                del probed[PROBED_CAP:]
            self._dirty_devices.add(mac)

        # The AP a client is connected to, from data frames only (roles.py). A
        # FromDS frame names a receiver that may never have transmitted yet.
        a = association(ev)
        if a is not None:
            client, bssid = a
            d = self._device(client, ev, None)
            d["last_seen"] = max(d["last_seen"], ev.received_at)
            d["assoc_bssid"], d["assoc_seen"] = bssid, ev.received_at
            if ev.band:
                d["bands"].add(ev.band)
            self._dirty_devices.add(client)

        # An AP heard only through client data (#207), behind the same gate.
        if a is not None:
            self._infer_ap(ev, a[1])

    def _infer_ap(self, ev: Event, bssid: str) -> None:
        """Count a gated data frame toward *bssid*. A BSSID never heard beaconing
        becomes an inferred AP once enough frames name it within the window; an
        inferred AP is kept fresh by data until a beacon confirms it."""
        # The AP's own signal only when it sent the frame (FromDS).
        rssi = ev.rssi if ev.src == bssid else None
        ap = self._aps.get(bssid)
        if ap is not None:
            if ap["observed_via"] == "data":
                ap["last_seen"] = max(ap["last_seen"], ev.received_at)
                if rssi is not None:
                    ap["last_rssi"] = rssi
                if ev.ch is not None:
                    ap["channels"].add(ev.ch)
                self._dirty_aps.add(bssid)
            return
        times = self._ap_candidates.get(bssid)
        if times is None:
            if len(self._ap_candidates) >= AP_CANDIDATE_CAP:
                self._ap_candidates.popitem(last=False)
            times = self._ap_candidates[bssid] = deque()
        else:
            self._ap_candidates.move_to_end(bssid)
        times.append(ev.received_at)
        while ev.received_at - times[0] > self._inferred_window:
            times.popleft()
        if len(times) < self._inferred_min:
            return
        del self._ap_candidates[bssid]
        # After a restart the map is empty but the store may know this AP: seed
        # from the stored row (once per BSSID per process), so a beaconed AP is
        # never blanked or counted as inferred, and an inferred one keeps its
        # first_seen and channels.
        stored = self.store.get_ap(bssid)
        if stored is not None:
            self._aps[bssid] = {
                **stored, "ssid": stored["ssid"] or "",
                "channels": {int(c) for c in (stored["channels"] or "").split(",") if c.isdigit()},
                "is_known": int(self._trusted(bssid, stored))}
            self._infer_ap(ev, bssid)   # refreshes it only if it is still inferred
            return
        self._aps[bssid] = {
            "bssid": bssid, "ssid": "", "band": ev.band,
            "channels": set() if ev.ch is None else {ev.ch},
            "first_seen": ev.received_at, "last_seen": ev.received_at,
            "last_rssi": rssi, "beacons": 0, "is_known": 0, "observed_via": "data"}
        self._dirty_aps.add(bssid)

    def _device(self, mac: str, ev: Event, rssi: Optional[int]) -> dict:
        """The in-memory device row for *mac*, created on first sight."""
        d = self._devices.get(mac)
        if d is None:
            d = self._devices[mac] = {
                "mac": mac, "first_seen": ev.received_at,
                "last_seen": ev.received_at, "bands": set(),
                "last_rssi": rssi, "min_rssi": rssi, "max_rssi": rssi,
                "frames": 0, "is_random": int(_is_random_mac(mac)),
                "client_frames": 0, "assoc_bssid": None, "assoc_seen": None,
                "last_probed_ssid": None, "probed_ssids": []}
        return d

    def _handle_threat(self, t: Threat) -> None:
        cooldown = float(self.cfg("threat_cooldown_seconds", 30))
        last = self._threat_cooldown.get(t.dedupe_key, 0.0)
        if t.ts - last < cooldown:
            return
        self._threat_cooldown[t.dedupe_key] = t.ts

        sent = self.wazuh.send_threat(t)
        pub = t.to_public()
        pub["wazuh_sent"] = sent
        self._threat_buffer.append((t, sent, pub))
        log.warning("THREAT %s [%s] %s", t.severity.upper(), t.rule, t.title)

    # ── background tasks ──────────────────────────────────────────────
    def start(self) -> None:
        self._tasks = [
            asyncio.create_task(self._loop_flush_frames()),
            asyncio.create_task(self._loop_flush_inventory()),
            asyncio.create_task(self._loop_broadcast()),
            asyncio.create_task(self._loop_summary()),
            asyncio.create_task(self._loop_prune()),
        ]

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        for task in self._tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        # A cancelled task stops waiting, but its write keeps running in the
        # worker thread. Let it finish first, so nothing is lost or reordered
        # and the store is not closed underneath it.
        if self._in_flight:
            await asyncio.gather(*self._in_flight, return_exceptions=True)
        self.flush()

    # ── ingest writes (buffered on the loop, written off it) ──────────
    def _take_pending(self) -> Optional[tuple]:
        """Swap out everything waiting to be written. Runs on the loop."""
        if not (self._frame_buffer or self._board_buffer or self._ap_info_buffer
                or self._threat_buffer):
            return None
        pending = (self._frame_buffer, self._board_buffer, self._ap_info_buffer,
                   self._threat_buffer)
        self._frame_buffer, self._board_buffer = [], []
        self._ap_info_buffer, self._threat_buffer = [], []
        return pending

    def _write_pending(self, pending: tuple) -> Optional[list[int]]:
        """Write one flush; returns the new threat row ids, or None if it failed."""
        frames, board_events, ap_infos, threats = pending
        try:
            return self.store.write_batch(frames, board_events, ap_infos,
                                          [(t, sent) for t, sent, _ in threats])
        except Exception:  # noqa: BLE001 - never let a write kill the loop
            log.exception("ingest flush failed")
            return None

    def _stream_threats(self, pending: tuple, ids: Optional[list[int]]) -> None:
        """Queue the flushed threats for the live feed, each with its row id.
        A failed write still streams them, without an id. Runs on the loop."""
        threats = pending[3]
        for i, (_, _, pub) in enumerate(threats):
            if ids is not None and i < len(ids):
                pub["id"] = ids[i]
            self._threat_batch.append(pub)

    def flush(self) -> None:
        """Write everything pending now, on the calling thread (shutdown, tests)."""
        pending = self._take_pending()
        if pending:
            self._stream_threats(pending, self._write_pending(pending))

    async def _off_loop(self, fn, *args):
        """Run a store write in a worker thread. Shielded, so cancelling the
        caller never cancels the write itself; stop() waits for it."""
        fut = asyncio.ensure_future(asyncio.to_thread(fn, *args))
        self._in_flight.add(fut)
        fut.add_done_callback(self._in_flight.discard)
        return await asyncio.shield(fut)

    async def _loop_flush_frames(self) -> None:
        while True:
            await asyncio.sleep(self.flush_seconds)
            pending = self._take_pending()
            if pending:
                ids = await self._off_loop(self._write_pending, pending)
                self._stream_threats(pending, ids)

    async def _loop_flush_inventory(self) -> None:
        while True:
            await asyncio.sleep(self.inventory_seconds)
            devices, aps = self._take_inventory()
            await self._off_loop(self._write_inventory, devices, aps)

    def _take_inventory(self) -> tuple[list[dict], list[dict]]:
        """Snapshot the dirty inventory rows. Runs on the loop."""
        devices = [self._device_row(m) for m in self._dirty_devices if m in self._devices]
        aps = [self._ap_row(b) for b in self._dirty_aps if b in self._aps]
        self._dirty_devices.clear()
        self._dirty_aps.clear()
        return devices, aps

    def _write_inventory(self, devices: list[dict], aps: list[dict]) -> None:
        try:
            self.store.upsert_devices(devices)
            self.store.upsert_aps(aps)
        except Exception:  # noqa: BLE001
            log.exception("inventory flush failed")

    def _flush_inventory(self) -> None:
        self._write_inventory(*self._take_inventory())

    def _device_row(self, mac: str) -> dict:
        d = self._devices[mac]
        return {**d, "bands": ",".join(sorted(d["bands"])),
                "probed_ssids": json.dumps(d["probed_ssids"])}

    def _ap_row(self, bssid: str) -> dict:
        a = self._aps[bssid]
        return {**a, "channels": ",".join(str(c) for c in sorted(a["channels"]))}

    async def _loop_broadcast(self) -> None:
        """Push batched frames + any threats to WS subscribers ~4x/sec."""
        while True:
            await asyncio.sleep(0.25)
            if not self.subscribers:
                self._feed_batch.clear()
                self._threat_batch.clear()
                continue
            frames, self._feed_batch = self._feed_batch, []
            threats, self._threat_batch = self._threat_batch, []
            if not frames and not threats:
                continue
            self._publish({"type": "batch", "frames": frames, "threats": threats,
                           "fps": self.fps()})

    def _publish(self, msg: dict) -> None:
        """Queue *msg* for every subscriber. A full queue (a slow link, a throttled
        background tab) drops its OLDEST batch, so the client stays current and
        memory stays bounded at SUBSCRIBER_QUEUE_CAP per client. Runs on the loop."""
        for q in list(self.subscribers):
            if q.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    q.get_nowait()
                self.ws_dropped += 1
            q.put_nowait(msg)

    async def _loop_summary(self) -> None:
        while True:
            interval = max(5, int(self.cfg("summary_interval_seconds", 60)))
            self.wazuh.set_sleeping_interval(interval)
            await asyncio.sleep(interval)
            summary = self.build_summary()
            await self._off_loop(self.store.insert_summary, summary)
            self.wazuh.send_summary(summary)

    async def _loop_prune(self) -> None:
        while True:
            await asyncio.sleep(self.prune_seconds)
            try:
                report = await self._off_loop(
                    self.store.prune,
                    float(self.cfg("raw_retention_hours", 48)),
                    float(self.cfg("disk_guard_percent", 85)))
                if report["deleted"] or report["guard_deleted"]:
                    log.info("prune %s", report)
                args = self._inventory_purge_args()
                inv = await self._off_loop(self.store.prune_inventory, *args)
                self._prune_inventory_maps(*args, inv)
            except Exception:  # noqa: BLE001
                log.exception("prune failed")

    def _inventory_purge_args(self) -> tuple[float, float, set[str]]:
        dev_purge = float(self.cfg("device_retention_hours", 24)) * 3600
        ap_purge = float(self.cfg("ap_retention_hours", 168)) * 3600
        muted = {str(m).upper() for m in (self.cfg("muted_devices", []) or [])}
        return dev_purge, ap_purge, muted

    def _prune_inventory(self) -> None:
        """Age out stale devices/APs from the DB and the in-memory maps so the
        inventory (and RAM) don't grow without bound as transient MACs pass by."""
        args = self._inventory_purge_args()
        self._prune_inventory_maps(*args, self.store.prune_inventory(*args))

    def _prune_inventory_maps(self, dev_purge: float, ap_purge: float,
                              muted: set[str], report: dict) -> None:
        """Mirror a DB purge in the live maps (muted clients and known APs are
        exempt; trust is read from the allowlist now, as the DB purge does, not
        from the row's is_known, which is stale for an AP trusted while quiet).
        Runs on the loop."""
        cut = now()
        for mac in [m for m, d in self._devices.items()
                    if cut - d["last_seen"] > dev_purge and m.upper() not in muted]:
            self._devices.pop(mac, None)
        for bssid in [b for b, a in self._aps.items()
                      if cut - a["last_seen"] > ap_purge and not self._trusted(b, a)]:
            self._aps.pop(bssid, None)
        self.refresh_inferred_settings()
        window = self._inferred_window
        for bssid in [b for b, ts in self._ap_candidates.items() if cut - ts[-1] > window]:
            del self._ap_candidates[bssid]
        if report["devices_purged"] or report["aps_purged"]:
            log.info("inventory prune %s", report)

    def _trusted(self, bssid: str, ap: dict) -> bool:
        """The store's trust rule: allowlisted and confirmed by a beacon (#207)."""
        return ap["observed_via"] == "beacon" and bssid.upper() in self._known_bssids

    # ── derived views for the API ─────────────────────────────────────
    def fps(self) -> float:
        return round(self._fps_win.count(now()) / 5.0, 1)

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=SUBSCRIBER_QUEUE_CAP)
        self.subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.subscribers.discard(q)

    def device_count(self) -> int:
        """Client devices in the live map: every role but pure AP, by the same rule
        the store applies in SQL. O(devices); for overview and summary only."""
        client_min = _client_min(self.cfg("client_evidence_min_frames"))
        return sum(1 for mac, d in self._devices.items()
                   if device_role(mac in self._aps or mac.upper() in self._known_bssids,
                                  d.get("client_frames", 0), client_min) != "ap")

    def build_summary(self) -> dict:
        t = now()
        bands: dict[str, int] = {}
        types: dict[str, int] = {}
        for ev in self._recent:
            bands[ev.band] = bands.get(ev.band, 0) + 1
            types[ev.frame_type] = types.get(ev.frame_type, 0) + 1
        return {
            "ts": t,
            "fps": self.fps(),
            "total_frames": self.total_frames,
            "devices": self.device_count(),
            "access_points": len(self._aps),
            "threats_last_hour": self.store.count_threats_since(t - 3600),
            "band_breakdown": bands,
            "top_frame_types": dict(sorted(types.items(),
                                           key=lambda kv: kv[1], reverse=True)[:8]),
        }

    def overview(self) -> dict:
        t = now()
        # channel histogram + band breakdown from the recent ring (cheap).
        channels: dict[str, int] = {}
        bands: dict[str, int] = {}
        types: dict[str, int] = {}
        talkers: dict[str, int] = {}
        for ev in self._recent:
            bands[ev.band] = bands.get(ev.band, 0) + 1
            types[ev.frame_type] = types.get(ev.frame_type, 0) + 1
            if ev.ch is not None:
                channels[str(ev.ch)] = channels.get(str(ev.ch), 0) + 1
            if ev.src:
                talkers[ev.src] = talkers.get(ev.src, 0) + 1

        sensors = []
        for sid, s in self._sensor_last.items():
            win = self._sensor_fps.get(sid)
            sensors.append({
                "sensor": sid,
                "band": s["band"],
                "frames": s["frames"],
                "fps": round(win.count(t) / 5.0, 1) if win else 0.0,
                "online": (t - s["last_seen"]) < 15,
                "last_seen": round(s["last_seen"], 1),
            })

        return {
            "armed": True,
            "uptime_seconds": round(t - self.started_at, 1),
            "fps": self.fps(),
            "total_frames": self.total_frames,
            "devices": self.device_count(),
            "access_points": len(self._aps),
            "known_aps": sum(1 for b, a in self._aps.items() if self._trusted(b, a)),
            "inferred_aps": sum(1 for a in self._aps.values() if a["observed_via"] == "data"),
            "threats_last_hour": self.store.count_threats_since(t - 3600),
            "sensors": sorted(sensors, key=lambda x: x["band"]),
            "band_breakdown": bands,
            "frame_types": dict(sorted(types.items(),
                                       key=lambda kv: kv[1], reverse=True)),
            "channels": channels,
            "top_talkers": [{"mac": m, "frames": c} for m, c in
                            sorted(talkers.items(), key=lambda kv: kv[1],
                                   reverse=True)[:10]],
            "wazuh": self.wazuh.status(),
            "ws_dropped": self.ws_dropped,
        }
