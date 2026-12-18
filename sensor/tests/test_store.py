"""SQLite persistence, retention and search. Author: gurvinny"""
import json
import time
import unittest
import unittest.mock as mock

from _support import TempDir, frame

from spectre.models import Threat
from spectre.query import fts_expression, parse_query
from spectre.store import Store


def device(mac, last_seen, **kw):
    d = {"mac": mac, "first_seen": last_seen, "last_seen": last_seen,
         "bands": "2.4GHz", "last_rssi": -50, "min_rssi": -50, "max_rssi": -50,
         "frames": 1, "is_random": 0, "last_ssid": None, "client_frames": 0}
    probed = kw.pop("probed", None)
    if probed is not None:
        d.update(probed_ssids=json.dumps(probed), last_probed_ssid=probed[0])
    d.update(kw)
    return d


def ap(bssid, last_seen, ssid="ExampleNet", **kw):
    a = {"bssid": bssid, "ssid": ssid, "band": "2.4GHz", "channels": "6",
         "first_seen": last_seen, "last_seen": last_seen, "last_rssi": -40,
         "beacons": 1, "is_known": 0}
    a.update(kw)
    return a


class StoreCase(unittest.TestCase):

    def setUp(self):
        self.tmp = TempDir()
        self.store = Store(self.tmp.file("spectre.db"))

    def tearDown(self):
        self.store.close()
        self.tmp.cleanup()


class TestFrames(StoreCase):

    def test_roundtrip_newest_first_with_filters(self):
        evs = [frame(100, type="BEACON", ch=1, src="00:00:00:00:00:01"),
               frame(101, band="5GHz", type="DEAUTH", ch=36, src="00:00:00:00:00:02"),
               frame(102, type="DEAUTH", ch=6, src="00:00:00:00:00:03")]
        self.assertEqual(self.store.insert_frames(evs), 3)
        self.assertEqual(self.store.insert_frames([]), 0)
        rows = self.store.recent_frames()
        self.assertEqual([r["src"] for r in rows],
                         ["00:00:00:00:00:03", "00:00:00:00:00:02", "00:00:00:00:00:01"])
        self.assertEqual([r["src"] for r in self.store.recent_frames(frame_type="deauth")],
                         ["00:00:00:00:00:03", "00:00:00:00:00:02"])
        self.assertEqual([r["ch"] for r in self.store.recent_frames(band="5GHz")], [36])
        self.assertEqual(len(self.store.recent_frames(limit=1)), 1)

    def test_prune_deletes_only_frames_past_retention(self):
        now = time.time()
        self.store.insert_frames([frame(now - 3 * 3600, type="BEACON"),
                                  frame(now - 60, type="BEACON")])
        with mock.patch.object(self.store, "_disk_used_percent", return_value=10.0):
            report = self.store.prune(raw_retention_hours=2, disk_guard_percent=85)
        self.assertEqual((report["deleted"], report["guard_deleted"]), (1, 0))
        self.assertEqual(len(self.store.recent_frames()), 1)

    def test_disk_guard_halves_the_window_until_under_threshold(self):
        now = time.time()
        self.store.insert_frames([frame(now - h * 3600 - 60, type="BEACON")
                                  for h in (0, 5, 10, 20)])
        usage = iter([95.0, 95.0, 50.0])  # over, over, then under
        with mock.patch.object(self.store, "_disk_used_percent",
                               side_effect=lambda: next(usage)):
            report = self.store.prune(raw_retention_hours=24, disk_guard_percent=85)
        # 24h keeps all four; 12h drops the 20h one; 6h drops the 10h one.
        self.assertEqual((report["deleted"], report["guard_deleted"],
                          report["window_hours"]), (0, 2, 6))
        self.assertEqual(len(self.store.recent_frames()), 2)

    def test_disk_guard_never_goes_below_one_hour(self):
        now = time.time()
        self.store.insert_frames([frame(now - 30 * 60, type="BEACON")])
        with mock.patch.object(self.store, "_disk_used_percent", return_value=99.0):
            report = self.store.prune(raw_retention_hours=48, disk_guard_percent=85)
        self.assertEqual(report["window_hours"], 1.0)
        self.assertEqual(len(self.store.recent_frames()), 1)


class TestInventory(StoreCase):

    def test_device_upsert_merges_rssi_range_and_keeps_first_seen(self):
        self.store.upsert_devices([device("AA:00:00:00:00:01", 100,
                                          min_rssi=-70, max_rssi=-40)])
        self.store.upsert_devices([device("AA:00:00:00:00:01", 200, first_seen=200,
                                          min_rssi=-60, max_rssi=-50, frames=9)])
        self.store.upsert_devices([device("AA:00:00:00:00:01", 300, first_seen=300,
                                          min_rssi=-90, max_rssi=-30, frames=12)])
        [row] = self.store.list_devices(since=None)
        self.assertEqual((row["first_seen"], row["last_seen"], row["min_rssi"],
                          row["max_rssi"], row["frames"]), (100, 300, -90, -30, 12))

    def test_device_upsert_never_narrows_the_rssi_range(self):
        self.store.upsert_devices([device("AA:00:00:00:00:01", 100,
                                          min_rssi=-70, max_rssi=-40)])
        self.store.upsert_devices([device("AA:00:00:00:00:01", 200,
                                          min_rssi=-60, max_rssi=-50)])
        [row] = self.store.list_devices()
        self.assertEqual((row["min_rssi"], row["max_rssi"]), (-70, -40))

    def test_device_upsert_without_rssi_keeps_the_stored_range(self):
        # A receive-only row (FromDS, #206) has no RSSI of its own; it must not
        # wipe a range already stored, and a range stored as NULL must recover.
        m = "AA:00:00:00:00:01"
        self.store.upsert_devices([device(m, 100, last_rssi=-55, min_rssi=-70, max_rssi=-40)])
        self.store.upsert_devices([device(m, 200, last_rssi=None, min_rssi=None, max_rssi=None)])
        [row] = self.store.list_devices()
        self.assertEqual((row["last_rssi"], row["min_rssi"], row["max_rssi"]), (-55, -70, -40))
        n = "AA:00:00:00:00:02"
        self.store.upsert_devices([device(n, 100, last_rssi=None, min_rssi=None, max_rssi=None)])
        self.store.upsert_devices([device(n, 200, last_rssi=-62, min_rssi=-62, max_rssi=-62)])
        row = [d for d in self.store.list_devices() if d["mac"] == n][0]
        self.assertEqual((row["last_rssi"], row["min_rssi"], row["max_rssi"]), (-62, -62, -62))

    def test_ap_upsert_overwrites_live_fields(self):
        self.store.upsert_aps([ap("00:00:5E:00:53:01", 100)])
        self.store.upsert_aps([ap("00:00:5E:00:53:01", 200, ssid="Renamed",
                                  beacons=50, is_known=1)])
        [row] = self.store.list_aps()
        # is_known is read live from the allowlist, not from the upserted flag.
        self.assertEqual((row["ssid"], row["beacons"], row["is_known"], row["first_seen"]),
                         ("Renamed", 50, 0, 100))
        self.store.add_known_network("Renamed", "00:00:5E:00:53:01", None)
        self.assertEqual(self.store.list_aps()[0]["is_known"], 1)

    def test_scope_bounds_split_active_from_archived(self):
        self.store.upsert_devices([device("AA:00:00:00:00:01", 100),
                                   device("AA:00:00:00:00:02", 200),
                                   device("AA:00:00:00:00:03", 300)])
        macs = lambda rows: [r["mac"][-2:] for r in rows]  # noqa: E731
        self.assertEqual(macs(self.store.list_devices(since=200)), ["03", "02"])
        self.assertEqual(macs(self.store.list_devices(until=200)), ["01"])
        self.assertEqual(macs(self.store.list_devices()), ["03", "02", "01"])
        self.assertEqual(macs(self.store.list_devices(limit=1)), ["03"])

    def test_prune_inventory_exempts_muted_devices_and_known_aps(self):
        old, new = time.time() - 10 * 86400, time.time()
        self.store.upsert_devices([device("AA:00:00:00:00:01", old),
                                   device("AA:00:00:00:00:02", old),
                                   device("AA:00:00:00:00:03", new)])
        self.store.upsert_aps([ap("00:00:5E:00:53:01", old),
                               ap("00:00:5E:00:53:02", old),
                               ap("00:00:5E:00:53:03", new)])
        self.store.add_known_network("Kept", "00:00:5e:00:53:02", None)
        report = self.store.prune_inventory(86400, 86400, ["aa:00:00:00:00:02"])
        self.assertEqual(report, {"devices_purged": 1, "aps_purged": 1})
        self.assertEqual({d["mac"] for d in self.store.list_devices()},
                         {"AA:00:00:00:00:02", "AA:00:00:00:00:03"})
        self.assertEqual({a["bssid"] for a in self.store.list_aps()},
                         {"00:00:5E:00:53:02", "00:00:5E:00:53:03"})


RA, RD, ABSENT = "00:00:5E:00:53:01", "00:00:5E:00:53:10", "00:00:5E:00:53:99"


class TestDeviceRole(StoreCase):
    """Role is derived at read time from AP evidence and a ToDS data count (#205)."""

    def roles(self, **kw):
        return {d["mac"]: d["role"] for d in self.store.list_devices(**kw)}

    def test_role_from_access_points(self):
        self.store.upsert_aps([ap(RA, 100)])
        self.store.upsert_devices([device(RA, 100, client_frames=0), device(RD, 100)])
        self.assertEqual(self.roles(), {RD: "client"})
        self.assertEqual(self.roles(role="ap"), {RA: "ap"})
        self.assertEqual(self.roles(role="client"), {RD: "client"})
        self.assertEqual(self.roles(role="all"), {RA: "ap", RD: "client"})
        [row] = self.store.list_devices(role="ap")
        self.assertEqual(row["client_frames"], 0)

    def test_both_needs_min(self):
        self.store.upsert_aps([ap(RA, 100)])
        self.store.upsert_devices([device(RA, 100, client_frames=4)])
        self.assertEqual(self.roles(role="all"), {RA: "ap"})
        self.assertEqual(self.roles(), {})
        self.store.upsert_devices([device(RA, 101, client_frames=5)])
        self.assertEqual(self.roles(), {RA: "both"})
        self.assertEqual(self.roles(role="both"), {RA: "both"})
        # The threshold is the caller's (a setting), not a constant.
        self.assertEqual(self.roles(role="all", client_min=6), {RA: "ap"})

    def test_known_network_case_insensitive_role(self):
        self.store.add_known_network("X", RA.lower(), None)
        self.store.upsert_devices([device(RA, 100), device(RD, 100)])
        self.assertEqual(self.roles(role="all"), {RA: "ap", RD: "client"})
        self.assertEqual(self.roles(), {RD: "client"})
        # An older row stored lowercase (before add_known_network uppercased).
        other = "00:00:5E:00:53:20"
        with self.store._lock:
            self.store._db.execute("INSERT INTO known_networks(ssid,bssid) VALUES(?,?)",
                                   ("Y", other.lower()))
            self.store._db.commit()
        self.store.upsert_devices([device(other, 100)])
        self.assertEqual(self.roles(role="all")[other], "ap")

    def test_upsert_never_lowers_client_frames(self):
        self.store.upsert_devices([device(RD, 100, client_frames=7)])
        self.store.upsert_devices([device(RD, 200, client_frames=0)])
        [row] = self.store.list_devices(role="all")
        self.assertEqual(row["client_frames"], 7)
        self.store.upsert_devices([device(RD, 300, client_frames=9)])
        self.assertEqual(self.store.list_devices(role="all")[0]["client_frames"], 9)

    def test_upsert_without_client_frames_reads_zero(self):
        d = device(RD, 100)
        d.pop("client_frames", None)
        self.store.upsert_devices([d])
        self.assertEqual(self.store.list_devices()[0]["client_frames"], 0)

    def test_migrate_adds_client_frames(self):
        import sqlite3
        path = self.tmp.file("old.db")
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE devices (mac TEXT PRIMARY KEY, first_seen REAL,"
                   " last_seen REAL, bands TEXT, last_rssi INTEGER, min_rssi INTEGER,"
                   " max_rssi INTEGER, frames INTEGER DEFAULT 0,"
                   " is_random INTEGER DEFAULT 0, last_ssid TEXT)")
        db.execute("INSERT INTO devices(mac,last_seen) VALUES(?,?)", (RD, 100))
        db.commit()
        db.close()
        old = Store(path)
        try:
            [row] = old.list_devices(role="all")
            self.assertEqual((row["client_frames"], row["role"]), (0, "client"))
        finally:
            old.close()

    def test_coverage_points_ap_to_other_tab(self):
        self.store.upsert_aps([ap(RA, 100)])
        self.store.upsert_devices([device(RA, 100), device(RD, 100)])
        q = parse_query(f"{RA} {RD} {ABSENT}")
        cov = self.store.inventory_coverage("devices", q, None, None)
        self.assertEqual(cov["missing"], ["00005e005301", "00005e005399"])
        self.assertEqual(cov["other_tab"], ["00005e005301"])
        # With every role the AP's own device row is found.
        cov = self.store.inventory_coverage("devices", q, None, None, role="all")
        self.assertEqual(cov["missing"], ["00005e005399"])
        # Partial terms take the same role filter.
        cov = self.store.inventory_coverage("devices", parse_query("53:01"), None, None)
        self.assertEqual(cov["missing"], ["5301"])


class TestAssociationStore(StoreCase):
    """Association and probed SSIDs are stored as evidence and resolved at read (#206)."""

    def row(self, **kw):
        [r] = self.store.list_devices(role="all", **kw)
        return r

    def test_assoc_ssid_resolved_at_read(self):
        self.store.upsert_devices([device(RD, 100, assoc_bssid=RA, assoc_seen=100)])
        r = self.row(now=100)
        self.assertEqual((r["assoc_bssid"], r["assoc_ssid"]), (RA, None))
        self.assertNotIn("last_ssid", r)
        self.store.upsert_aps([ap(RA, 100, ssid="ExampleNet")])
        self.assertEqual(self.row(now=100)["assoc_ssid"], "ExampleNet")
        # An AP only ever heard with no SSID (hidden) reads as unknown, not "".
        # (A stored SSID is kept when a later row has none, #207.)
        hidden = "00:00:5E:00:53:0A"
        self.store.upsert_aps([ap(hidden, 101, ssid="")])
        self.store.upsert_devices([device(RD, 101, assoc_bssid=hidden, assoc_seen=101)])
        self.assertIsNone(self.row(now=101)["assoc_ssid"])

    def test_assoc_expires_at_read(self):
        self.store.upsert_aps([ap(RA, 100)])
        self.store.upsert_devices([device(RD, 100, assoc_bssid=RA, assoc_seen=1000)])
        r = self.row(now=1301, assoc_expiry=300)
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"], r["assoc_ssid"]),
                         (None, None, None))
        r = self.row(now=1299, assoc_expiry=300)
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"], r["assoc_ssid"]),
                         (RA, 1000, "ExampleNet"))
        # Exactly the window old is still shown.
        self.assertEqual(self.row(now=1300, assoc_expiry=300)["assoc_bssid"], RA)
        # The window is the caller's (a setting).
        self.assertIsNone(self.row(now=1011, assoc_expiry=10)["assoc_bssid"])
        # No association at all reads null too.
        self.store.upsert_devices([device(RA, 100)])
        r = [d for d in self.store.list_devices(role="all", now=1000) if d["mac"] == RA][0]
        self.assertEqual((r["assoc_bssid"], r["assoc_ssid"]), (None, None))

    def test_upsert_keeps_newer_association(self):
        other = "00:00:5E:00:53:02"
        self.store.upsert_devices([device(RD, 100, assoc_bssid=RA, assoc_seen=200)])
        self.store.upsert_devices([device(RD, 300, assoc_bssid=other, assoc_seen=100)])
        r = self.row(now=200)
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"]), (RA, 200))
        # A fresh row with no association (restart) keeps the stored one.
        self.store.upsert_devices([device(RD, 301)])
        self.assertEqual(self.row(now=200)["assoc_bssid"], RA)
        self.store.upsert_devices([device(RD, 302, assoc_bssid=other, assoc_seen=300)])
        r = self.row(now=300)
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"]), (other, 300))

    def test_upsert_keeps_probes_when_fresh_row_empty(self):
        self.store.upsert_devices([device(RD, 100, probed=["A", "B"])])
        self.store.upsert_devices([device(RD, 200, probed_ssids="[]")])
        r = self.row()
        self.assertEqual((r["probed_ssids"], r["last_probed_ssid"]), (["A", "B"], "A"))
        self.store.upsert_devices([device(RD, 201)])
        self.assertEqual(self.row()["probed_ssids"], ["A", "B"])
        self.store.upsert_devices([device(RD, 202, probed=["C", "A", "B"])])
        r = self.row()
        self.assertEqual((r["probed_ssids"], r["last_probed_ssid"]), (["C", "A", "B"], "C"))

    def test_fresh_probes_merge_ahead_of_stored(self):
        # After a restart the in-memory list holds only new probes; the stored
        # history stays behind them, de-duplicated, capped at 8 (#206).
        self.store.upsert_devices([device(RD, 100, probed=[f"Net{i}" for i in range(7, -1, -1)])])
        self.store.upsert_devices([device(RD, 200, probed=["New", "Net3"])])
        r = self.row()
        self.assertEqual(r["probed_ssids"],
                         ["New", "Net3", "Net7", "Net6", "Net5", "Net4", "Net2", "Net1"])
        self.assertEqual(r["last_probed_ssid"], "New")
        hits = {x["ref"] for x in self.store.search("net7")["results"]}
        self.assertEqual(hits, {RD})
        # Bad stored JSON is history lost, not a failed flush.
        with self.store._lock:
            self.store._db.execute("UPDATE devices SET probed_ssids='nope'")
            self.store._db.commit()
        self.store.upsert_devices([device(RD, 300, probed=["Again"])])
        self.assertEqual(self.row()["probed_ssids"], ["Again"])

    def test_search_finds_probed_ssid(self):
        self.store.upsert_devices([device(RD, 100, probed=["Home", "CoffeeShop"]),
                                   device(ABSENT, 100, probed=["Elsewhere"])])
        q = parse_query("coffeeshop")
        self.assertEqual([d["mac"] for d in self.store.list_devices(q=q)], [RD])
        hits = lambda: {(r["kind"], r["ref"]) for r in self.store.search("coffeeshop")["results"]}
        self.assertEqual(hits(), {("device", RD)})            # FTS
        self.store._reindex_all()
        self.assertEqual(hits(), {("device", RD)})            # rebuilt index
        # A fresh row with no probes keeps the stored ones in the index too.
        self.store.upsert_devices([device(RD, 200)])
        self.assertEqual(hits(), {("device", RD)})
        self.store._fts = False
        self.assertEqual(hits(), {("device", RD)})            # LIKE fallback
        # JSON punctuation is not searchable text.
        self.assertEqual(self.store.list_devices(q=parse_query('","')), [])

    def test_restart_keeps_association_and_probes(self):
        self.store.upsert_aps([ap(RA, 100, ssid="ExampleNet")])
        self.store.upsert_devices([device(RD, 100, assoc_bssid=RA, assoc_seen=100,
                                          probed=["Cafe"])])
        path = self.tmp.file("spectre.db")
        self.store.close()
        self.store = Store(path)
        # The first fresh in-memory row after a restart knows nothing yet.
        self.store.upsert_devices([device(RD, 150)])
        r = self.row(now=150)
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"], r["assoc_ssid"],
                          r["last_probed_ssid"], r["probed_ssids"]),
                         (RA, 100, "ExampleNet", "Cafe", ["Cafe"]))

    def test_bad_probed_json_reads_empty(self):
        self.store.upsert_devices([device(RD, 100)])
        hits = lambda t: {(r["kind"], r["ref"]) for r in self.store.search(t)["results"]}
        # Each value holds the word "json" somewhere a lax reader would find it:
        # in the raw text, or as the string value of a JSON object.
        for raw in ("not json", '{"a": "json"}', "[1, null]"):
            with self.store._lock:
                self.store._db.execute("UPDATE devices SET probed_ssids=?", (raw,))
                self.store._db.commit()
            self.assertEqual(self.row()["probed_ssids"], [], raw)
            self.assertEqual(self.store.list_devices(q=parse_query("json")), [], raw)
            # A rebuilt index skips the bad value but still holds the row.
            self.store._reindex_all()
            self.assertEqual(hits("json"), set(), raw)
            self.assertEqual(hits(RD), {("device", RD)}, raw)

    def test_migrate_adds_association_columns(self):
        import sqlite3
        path = self.tmp.file("old2.db")
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE devices (mac TEXT PRIMARY KEY, first_seen REAL,"
                   " last_seen REAL, bands TEXT, last_rssi INTEGER, min_rssi INTEGER,"
                   " max_rssi INTEGER, frames INTEGER DEFAULT 0,"
                   " is_random INTEGER DEFAULT 0, last_ssid TEXT)")
        db.execute("INSERT INTO devices(mac,last_seen,last_ssid) VALUES(?,?,?)",
                   (RD, 100, "Old"))
        db.commit()
        db.close()
        old = Store(path)
        try:
            [r] = old.list_devices(role="all", now=100)
            self.assertEqual((r["assoc_bssid"], r["last_probed_ssid"], r["probed_ssids"]),
                             (None, None, []))
            old.upsert_devices([device(RD, 200, assoc_bssid=RA, assoc_seen=200,
                                       probed=["New"])])
            [r] = old.list_devices(role="all", now=200)
            self.assertEqual((r["assoc_bssid"], r["probed_ssids"]), (RA, ["New"]))
        finally:
            old.close()



class TestInferredApStore(StoreCase):
    """APs heard only through client data are stored as inferred (#207)."""

    def one(self, **kw):
        [r] = self.store.list_aps(**kw)
        return r

    def test_restart_does_not_downgrade_beaconed_ap(self):
        self.store.upsert_aps([ap(RA, 100, ssid="ExampleNet", observed_via="beacon")])
        # A fresh in-memory row after a restart, re-seen only through data.
        self.store.upsert_aps([ap(RA, 200, ssid="", observed_via="data", beacons=0)])
        r = self.one()
        self.assertEqual((r["observed_via"], r["ssid"], r["last_seen"]),
                         ("beacon", "ExampleNet", 200))

    def test_beacon_upgrades_inferred(self):
        self.store.upsert_aps([ap(RA, 100, ssid="", observed_via="data", beacons=0)])
        self.assertEqual(self.one()["observed_via"], "data")
        self.store.upsert_aps([ap(RA, 200, ssid="ExampleNet", observed_via="beacon",
                                  first_seen=200)])
        r = self.one()
        self.assertEqual((r["observed_via"], r["ssid"], r["first_seen"]),
                         ("beacon", "ExampleNet", 100))

    def test_search_keeps_ssid_after_data_only_upsert(self):
        self.store.upsert_aps([ap(RA, 100, ssid="ExampleNet")])
        self.store.upsert_aps([ap(RA, 200, ssid="", observed_via="data")])
        hits = {(r["kind"], r["ref"]) for r in self.store.search("examplenet")["results"]}
        self.assertIn(("ap", RA), hits)

    def test_get_ap_reads_one_row(self):
        self.store.upsert_aps([ap(RA, 100), ap("00:00:5E:00:53:02", 200, observed_via="data")])
        r = self.store.get_ap(RA)
        self.assertEqual((r["bssid"], r["ssid"], r["observed_via"]), (RA, "ExampleNet", "beacon"))
        self.assertEqual(self.store.get_ap("00:00:5E:00:53:02")["observed_via"], "data")
        self.assertIsNone(self.store.get_ap("00:00:5E:00:53:99"))

    def test_ap_without_observed_via_is_beaconed(self):
        self.store.upsert_aps([ap(RA, 100)])
        self.assertEqual(self.one()["observed_via"], "beacon")

    def test_trust_waits_for_beacon(self):
        self.store.add_known_network("ExampleNet", RA, None)
        self.store.upsert_aps([ap(RA, 100, ssid="", observed_via="data", beacons=0)])
        self.assertEqual(self.one()["is_known"], 0)
        self.assertEqual(self.store.list_aps(trusted=True), [])
        self.store.upsert_aps([ap(RA, 200, ssid="ExampleNet", observed_via="beacon")])
        self.assertEqual(self.one()["is_known"], 1)
        self.assertEqual([a["bssid"] for a in self.store.list_aps(trusted=True)], [RA])

    def test_inferred_hide_filter(self):
        b2 = "00:00:5E:00:53:02"
        self.store.upsert_aps([ap(RA, 100), ap(b2, 200, ssid="", observed_via="data")])
        self.assertEqual({a["bssid"] for a in self.store.list_aps()}, {RA, b2})
        self.assertEqual({a["bssid"] for a in self.store.list_aps(inferred="show")},
                         {RA, b2})
        self.assertEqual([a["bssid"] for a in self.store.list_aps(inferred="hide")], [RA])
        with self.assertRaises(ValueError):
            self.store.list_aps(inferred="bogus")

    def test_inferred_ap_is_still_role_evidence(self):
        self.store.upsert_aps([ap(RA, 100, ssid="", observed_via="data")])
        self.store.upsert_devices([device(RA, 100)])
        self.assertEqual(self.store.list_devices(), [])
        [r] = self.store.list_devices(role="all")
        self.assertEqual(r["role"], "ap")

    def test_prune_keeps_known_beaconed_only(self):
        old = time.time() - 10 * 86400
        b2 = "00:00:5E:00:53:02"
        self.store.upsert_aps([ap(RA, old, ssid="", observed_via="data"),
                               ap(b2, old, observed_via="beacon")])
        self.store.add_known_network("A", RA, None)
        self.store.add_known_network("B", b2, None)
        report = self.store.prune_inventory(86400, 86400, [])
        self.assertEqual(report["aps_purged"], 1)
        self.assertEqual([a["bssid"] for a in self.store.list_aps()], [b2])

    def test_migrate_adds_observed_via_as_beacon(self):
        import sqlite3
        path = self.tmp.file("old3.db")
        db = sqlite3.connect(path)
        db.execute("CREATE TABLE access_points (bssid TEXT PRIMARY KEY, ssid TEXT,"
                   " band TEXT, channels TEXT, first_seen REAL, last_seen REAL,"
                   " last_rssi INTEGER, beacons INTEGER DEFAULT 0,"
                   " is_known INTEGER DEFAULT 0)")
        db.execute("INSERT INTO access_points(bssid,ssid,last_seen) VALUES(?,?,?)",
                   (RA, "Old", 100))
        db.commit()
        db.close()
        old = Store(path)
        try:
            [r] = old.list_aps()
            self.assertEqual((r["ssid"], r["observed_via"]), ("Old", "beacon"))
        finally:
            old.close()


class TestThreatsAndSummaries(StoreCase):

    def test_threat_roundtrip_with_rank_and_detail(self):
        t = Threat(ts=500, rule="evil_twin", severity="critical", title="x",
                   bssid="B", detail={"rogue_bssid": "B", "known": [1, 2]})
        tid = self.store.insert_threat(t, wazuh_sent=True)
        [row] = self.store.list_threats()
        self.assertEqual((row["id"], row["rank"], row["wazuh_sent"], row["detail"]),
                         (tid, 1, 1, {"rogue_bssid": "B", "known": [1, 2]}))

    def test_batch_returns_threat_ids_and_get_threat_reads_one(self):
        a = Threat(ts=10, rule="a", severity="high", title="A", detail={"n": 1})
        b = Threat(ts=11, rule="b", severity="low", title="B")
        ids = self.store.write_batch(threats=[(a, True), (b, False)])
        self.assertEqual(len(ids), 2)
        self.assertEqual([self.store.get_threat(i)["rule"] for i in ids], ["a", "b"])
        row = self.store.get_threat(ids[0])
        self.assertEqual((row["id"], row["wazuh_sent"], row["detail"]), (ids[0], 1, {"n": 1}))
        self.assertIsNone(self.store.get_threat(max(ids) + 1))
        self.assertIsNone(self.store.get_threat(0))
        self.assertEqual(self.store.write_batch(), [])

    def test_threats_list_newest_first_and_count_since(self):
        for ts in (100, 300, 200):
            self.store.insert_threat(Threat(ts=ts, rule="r", severity="low", title=str(ts)))
        self.assertEqual([r["ts"] for r in self.store.list_threats()], [300, 200, 100])
        self.assertEqual(self.store.count_threats_since(200), 2)

    def test_summaries_return_oldest_first_from_the_latest_n(self):
        for ts in (1, 2, 3):
            self.store.insert_summary({"ts": ts, "fps": ts * 10})
        self.assertEqual([s["fps"] for s in self.store.recent_summaries(2)], [20, 30])


class TestKnownNetworksConfigSessions(StoreCase):

    def test_known_networks_store_bssid_uppercase(self):
        rid = self.store.add_known_network("Home", "aa:bb:cc:dd:ee:ff", "2.4GHz", "n")
        self.store.add_known_network("Home", None, None)
        rows = self.store.list_known_networks()
        self.assertEqual([(r["id"], r["bssid"]) for r in rows],
                         [(rid, "AA:BB:CC:DD:EE:FF"), (rid + 1, None)])

    def test_delete_known_by_bssid_removes_every_entry(self):
        self.store.add_known_network("A", "aa:bb:cc:dd:ee:ff", None)
        self.store.add_known_network("B", "AA:BB:CC:DD:EE:FF", None)
        self.store.add_known_network("C", "11:22:33:44:55:66", None)
        self.assertEqual(self.store.delete_known_by_bssid("aa:bb:cc:dd:ee:ff"), 2)
        self.assertEqual([r["ssid"] for r in self.store.list_known_networks()], ["C"])

    def test_delete_known_by_id(self):
        rid = self.store.add_known_network("A", None, None)
        self.store.delete_known_network(rid)
        self.assertEqual(self.store.list_known_networks(), [])

    def test_config_values_roundtrip_as_json(self):
        for key, value in (("i", 3), ("f", 1.5), ("b", False), ("l", ["X"]), ("s", "v")):
            self.store.set_config(key, value)
            self.assertEqual(self.store.get_config(key), value)
        self.assertEqual(self.store.get_config("missing", "dflt"), "dflt")

    def test_sessions_expire(self):
        self.store.create_session("live", "admin", 3600)
        self.store.create_session("dead", "admin", -1)
        self.assertEqual(self.store.get_session("live")["username"], "admin")
        self.assertIsNone(self.store.get_session("dead"))
        self.assertIsNone(self.store.get_session("nope"))
        self.store.delete_session("live")
        self.assertIsNone(self.store.get_session("live"))

    def test_prune_removes_expired_sessions(self):
        self.store.create_session("dead", "admin", -1)
        with mock.patch.object(self.store, "_disk_used_percent", return_value=1.0):
            self.store.prune(48, 85)
        with self.store._lock:
            n = self.store._db.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
        self.assertEqual(n, 0)

    def test_users(self):
        self.assertFalse(self.store.has_users())
        self.store.upsert_user("admin", "h1", "s1")
        self.store.upsert_user("admin", "h2", "s2")
        self.assertTrue(self.store.has_users())
        self.assertEqual({k: self.store.get_user("admin")[k] for k in ("pwd_hash", "salt")},
                         {"pwd_hash": "h2", "salt": "s2"})


D1, D2, D3 = "00:00:5E:00:53:01", "00:00:5E:00:53:02", "00:00:5E:00:53:03"
A1, A2, A3 = "00:00:5E:00:53:A1", "00:00:5E:00:53:A2", "00:00:5E:00:53:A3"


class TestInventoryQuery(StoreCase):
    """Server-side Inventory search, filters and sort (#197, #204)."""

    def setUp(self):
        super().setUp()
        self.store.upsert_devices([
            device(D1, 300, bands="2.4GHz", last_rssi=-40),
            device(D2, 200, bands="2.4GHz,5GHz", last_rssi=-80, probed=["CoffeeShop"]),
            device(D3, 100, bands="5GHz", last_rssi=None),
            # An AP's own frames also give it a device row; it is hidden from the
            # default (clients) list, so these filter tests ask for every role.
            device(A1, 50, bands="2.4GHz", last_rssi=-30),
        ])
        self.store.upsert_aps([
            ap(A1, 300, band="2.4GHz", last_rssi=-30, beacons=5),
            ap(A2, 200, ssid="Other", band="5GHz", last_rssi=-70, beacons=50),
            ap(A3, 10, ssid="OldNet", band="2.4GHz", last_rssi=-60, beacons=1),
        ])

    def devs(self, **kw):
        kw.setdefault("role", "all")
        return [d["mac"] for d in self.store.list_devices(**kw)]

    def aps(self, **kw):
        return [a["bssid"] for a in self.store.list_aps(**kw)]

    def test_list_returns_each_mac(self):
        q = parse_query("00:00:5e:00:53:01, 00-00-5E-00-53-03")
        self.assertEqual(sorted(self.devs(q=q)), [D1, D3])

    def test_one_mac_only_that_row(self):
        self.store.upsert_devices([device("00:00:5E:00:01:53", 400)])
        self.assertEqual(self.devs(q=parse_query("00:00:5e:00:53:01")), [D1])

    def test_partial_mac_matches_anywhere(self):
        self.assertEqual(self.devs(q=parse_query("53:02")), [D2])
        self.assertEqual(sorted(self.devs(q=parse_query("00:00:5e"))), sorted([D1, D2, D3, A1]))
        # Bare hex shorter than a MAC is text, and still finds the MAC.
        self.assertEqual(self.devs(q=parse_query("5e005303")), [D3])

    def test_text_and_mac_or(self):
        self.assertEqual(sorted(self.devs(q=parse_query("coffee 00:00:5E:00:53:01"))), [D1, D2])
        self.assertEqual(self.devs(q=parse_query("coffee shop")), [D2])
        self.assertEqual(self.devs(q=parse_query("coffee nope")), [])
        self.assertEqual(self.aps(q=parse_query("oldnet")), [A3])

    def test_like_metachars_escaped(self):
        self.store.upsert_aps([ap("00:00:5E:00:53:B1", 5, ssid="100% ExampleNet")])
        self.assertEqual(self.aps(q=parse_query("Ex_mple")), [])
        self.assertEqual(self.aps(q=parse_query("0%")), ["00:00:5E:00:53:B1"])
        self.assertEqual(self.aps(q=parse_query("1%0")), [])

    def test_band_filter(self):
        self.assertEqual(self.devs(band="5"), [D2, D3])
        self.assertEqual(self.devs(band="2.4"), [D1, D2, A1])
        self.assertEqual(self.aps(band="2.4"), [A1, A3])
        self.assertEqual(self.aps(band="5"), [A2])
        self.assertEqual(len(self.devs(band="all")), 4)

    def test_sorts(self):
        self.assertEqual(self.devs(), [D1, D2, D3, A1])
        self.assertEqual(self.devs(sort="rssi_desc"), [A1, D1, D2, D3])
        self.assertEqual(self.devs(sort="rssi_asc"), [D2, D1, A1, D3])
        self.assertEqual(self.aps(sort="beacons"), [A2, A1, A3])
        self.assertEqual(self.aps(sort="rssi_asc"), [A2, A3, A1])

    def test_ties_stable(self):
        self.store.upsert_devices([device("00:00:5E:00:53:F2", 500, last_rssi=-10),
                                   device("00:00:5E:00:53:F1", 500, last_rssi=-10)])
        first = self.devs(sort="rssi_desc")
        self.assertEqual(first[:2], ["00:00:5E:00:53:F1", "00:00:5E:00:53:F2"])
        self.assertEqual(self.devs(sort="rssi_desc"), first)
        # Equal RSSI, different last_seen: newest first.
        self.store.upsert_devices([device("00:00:5E:00:53:F3", 600, last_rssi=-10)])
        self.assertEqual(self.devs(sort="rssi_desc")[0], "00:00:5E:00:53:F3")

    def test_bad_values_raise(self):
        with self.assertRaises(ValueError):
            self.store.list_devices(sort="beacons")
        with self.assertRaises(ValueError):
            self.store.list_aps(sort="x")
        with self.assertRaises(ValueError):
            self.store.list_aps(band="6")

    def test_muted_filter(self):
        self.assertEqual(self.devs(muted=["00:00:5e:00:53:02"]), [D2])
        self.assertEqual(self.devs(muted=[]), [])
        self.assertEqual(len(self.devs(muted=None)), 4)

    def test_trust_is_live_for_archived_ap(self):
        with self.store._lock:
            self.store._db.execute("UPDATE access_points SET is_known=1 WHERE bssid=?", (A1,))
            self.store._db.commit()
        # Stored flag alone does not make an AP trusted.
        self.assertEqual(self.aps(trusted=True), [])
        self.assertEqual({a["bssid"]: a["is_known"] for a in self.store.list_aps()}[A1], 0)
        self.store.add_known_network("Old", A3.lower(), None)
        self.assertEqual(self.aps(trusted=True), [A3])
        self.assertEqual({a["bssid"]: a["is_known"] for a in self.store.list_aps()}[A3], 1)
        self.store.prune_inventory(1, 1, [])
        self.assertEqual(self.aps(), [A3])
        self.store.delete_known_by_bssid(A3)
        self.assertEqual(self.aps(trusted=True), [])

    def test_ssid_only_allowlist_not_trusted(self):
        self.store.add_known_network("ExampleNet", None, None)
        self.assertEqual(self.aps(trusted=True), [])

    def test_filters_apply_before_limit(self):
        self.store.upsert_devices([device(f"00:00:5E:00:{i // 256:02X}:{i % 256:02X}", 1000 + i)
                                   for i in range(600)])
        self.assertIn(D3, self.devs(limit=500, band="5"))
        newest = "00:00:5E:00:02:57"
        self.assertEqual(sorted(self.devs(limit=500, q=parse_query(f"{D3} {newest}"))),
                         sorted([newest, D3]))
        self.assertEqual(self.devs(limit=2, sort="rssi_asc", q=parse_query(f"{D1} {D2} {D3}")),
                         [D2, D1])

    def test_coverage(self):
        q = parse_query(f"{D1} {D3} {A2} 00:00:5E:00:53:99")
        cov = self.store.inventory_coverage("devices", q, None, None)
        self.assertEqual(cov, {"asked": 4, "missing": ["00005e0053a2", "00005e005399"],
                               "other_tab": ["00005e0053a2"], "truncated": False})
        cov = self.store.inventory_coverage("devices", q, None, None, band="2.4")
        self.assertEqual(cov["missing"], ["00005e005303", "00005e0053a2", "00005e005399"])
        aps = self.store.inventory_coverage("aps", parse_query(f"{A1} {D2}"), None, None,
                                            trusted=True)
        self.assertEqual(aps["missing"], ["00005e0053a1", "00005e005302"])
        # A1's own device row is a pure AP, hidden on the Devices tab by default.
        self.assertEqual(aps["other_tab"], ["00005e005302"])
        # Scope: the archived A3 is missing from the active window.
        act = self.store.inventory_coverage("aps", parse_query(f"{A1} {A3}"), 100, None)
        self.assertEqual(act["missing"], ["00005e0053a3"])


class TestInventoryCost(StoreCase):
    """A pasted list of full MACs is answered by key lookups, not one pass over
    the table per MAC: list and coverage poll every 5 s on large inventories."""

    ROWS = 1200

    def fill(self):
        hexes = ["%02X:%02X" % (i // 256, i % 256) for i in range(self.ROWS)]
        self.store.upsert_devices([device("02:00:00:00:" + h, 1000.0) for h in hexes])
        self.store.upsert_aps([ap("02:00:00:01:" + h, 1000.0) for h in hexes])

    def ops(self, fn):
        conn, n = self.store._read(), [0]

        def tick():
            n[0] += 1
            return 0
        conn.set_progress_handler(tick, 100)
        try:
            fn()
        finally:
            conn.set_progress_handler(None, 100)
        return n[0]

    def test_full_mac_list_costs_less_than_one_scan(self):
        self.fill()
        full = parse_query(" ".join("0A:0B:0C:0D:%02X:%02X" % (i, i) for i in range(64)))
        baseline = self.ops(lambda: self.store.list_devices(500, q=parse_query("0a:0b:0c")))
        self.assertGreater(baseline, 50)  # a partial MAC really is one pass over the table
        for name, fn in (
                ("list devices", lambda: self.store.list_devices(500, q=full)),
                ("list aps", lambda: self.store.list_aps(500, q=full)),
                ("coverage devices", lambda: self.store.inventory_coverage("devices", full, None, None)),
                ("coverage aps", lambda: self.store.inventory_coverage("aps", full, None, None))):
            self.assertLess(self.ops(fn), baseline, name)

    def test_every_stored_separator_form_matches_a_full_mac(self):
        self.store.upsert_devices([device("0A-0B-0C-0D-0E-01", 1000.0),
                                   device("0A0B0C0D0E02", 1000.0)])
        q = parse_query("0a:0b:0c:0d:0e:01 0A-0B-0C-0D-0E-02 0a:0b:0c:0d:0e:03")
        self.assertEqual({d["mac"] for d in self.store.list_devices(500, q=q)},
                         {"0A-0B-0C-0D-0E-01", "0A0B0C0D0E02"})
        self.assertEqual(self.store.inventory_coverage("devices", q, None, None)["missing"],
                         ["0a0b0c0d0e03"])

    def test_full_and_partial_terms_together(self):
        self.store.upsert_devices([device("0A:0B:0C:0D:0E:01", 1000.0),
                                   device("0A:0B:0C:FF:FF:FF", 1000.0)])
        q = parse_query("0a:0b:0c:0d:0e:01 0a:0b:0c:ff 0a:0b:0c:0d:0e:09")
        self.assertEqual({d["mac"] for d in self.store.list_devices(500, q=q)},
                         {"0A:0B:0C:0D:0E:01", "0A:0B:0C:FF:FF:FF"})
        self.assertEqual(self.store.inventory_coverage("devices", q, None, None)["missing"],
                         ["0a0b0c0d0e09"])


class TestSearch(StoreCase):

    def setUp(self):
        super().setUp()
        self.store.upsert_devices([device("2A:2F:D0:11:22:33", 100, probed=["CoffeeShop"],
                                          is_random=1)])
        self.store.upsert_aps([ap("00:00:5E:00:53:01", 100, ssid="ExampleNet")])
        self.store.insert_threat(Threat(ts=1, rule="deauth_flood", severity="high",
                                        title="Deauth flood on 00:00:5E:00:53:01"))
        self.store.add_known_network("TrustedHome", "11:22:33:44:55:66", None)

    def kinds(self, q):
        return sorted({(r["kind"], r["ref"]) for r in self.store.search(q)["results"]})

    def test_partial_colonless_mac_prefix_finds_the_device(self):
        self.assertEqual(self.kinds("2a2fd0"), [("device", "2A:2F:D0:11:22:33")])

    def test_ssid_search_finds_ap_and_threat_by_bssid(self):
        self.assertIn(("ap", "00:00:5E:00:53:01"), self.kinds("ExampleNet"))
        self.assertIn("threat", {k for k, _ in self.kinds("deauth")})
        self.assertEqual({k for k, _ in self.kinds("TrustedHome")}, {"known"})

    def test_hostile_query_is_neutralised(self):
        self.assertEqual(fts_expression(parse_query('x" OR 1=1; DROP TABLE devices; --')),
                         '("x"* AND "or"* AND "1"* AND "1"* AND "drop"* AND "table"* AND "devices"*)')
        self.assertEqual(self.store.search('x" OR 1=1; DROP TABLE devices; --')["results"], [])
        self.assertEqual(self.store.search('"*NEAR(')["results"], [])
        self.assertEqual(self.store.search(""), {"results": [], "macs": []})
        self.assertEqual(len(self.store.list_devices()), 1)

    def test_two_macs_each_returned(self):
        self.assertEqual(
            {r for k, r in self.kinds("2A:2F:D0:11:22:33, 00-00-5e-00-53-01") if k in ("device", "ap")},
            {"2A:2F:D0:11:22:33", "00:00:5E:00:53:01"})

    def test_one_mac_not_reordered_octets(self):
        self.store.upsert_devices([device("00:00:5E:00:53:01", 100),
                                   device("53:01:00:00:5E:00", 100)])
        refs = {r for k, r in self.kinds("00:00:5E:00:53:01") if k in ("device", "ap")}
        self.assertEqual(refs, {"00:00:5E:00:53:01"})

    def test_oui_prefix(self):
        self.store.upsert_devices([device("00:00:5E:00:53:77", 100)])
        refs = {r for k, r in self.kinds("00:00:5e") if k == "device"}
        self.assertEqual(refs, {"00:00:5E:00:53:77"})
        self.assertIn(("ap", "00:00:5E:00:53:01"), self.kinds("00:00:5e"))

    def test_inventory_first_with_list(self):
        bssids = [f"00:00:5E:00:54:{i:02X}" for i in range(10)]
        # Long SSIDs make the AP rows rank below the short threat rows, so plain
        # rank order would let the threats crowd the APs out of the limit.
        long_ssid = " ".join(f"word{w}" for w in range(40))
        self.store.upsert_aps([ap(b, 100, ssid=f"{long_ssid} {i}") for i, b in enumerate(bssids)])
        for b in bssids:
            for n in range(3):
                self.store.insert_threat(Threat(ts=200 + n, rule="t", severity="high",
                                                title="T", bssid=b))
        plain = self.store._search_fts(fts_expression(parse_query(" ".join(bssids))), 20, False)
        self.assertLess(len([r for r in plain if r["kind"] == "ap"]), 10,
                        "fixture: rank alone must crowd APs out, or this test proves nothing")
        res = self.store.search(" ".join(bssids))["results"]
        self.assertLessEqual(len(res), 50)
        self.assertEqual({r["ref"] for r in res if r["kind"] == "ap"}, set(bssids))
        kinds = [r["kind"] for r in res]
        self.assertIn("threat", kinds)
        self.assertLess(max(i for i, k in enumerate(kinds) if k == "ap"),
                        min(i for i, k in enumerate(kinds) if k == "threat"))

    def test_limit_grows_with_the_list(self):
        macs = [f"00:00:5E:00:55:{i:02X}" for i in range(30)]
        self.store.upsert_devices([device(m, 100) for m in macs])
        self.assertEqual(len(self.store.search(" ".join(macs))["results"]), 30)
        self.assertEqual(len(self.store.search(" ".join(macs), limit=5)["results"]), 30)
        many = [f"00:00:5E:00:56:{i:02X}" for i in range(60)]
        self.store.upsert_devices([device(m, 100) for m in many])
        self.assertEqual(len(self.store.search(" ".join(many))["results"]), 50)

    def test_punctuated_ssid(self):
        self.store.upsert_aps([ap("00:00:5E:00:53:B0", 100, ssid="Bob's Net")])
        self.assertIn(("ap", "00:00:5E:00:53:B0"), self.kinds("bob's"))
        self.store._fts = False
        self.assertIn(("ap", "00:00:5E:00:53:B0"), self.kinds("bob's"))

    def test_like_fallback_list(self):
        self.store.upsert_devices([device("00:00:5E:00:53:01", 100),
                                   device("53:01:00:00:5E:00", 100)])
        self.store._fts = False
        self.assertEqual(
            {r for k, r in self.kinds("2a:2f:d0:11:22:33 00:00:5e:00:53:01") if k == "device"},
            {"2A:2F:D0:11:22:33", "00:00:5E:00:53:01"})
        self.assertEqual({r for k, r in self.kinds("00:00:5E:00:53:01") if k == "device"},
                         {"00:00:5E:00:53:01"})
        # A partial MAC is a prefix in the fallback too, as in FTS.
        self.assertEqual({r for k, r in self.kinds("53:01") if k == "device"},
                         {"53:01:00:00:5E:00"})

    def test_macs_echoed(self):
        self.assertEqual(self.store.search("AA:BB:CC:DD:EE:FF x")["macs"], ["aabbccddeeff"])
        self.assertEqual(self.store.search("examplenet")["macs"], [])

    def test_purged_device_leaves_the_index(self):
        self.store.prune_inventory(1, 10**9, [])
        self.assertEqual(self.kinds("2a2fd0"), [])

    def test_like_fallback_without_fts(self):
        self.store._fts = False
        self.assertEqual(self.kinds("CoffeeShop"), [("device", "2A:2F:D0:11:22:33")])
        self.assertEqual(self.kinds("Example%"), [("ap", "00:00:5E:00:53:01")])
        # A user's "_" must not act as a LIKE single-character wildcard.
        self.assertEqual(self.kinds("Ex_mpleNet"), [])

    def test_reindex_rebuilds_from_durable_tables(self):
        with self.store._lock:
            self.store._db.execute("DELETE FROM search_fts")
        self.store._reindex_all()
        self.assertEqual(self.kinds("2a2fd0"), [("device", "2A:2F:D0:11:22:33")])


if __name__ == "__main__":
    unittest.main()
