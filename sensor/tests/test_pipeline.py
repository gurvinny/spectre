"""Ingest -> inventory -> detect -> store -> forward -> stream. Author: gurvinny"""
import asyncio
import dataclasses
import json
import time
import unittest

from _support import TempDir, UdpSink, frame, sim_events

from spectre.config import Config
from spectre.pipeline import SUBSCRIBER_QUEUE_CAP, Pipeline
from spectre.store import Store

AP = "00:00:5E:00:53:01"
ROGUE = "00:00:5E:00:53:66"
DEV = "00:00:5E:00:53:10"


class PipelineCase(unittest.TestCase):

    def setUp(self):
        self.tmp = TempDir()
        self.sink = UdpSink()
        self.store = Store(self.tmp.file("spectre.db"))
        self.cfg = Config(self.store)
        # Never let a test reach the default SIEM address.
        self.cfg.set("wazuh_host", "127.0.0.1")
        self.cfg.set("wazuh_port", self.sink.port)
        # The simulator draws random RSSI per frame, which the RSSI-jump rule
        # rightly flags; park it so each test sees only the rule it is about.
        self.cfg.set("rssi_jump_db", 999)
        self.pipe = Pipeline(self.store, self.cfg)

    def tearDown(self):
        self.store.close()
        self.sink.close()
        self.tmp.cleanup()

    def now_events(self, events):
        """Re-stamp scenario events to the present so cooldowns behave as live."""
        base = time.time()
        return [dataclasses.replace(e, received_at=base + i * 0.01)
                for i, e in enumerate(events)]


class TestInventory(PipelineCase):

    def test_beacon_from_its_own_bssid_becomes_an_ap(self):
        t = time.time()
        self.pipe.ingest(frame(t, type="BEACON", ch=6, rssi=-40, src=AP,
                               dst="FF:FF:FF:FF:FF:FF", bssid=AP, ssid="ExampleNet"))
        self.pipe.ingest(frame(t + 1, type="BEACON", ch=11, rssi=-45, src=AP,
                               dst="FF:FF:FF:FF:FF:FF", bssid=AP, ssid="?"))
        self.pipe._flush_inventory()
        [row] = self.store.list_aps()
        self.assertEqual((row["bssid"], row["ssid"], row["channels"], row["beacons"],
                          row["last_rssi"]), (AP, "ExampleNet", "6,11", 2, -45))

    def test_client_frame_is_a_device_not_an_ap(self):
        t = time.time()
        for i, rssi in enumerate((-70, -40, -55)):
            self.pipe.ingest(frame(t + i, type="PROBE_REQ", rssi=rssi, src=DEV,
                                   dst="FF:FF:FF:FF:FF:FF", bssid=AP, ssid="Home"))
        self.pipe._flush_inventory()
        self.assertEqual(self.store.list_aps(), [])
        [d] = self.store.list_devices()
        self.assertEqual((d["mac"], d["frames"], d["min_rssi"], d["max_rssi"],
                          d["last_rssi"], d["last_probed_ssid"], d["bands"]),
                         (DEV, 3, -70, -40, -55, "Home", "2.4GHz"))

    def test_broadcast_source_is_not_inventoried(self):
        self.pipe.ingest(frame(time.time(), type="DATA", src="ff:ff:ff:ff:ff:ff"))
        self.pipe._flush_inventory()
        self.assertEqual(self.store.list_devices(), [])

    def test_known_ap_is_flagged_after_refresh(self):
        self.store.add_known_network("ExampleNet", AP.lower(), None)
        self.pipe.refresh_known_networks()
        self.pipe.ingest(frame(time.time(), type="BEACON", src=AP, bssid=AP,
                               ssid="ExampleNet"))
        self.pipe._flush_inventory()
        self.assertEqual(self.store.list_aps()[0]["is_known"], 1)
        self.assertEqual(self.pipe.overview()["known_aps"], 1)

    def test_frames_are_buffered_then_flushed(self):
        self.pipe.ingest(frame(time.time(), type="BEACON", src=AP, bssid=AP))
        self.assertEqual(self.store.recent_frames(), [])
        self.pipe.flush()
        self.assertEqual(len(self.store.recent_frames()), 1)

    def test_prune_inventory_drops_stale_but_keeps_muted(self):
        old = time.time() - 3 * 86400
        self.cfg.set("muted_devices", [DEV])
        for mac in (DEV, "00:00:5E:00:53:11"):
            self.pipe.ingest(frame(old, type="PROBE_REQ", src=mac))
        self.pipe._flush_inventory()
        self.pipe._prune_inventory()
        self.assertEqual(set(self.pipe._devices), {DEV})
        self.assertEqual([d["mac"] for d in self.store.list_devices()], [DEV])

    def test_prune_keeps_an_ap_trusted_after_it_went_quiet(self):
        old = time.time() - 400 * 86400
        for bssid in (AP, "00:00:5E:00:53:02"):
            self.pipe.ingest(frame(old, type="BEACON", src=bssid, dst="FF:FF:FF:FF:FF:FF",
                                   bssid=bssid, ssid="ExampleNet"))
        self.pipe._flush_inventory()
        # Trusted only now: its live-map row still says is_known 0.
        self.store.add_known_network("ExampleNet", AP, None)
        self.pipe.refresh_known_networks()
        self.pipe._prune_inventory()
        self.assertEqual(set(self.pipe._aps), {AP})
        self.assertEqual([a["bssid"] for a in self.store.list_aps()], [AP])

OTHER = "00:00:5E:00:53:02"


class TestDeviceRole(PipelineCase):
    """A beaconing MAC is an AP, not a client device, unless it sends ToDS data (#205)."""

    def ingest(self, t, **fields):
        self.pipe.ingest(frame(t, **fields))

    def beacon(self, t, mac=AP, ssid="ExampleNet"):
        self.ingest(t, type="BEACON", src=mac, dst="FF:FF:FF:FF:FF:FF", bssid=mac, ssid=ssid)

    def tods(self, t, n, mac=AP):
        for i in range(n):
            self.ingest(t + i * 0.01, type="DATA", src=mac, dst=OTHER, bssid=OTHER, fl=0x01)

    def roles(self):
        self.pipe._flush_inventory()
        return {d["mac"]: d["role"] for d in self.store.list_devices(role="all")}

    def test_beacon_then_frames_is_ap_not_device(self):
        t = time.time()
        self.beacon(t)
        self.ingest(t + 1, type="PROBE_RESP", src=AP, dst=DEV, bssid=AP, ssid="ExampleNet")
        self.ingest(t + 2, type="DATA", src=AP, dst=DEV, bssid=AP, fl=0x02)
        # DEV receives FromDS data, so it is a client row (#206); the AP is not.
        self.assertEqual(self.roles(), {AP: "ap", DEV: "client"})
        self.assertEqual([d["mac"] for d in self.store.list_devices()], [DEV])
        self.assertEqual(self.pipe.overview()["devices"], 1)
        self.assertEqual(self.pipe.build_summary()["devices"], 1)
        self.assertEqual(self.pipe.overview()["access_points"], 1)

    def test_frame_before_first_beacon_reclassifies_without_work(self):
        t = time.time()
        self.ingest(t, type="DATA", src=AP, dst=DEV, bssid=AP, fl=0x02)
        self.assertEqual(self.roles(), {AP: "client", DEV: "client"})
        self.assertEqual(self.pipe.overview()["devices"], 2)
        self.beacon(t + 1)
        self.assertEqual(self.roles(), {AP: "ap", DEV: "client"})
        self.assertEqual([d["mac"] for d in self.store.list_devices()], [DEV])
        self.assertEqual(self.pipe.overview()["devices"], 1)

    def test_beaconing_mac_with_five_tods_is_both(self):
        t = time.time()
        self.beacon(t)
        self.tods(t + 1, 4)
        self.assertEqual(self.roles()[AP], "ap")
        self.assertEqual(self.pipe.device_count(), 0)
        self.tods(t + 2, 1)
        self.assertEqual(self.roles()[AP], "both")
        self.assertEqual([d["mac"] for d in self.store.list_devices()], [AP])
        self.assertEqual(self.pipe.overview()["devices"], 1)
        self.assertEqual(self.pipe.build_summary()["devices"], 1)

    def test_threshold_follows_setting(self):
        self.cfg.set("client_evidence_min_frames", 2)
        t = time.time()
        self.beacon(t)
        self.tods(t + 1, 2)
        self.assertEqual(self.pipe.device_count(), 1)

    def test_bad_threshold_setting_is_clamped(self):
        t = time.time()
        self.beacon(t)
        for bad in (0, None, "x"):
            self.cfg.set("client_evidence_min_frames", bad)
            self.assertEqual(self.pipe.device_count(), 0, repr(bad))
            self.assertEqual(self.pipe.build_summary()["devices"], 0, repr(bad))

    def test_scan_probes_never_make_both(self):
        t = time.time()
        self.beacon(t)
        for i in range(50):
            self.ingest(t + 1 + i * 0.01, type="PROBE_REQ", src=AP, dst="FF:FF:FF:FF:FF:FF",
                        bssid="FF:FF:FF:FF:FF:FF", fl=0x01)
        for kind in ("AUTH", "ASSOC_REQ"):
            for i in range(5):
                self.ingest(t + 2 + i * 0.01, type=kind, src=AP, dst=OTHER, bssid=OTHER,
                            fl=0x01)
        # FromDS and WDS data from the AP are the AP's own traffic.
        for fl in (0x02, 0x03):
            for i in range(5):
                self.ingest(t + 3 + i * 0.01, type="DATA", src=AP, dst=OTHER, bssid=AP,
                            fl=fl)
        self.assertEqual(self.roles()[AP], "ap")
        self.assertEqual(self.pipe._devices[AP]["client_frames"], 0)
        # Only OTHER, the receiver of the AP's FromDS data (#206), is a client.
        self.assertEqual(self.pipe.device_count(), 1)
        self.assertEqual(self.roles()[OTHER], "client")

    def test_known_network_mac_is_ap(self):
        self.store.add_known_network("Mine", DEV.lower(), None)
        self.pipe.refresh_known_networks()
        self.ingest(time.time(), type="DATA", src=DEV, dst=OTHER, bssid=DEV, fl=0x02)
        self.assertEqual(self.pipe.overview()["devices"], 1)        # OTHER only
        self.assertEqual(self.roles(), {DEV: "ap", OTHER: "client"})

    def test_sql_and_memory_roles_agree(self):
        t = time.time()
        self.beacon(t)                                    # ap
        self.beacon(t, mac=OTHER)
        self.tods(t + 1, 5, mac=OTHER)                    # both
        self.ingest(t + 2, type="PROBE_REQ", src=DEV)     # client
        self.ingest(t + 2, type="PROBE_REQ", src="00:00:5E:00:53:11")
        roles = self.roles()
        self.assertEqual(sorted(roles.values()), ["ap", "both", "client", "client"])
        self.assertEqual(self.pipe.device_count(),
                         sum(1 for r in roles.values() if r != "ap"))

    def test_device_ssid_not_taken_from_own_beacons(self):
        t = time.time()
        self.beacon(t, ssid="ExampleNet")
        self.ingest(t + 1, type="PROBE_RESP", src=AP, dst=DEV, bssid=AP, ssid="ExampleNet")
        self.pipe._flush_inventory()
        [row] = self.store.list_devices(role="all")
        self.assertEqual((row["last_probed_ssid"], row["probed_ssids"]), (None, []))


DEV2 = "00:00:5E:00:53:20"


class TestAssociation(PipelineCase):
    """The AP a client is connected to comes from data frames; what it probes
    for is kept apart (#206)."""

    def ingest(self, t, **fields):
        self.pipe.ingest(frame(t, **fields))

    def rows(self):
        self.pipe._flush_inventory()
        return {d["mac"]: d for d in self.store.list_devices(role="all")}

    def probe(self, t, ssid, mac=DEV):
        self.ingest(t, type="PROBE_REQ", src=mac, dst="FF:FF:FF:FF:FF:FF",
                    bssid="FF:FF:FF:FF:FF:FF", ssid=ssid)

    def test_tods_sets_association(self):
        t = time.time()
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01)
        r = self.rows()[DEV]
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"]), (AP, t))

    def test_fromds_creates_receiver_device(self):
        t = time.time()
        self.ingest(t, type="DATA", src=AP, dst=DEV2, bssid=AP, fl=0x02, rssi=-30)
        rows = self.rows()
        self.assertEqual((rows[DEV2]["assoc_bssid"], rows[DEV2]["role"]), (AP, "client"))
        # It transmitted nothing: no frames and no RSSI of its own.
        self.assertEqual((rows[DEV2]["frames"], rows[DEV2]["last_rssi"]), (0, None))
        # The AP's own transmission is not its association.
        self.assertIsNone(rows[AP]["assoc_bssid"])
        # A later ToDS frame from it counts on the same row.
        self.ingest(t + 1, type="DATA", src=DEV2, dst=AP, bssid=AP, fl=0x01, rssi=-61)
        r = self.rows()[DEV2]
        self.assertEqual((r["frames"], r["last_rssi"], r["assoc_seen"]), (1, -61, t + 1))

    def test_wds_and_broadcast_ignored(self):
        t = time.time()
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x03)
        self.ingest(t, type="DATA", src=AP, dst="01:00:5E:00:00:FB", bssid=AP, fl=0x02)
        self.ingest(t, type="DATA", src=AP, dst="FF:FF:FF:FF:FF:FF", bssid=AP, fl=0x02)
        rows = self.rows()
        self.assertEqual(set(rows), {DEV, AP})
        self.assertIsNone(rows[DEV]["assoc_bssid"])

    def test_probe_sets_probes_not_association(self):
        self.probe(time.time(), "Cafe")
        r = self.rows()[DEV]
        self.assertEqual((r["last_probed_ssid"], r["probed_ssids"], r["assoc_bssid"]),
                         ("Cafe", ["Cafe"], None))
        self.assertNotIn("last_ssid", r)

    def test_probe_set_capped_and_deduped(self):
        t = time.time()
        names = [f"Net{i}" for i in range(10)]
        for i, n in enumerate(names):
            self.probe(t + i, n)
        # Memory per device stays bounded, not only what is stored.
        self.assertEqual(len(self.pipe._devices[DEV]["probed_ssids"]), 8)
        r = self.rows()[DEV]
        self.assertEqual(r["probed_ssids"], names[::-1][:8])
        self.probe(t + 20, names[7])        # the 3rd most recent, repeated
        r = self.rows()[DEV]
        self.assertEqual(r["probed_ssids"][0], "Net7")
        self.assertEqual(len(r["probed_ssids"]), 8)
        self.assertEqual(r["probed_ssids"].count("Net7"), 1)
        self.assertEqual(r["probed_ssids"], ["Net7", "Net9", "Net8", "Net6", "Net5",
                                             "Net4", "Net3", "Net2"])
        self.assertEqual(r["last_probed_ssid"], "Net7")

    def test_empty_and_wildcard_probe_ignored(self):
        t = time.time()
        self.probe(t, "Cafe")
        self.probe(t + 1, "")
        self.probe(t + 2, "?")
        r = self.rows()[DEV]
        self.assertEqual((r["last_probed_ssid"], r["probed_ssids"]), ("Cafe", ["Cafe"]))

    def test_other_frames_never_set_probes(self):
        t = time.time()
        for kind in ("ASSOC_REQ", "REASSOC_REQ"):
            self.ingest(t, type=kind, src=DEV, dst=AP, bssid=AP, ssid="Elsewhere")
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01, ssid="Elsewhere")
        r = self.rows()[DEV]
        self.assertEqual((r["last_probed_ssid"], r["probed_ssids"]), (None, []))

    def test_spoofed_deauth_does_not_clear(self):
        t = time.time()
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01)
        for kind in ("DEAUTH", "DISASSOC"):
            self.ingest(t + 1, type=kind, src=AP, dst=DEV, bssid=AP, fl=0x02)
            self.ingest(t + 1, type=kind, src=DEV, dst=ROGUE, bssid=ROGUE, fl=0x01)
        r = self.rows()[DEV]
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"]), (AP, t))
        # Management frames create no receiver device either.
        self.ingest(t + 2, type="AUTH", src=AP, dst=DEV2, bssid=AP, fl=0x02)
        self.assertNotIn(DEV2, self.rows())

    def test_new_ap_replaces_association(self):
        t = time.time()
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01)
        self.ingest(t + 1, type="DATA", src=ROGUE, dst=DEV, bssid=ROGUE, fl=0x02)
        self.assertEqual(self.rows()[DEV]["assoc_bssid"], ROGUE)

    def test_receiver_then_sender_keeps_its_rssi_range(self):
        t = time.time()
        self.ingest(t, type="DATA", src=AP, dst=DEV2, bssid=AP, fl=0x02, rssi=-30)
        self.rows()
        for i, rssi in enumerate((-62, -70, -55)):
            self.ingest(t + 1 + i, type="DATA", src=DEV2, dst=AP, bssid=AP, fl=0x01, rssi=rssi)
        r = self.rows()[DEV2]
        self.assertEqual((r["last_rssi"], r["min_rssi"], r["max_rssi"]), (-55, -70, -55))

    def test_restart_then_receive_keeps_rssi_and_probes(self):
        t = time.time()
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01, rssi=-50)
        for i in range(3):
            self.probe(t + i, f"Net{i}")
        self.rows()
        self.pipe = Pipeline(self.store, self.cfg)        # restart: empty maps
        self.ingest(t + 5, type="DATA", src=AP, dst=DEV, bssid=AP, fl=0x02, rssi=-20)
        self.probe(t + 6, "NewNet")
        r = self.rows()[DEV]
        self.assertEqual((r["min_rssi"], r["max_rssi"]), (-50, -50))
        self.assertEqual(r["probed_ssids"], ["NewNet", "Net2", "Net1", "Net0"])

    def test_restart_keeps_association_and_probes(self):
        t = time.time()
        self.ingest(t, type="BEACON", src=AP, dst="FF:FF:FF:FF:FF:FF", bssid=AP,
                    ssid="ExampleNet")
        self.ingest(t, type="DATA", src=DEV, dst=AP, bssid=AP, fl=0x01)
        self.probe(t, "Cafe")
        self.pipe._flush_inventory()
        self.pipe = Pipeline(self.store, self.cfg)        # restart: empty maps
        self.ingest(t + 5, type="DATA", src=DEV, dst="00:00:5E:00:53:30", fl=0x00)
        r = self.rows()[DEV]
        self.assertEqual((r["assoc_bssid"], r["assoc_ssid"], r["probed_ssids"]),
                         (AP, "ExampleNet", ["Cafe"]))



B = "00:00:5E:00:53:0B"
C = "00:00:5E:00:53:0C"
D = "00:00:5E:00:53:0D"


def flood_bssid(i: int) -> str:
    """A distinct locally administered BSSID per *i* (a forged-BSSID flood)."""
    return "02:00:00:00:%02X:%02X" % (i >> 8, i & 0xFF)


class TestInferredAps(PipelineCase):
    """A BSSID heard only through client data frames becomes an inferred AP (#207)."""

    def ingest(self, t, **fields):
        self.pipe.ingest(frame(t, **fields))

    def tods(self, t, bssid=B, src=DEV, **kw):
        self.ingest(t, type="DATA", src=src, dst=bssid, bssid=bssid, fl=0x01, **kw)

    def aps(self):
        self.pipe._flush_inventory()
        return {a["bssid"]: a for a in self.store.list_aps()}

    def test_n_tods_frames_create_inferred_ap(self):
        t = time.time()
        for i in range(5):
            self.tods(t + i, ch=6, rssi=-70)
        b = self.aps()[B]
        self.assertEqual((b["observed_via"], b["ssid"], b["beacons"], b["channels"],
                          b["first_seen"], b["last_seen"]),
                         ("data", "", 0, "6", t + 4, t + 4))
        # A ToDS frame is the client's signal, not the AP's.
        self.assertIsNone(b["last_rssi"])
        self.assertNotIn(B, self.pipe._ap_candidates)

    def test_fewer_than_n_create_nothing(self):
        t = time.time()
        for i in range(4):
            self.tods(t + i)
        self.assertNotIn(B, self.aps())

    def test_min_follows_setting(self):
        self.cfg.set("inferred_ap_min_frames", 3)
        self.pipe.refresh_inferred_settings()
        t = time.time()
        for i in range(2):
            self.tods(t + i)
        self.assertNotIn(B, self.aps())
        self.tods(t + 2)
        self.assertIn(B, self.aps())

    def test_frames_outside_window_create_nothing(self):
        t = time.time()
        for i in range(5):
            self.tods(t + i * 30)
        self.assertNotIn(B, self.aps())
        # Three more complete five inside the window (t+90 .. t+123).
        for dt in (121, 122, 123):
            self.tods(t + dt)
        self.assertIn(B, self.aps())

    def test_window_follows_setting(self):
        self.cfg.set("inferred_ap_window_seconds", 200)
        self.pipe.refresh_inferred_settings()
        t = time.time()
        for i in range(5):
            self.tods(t + i * 30)
        self.assertIn(B, self.aps())

    def test_bad_settings_read_as_defaults(self):
        t = time.time()
        # Four frames: a bad minimum read as 1 (or 0) would infer B.
        for bad in (None, "x", 0, -1):
            self.cfg.set("inferred_ap_min_frames", bad)
            self.cfg.set("inferred_ap_window_seconds", bad)
            self.pipe.refresh_inferred_settings()
            self.tods(t)
        self.assertNotIn(B, self.aps())

    def test_settings_not_read_per_frame(self):
        # Config reads hit SQLite; a forged flood must not pay that per frame.
        reads = []
        real = self.pipe.cfg
        self.pipe.cfg = lambda key, default=None: (reads.append(key), real(key, default))[1]
        t = time.time()
        for i in range(4):
            self.tods(t + i)
            self.tods(t + i, bssid=flood_bssid(i))
        self.assertEqual([k for k in reads if k.startswith("inferred_ap_")], [])

    def test_prune_tick_rereads_the_settings(self):
        self.cfg.set("inferred_ap_min_frames", 3)
        t = time.time()
        for i in range(3):
            self.tods(t + i)
        self.assertNotIn(B, self.aps())          # read at the last tick: still 5
        self.pipe._prune_inventory()
        self.tods(t + 3)                         # four frames, minimum now 3
        self.assertIn(B, self.aps())

    def test_fromds_counts_and_gives_rssi(self):
        t = time.time()
        for i in range(5):
            self.ingest(t + i, type="DATA", src=B, dst=DEV, bssid=B, fl=0x02, rssi=-44)
        b = self.aps()[B]
        self.assertEqual((b["observed_via"], b["last_rssi"]), ("data", -44))

    def test_data_refreshes_inferred_ap_only(self):
        t = time.time()
        for i in range(5):
            self.tods(t + i, ch=6)
        self.ingest(t + 10, type="DATA", src=B, dst=DEV, bssid=B, fl=0x02, rssi=-50, ch=11)
        b = self.aps()[B]
        self.assertEqual((b["last_seen"], b["last_rssi"], b["channels"]), (t + 10, -50, "6,11"))
        # A beaconed AP is refreshed by its beacons, not by data.
        self.ingest(t, type="BEACON", src=AP, dst="FF:FF:FF:FF:FF:FF", bssid=AP,
                    ssid="ExampleNet", ch=1, rssi=-40)
        self.ingest(t + 20, type="DATA", src=AP, dst=DEV, bssid=AP, fl=0x02, rssi=-80, ch=1)
        a = self.aps()[AP]
        self.assertEqual((a["last_seen"], a["last_rssi"]), (t, -40))

    def test_beacon_upgrades_in_place(self):
        t = time.time()
        for i in range(5):
            self.tods(t + i)
        self.ingest(t + 30, type="BEACON", src=B, dst="FF:FF:FF:FF:FF:FF", bssid=B,
                    ssid="Hidden", ch=6, rssi=-40)
        b = self.aps()[B]
        self.assertEqual((b["observed_via"], b["ssid"], b["first_seen"], b["beacons"]),
                         ("beacon", "Hidden", t + 4, 1))

    def test_beacon_drops_candidate(self):
        t = time.time()
        for i in range(3):
            self.tods(t + i)
        self.ingest(t + 3, type="BEACON", src=B, dst="FF:FF:FF:FF:FF:FF", bssid=B,
                    ssid="Net", ch=6)
        self.assertNotIn(B, self.pipe._ap_candidates)
        self.assertEqual(self.aps()[B]["observed_via"], "beacon")

    def test_mgmt_frames_never_infer(self):
        t = time.time()
        for kind in ("DEAUTH", "DISASSOC", "AUTH"):
            for i in range(20):
                self.ingest(t + i, type=kind, src=DEV, dst=C, bssid=C, fl=0x01)
        self.assertNotIn(C, self.aps())
        self.assertEqual(self.pipe._ap_candidates, {})

    def test_group_and_wds_ignored(self):
        t = time.time()
        for i in range(10):
            self.ingest(t + i, type="DATA", src=D, dst="01:00:5E:00:00:FB", bssid=D,
                        fl=0x02)
            self.ingest(t + i, type="DATA", src=DEV, dst=D, bssid=D, fl=0x03)
        self.assertNotIn(D, self.aps())

    def test_candidate_flood_is_bounded(self):
        from spectre.pipeline import AP_CANDIDATE_CAP
        self.assertEqual(AP_CANDIDATE_CAP, 4096)
        t = time.time()
        # Four frames each: one short of the minimum, so a flood that is counted
        # right infers nothing, and each BSSID's count survives its own hits.
        for i in range(5000):
            for k in range(4):
                self.tods(t + i * 0.001 + k * 0.0001, bssid=flood_bssid(i))
        self.assertEqual(len(self.pipe._ap_candidates), AP_CANDIDATE_CAP)
        # The oldest were dropped, the newest kept.
        self.assertFalse(flood_bssid(0) in self.pipe._ap_candidates, "oldest kept")
        self.assertEqual(len(self.pipe._ap_candidates[flood_bssid(4999)]), 4)
        self.assertEqual(self.aps(), {})

    def test_flood_keeps_a_candidate_that_is_still_heard(self):
        from spectre.pipeline import AP_CANDIDATE_CAP
        t = time.time()
        self.tods(t)                                   # B arrives first
        for i in range(AP_CANDIDATE_CAP - 1):          # the map is now full
            self.tods(t + 0.5 + i * 0.0001, bssid=flood_bssid(i))
        for k in range(3):                             # B is heard again
            self.tods(t + 1 + k)
        # The next new BSSID evicts the least recently heard, not B.
        self.tods(t + 4, bssid=flood_bssid(AP_CANDIDATE_CAP))
        self.assertFalse(flood_bssid(0) in self.pipe._ap_candidates, "B evicted, not the LRU")
        self.tods(t + 5)                               # B's fifth frame
        self.assertEqual(self.aps()[B]["observed_via"], "data")

    def test_inferred_ap_leaves_device_list(self):
        t = time.time()
        self.ingest(t, type="DATA", src=B, dst=DEV, bssid=B, fl=0x02)
        self.pipe._flush_inventory()
        self.assertIn(B, {d["mac"] for d in self.store.list_devices()})
        for i in range(5):
            self.tods(t + 1 + i)
        self.pipe._flush_inventory()
        self.assertNotIn(B, {d["mac"] for d in self.store.list_devices()})
        self.assertEqual(self.pipe.device_count(), 1)

    def test_known_aps_count_skips_inferred(self):
        self.store.add_known_network("X", B, None)
        self.pipe.refresh_known_networks()
        t = time.time()
        for i in range(5):
            self.tods(t + i)
        ov = self.pipe.overview()
        self.assertEqual((ov["access_points"], ov["known_aps"], ov["inferred_aps"]),
                         (1, 0, 1))
        self.ingest(t + 6, type="BEACON", src=B, dst="FF:FF:FF:FF:FF:FF", bssid=B,
                    ssid="X", ch=6)
        ov = self.pipe.overview()
        self.assertEqual((ov["known_aps"], ov["inferred_aps"]), (1, 0))

    def test_known_aps_count_is_live(self):
        """Trusting a quiet AP counts at once, as the store reads it (#207)."""
        t = time.time()
        self.ingest(t, type="BEACON", src=AP, dst="FF:FF:FF:FF:FF:FF", bssid=AP,
                    ssid="ExampleNet", ch=1)
        self.assertEqual(self.pipe.overview()["known_aps"], 0)
        self.store.add_known_network("ExampleNet", AP, None)
        self.pipe.refresh_known_networks()
        self.assertEqual(self.pipe.overview()["known_aps"], 1)

    def test_candidates_pruned(self):
        t = time.time()
        self.tods(t - 120)
        self.tods(t - 119, bssid=C)
        self.tods(t, bssid=D)
        self.pipe._prune_inventory()
        self.assertEqual(set(self.pipe._ap_candidates), {D})

    def test_prune_maps_match_db_for_inferred_known(self):
        old = time.time() - 10 * 86400
        for i in range(5):
            self.tods(old + i)
        self.ingest(old, type="BEACON", src=AP, dst="FF:FF:FF:FF:FF:FF", bssid=AP,
                    ssid="ExampleNet", ch=1)
        self.store.add_known_network("X", B, None)
        self.store.add_known_network("Y", AP, None)
        self.pipe.refresh_known_networks()
        self.pipe._flush_inventory()
        self.pipe._prune_inventory()
        self.assertEqual(set(self.pipe._aps), {AP})
        self.assertEqual({a["bssid"] for a in self.store.list_aps()}, {AP})

    def test_restart_keeps_beaconed_ap(self):
        t = time.time()
        for i in range(3):
            self.ingest(t + i, type="BEACON", src=B, dst="FF:FF:FF:FF:FF:FF", bssid=B,
                        ssid="ExampleNet", ch=6, rssi=-40)
        self.store.add_known_network("ExampleNet", B, None)
        self.pipe._flush_inventory()
        # A fresh pipeline over the same DB hears B only through data.
        self.pipe = Pipeline(self.store, self.cfg)
        for i in range(5):
            self.tods(t + 10 + i, ch=11, rssi=-75)
        b = self.aps()[B]
        # Nothing is downgraded or blanked: the stored row seeds the new map entry.
        self.assertEqual((b["observed_via"], b["ssid"], b["last_rssi"], b["beacons"],
                          b["channels"], b["first_seen"]),
                         ("beacon", "ExampleNet", -40, 3, "6", t))
        ov = self.pipe.overview()
        self.assertEqual((ov["known_aps"], ov["inferred_aps"]), (1, 0))

    def test_restart_keeps_inferred_ap_first_seen(self):
        t = time.time()
        for i in range(5):
            self.tods(t + i, ch=6)
        self.pipe._flush_inventory()
        self.pipe = Pipeline(self.store, self.cfg)
        for i in range(5):
            self.tods(t + 100 + i, ch=11)
        b = self.aps()[B]
        self.assertEqual((b["observed_via"], b["first_seen"], b["last_seen"], b["channels"]),
                         ("data", t + 4, t + 104, "6,11"))


class TestThreats(PipelineCase):

    @staticmethod
    def _body(line):
        return line[line.index("] {") + 2:]

    def test_flood_is_stored_and_forwarded_once_per_cooldown(self):
        for ev in self.now_events(sim_events("deauth_flood")):
            self.pipe.ingest(ev)
        self.assertEqual(self.store.list_threats(), [])   # buffered with the frames
        self.pipe.flush()
        threats = self.store.list_threats()
        self.assertEqual([(t["rule"], t["wazuh_sent"]) for t in threats],
                         [("deauth_flood", 1)])
        self.assertEqual(json.loads(self._body(self.sink.recv()))["rule"],
                         "deauth_flood")
        self.assertTrue(self.sink.empty())

    def test_allowlist_from_the_store_drives_evil_twin(self):
        self.store.add_known_network("ExampleNet", AP, None)
        self.pipe.refresh_known_networks()
        for ev in self.now_events(sim_events("evil_twin")):
            self.pipe.ingest(ev)
        self.pipe.flush()
        self.assertEqual([(t["rule"], t["bssid"]) for t in self.store.list_threats()],
                         [("evil_twin", ROGUE)])

    def test_failed_forward_is_recorded_not_lost(self):
        self.cfg.set("wazuh_enabled", False)
        for ev in self.now_events(sim_events("deauth_flood")):
            self.pipe.ingest(ev)
        self.pipe.flush()
        self.assertEqual([t["wazuh_sent"] for t in self.store.list_threats()], [0])

    def test_muted_devices_reach_the_engine(self):
        self.cfg.set("new_device_alerts", True)
        self.cfg.set("new_device_warmup_seconds", 0)
        self.cfg.set("muted_devices", [DEV.lower()])
        self.pipe.refresh_muted_devices()
        t = time.time()
        self.pipe.ingest(frame(t, type="PROBE_REQ", src=DEV))
        self.pipe.ingest(frame(t, type="PROBE_REQ", src="00:00:5E:00:53:11"))
        self.pipe.flush()
        self.assertEqual([r["src"] for r in self.store.list_threats()],
                         ["00:00:5E:00:53:11"])


class TestViewsAndStream(PipelineCase):

    def test_overview_and_summary_reflect_ingest(self):
        t = time.time()
        self.pipe.ingest(frame(t, type="BEACON", ch=6, src=AP, bssid=AP))
        self.pipe.ingest(frame(t, band="5GHz", sensor="s5", type="PROBE_REQ",
                               ch=36, src=DEV))
        ov = self.pipe.overview()
        # The beaconing AP is not also counted as a client device (#205).
        self.assertEqual((ov["total_frames"], ov["devices"], ov["access_points"]),
                         (2, 1, 1))
        self.assertEqual(ov["channels"], {"6": 1, "36": 1})
        self.assertEqual(ov["band_breakdown"], {"2.4GHz": 1, "5GHz": 1})
        self.assertEqual({s["sensor"] for s in ov["sensors"]}, {"sensor-test", "s5"})
        self.assertTrue(all(s["online"] for s in ov["sensors"]))
        self.assertEqual(self.pipe.build_summary()["top_frame_types"],
                         {"BEACON": 1, "PROBE_REQ": 1})

    def test_subscribers_receive_frames_and_threats_in_a_batch(self):
        async def run():
            q = self.pipe.subscribe()
            task = asyncio.create_task(self.pipe._loop_broadcast())
            for ev in self.now_events(sim_events("deauth_flood")):
                self.pipe.ingest(ev)
            self.pipe.flush()
            msg = await asyncio.wait_for(q.get(), 2)
            task.cancel()
            self.pipe.unsubscribe(q)
            return msg

        msg = asyncio.run(run())
        self.assertEqual(msg["type"], "batch")
        self.assertEqual(len(msg["frames"]), 40)
        self.assertEqual([t["rule"] for t in msg["threats"]], ["deauth_flood"])

    def test_a_streamed_threat_carries_its_stored_id(self):
        for ev in self.now_events(sim_events("deauth_flood")):
            self.pipe.ingest(ev)
        self.assertEqual(self.pipe._threat_batch, [])     # not streamed before it is stored
        self.pipe.flush()
        [stored] = self.store.list_threats()
        [pushed] = self.pipe._threat_batch
        self.assertEqual((pushed["id"], pushed["rule"], pushed["wazuh_sent"]),
                         (stored["id"], "deauth_flood", True))

    def test_threats_flushed_by_the_loop_carry_ids_in_order(self):
        self.cfg.set("threat_cooldown_seconds", 0)

        async def run():
            self.pipe.flush_seconds = 0.05
            task = asyncio.create_task(self.pipe._loop_flush_frames())
            for ev in self.now_events(sim_events("deauth_flood") * 2):
                self.pipe.ingest(ev)
            for _ in range(100):
                if self.pipe._threat_batch:
                    break
                await asyncio.sleep(0.02)
            task.cancel()

        asyncio.run(run())
        stored = sorted(t["id"] for t in self.store.list_threats())
        self.assertGreater(len(stored), 1)
        self.assertEqual([t["id"] for t in self.pipe._threat_batch], stored)

    def test_a_failed_write_still_streams_the_threat_without_an_id(self):
        def broken(*_):
            raise RuntimeError("disk full")
        self.store.write_batch = broken
        for ev in self.now_events(sim_events("deauth_flood")):
            self.pipe.ingest(ev)
        with self.assertLogs("spectre.pipeline", "ERROR"):
            self.pipe.flush()
        [pushed] = self.pipe._threat_batch
        self.assertEqual(pushed["rule"], "deauth_flood")
        self.assertNotIn("id", pushed)

    def test_a_full_subscriber_queue_drops_its_oldest_batch(self):
        q = self.pipe.subscribe()
        for i in range(SUBSCRIBER_QUEUE_CAP):
            self.pipe._publish({"n": i})
        self.assertTrue(q.full())
        self.pipe._publish({"n": "newest"})
        held = [q.get_nowait()["n"] for _ in range(q.qsize())]
        self.assertEqual(len(held), SUBSCRIBER_QUEUE_CAP)        # memory stays bounded
        self.assertEqual(held[0], 1)                              # batch 0 was discarded
        self.assertEqual(held[-1], "newest")                      # the client stays current
        self.assertEqual(self.pipe.overview()["ws_dropped"], 1)

    def test_a_slow_subscriber_does_not_cost_a_fast_one_anything(self):
        slow, fast = self.pipe.subscribe(), self.pipe.subscribe()
        for i in range(SUBSCRIBER_QUEUE_CAP + 5):
            self.pipe._publish({"n": i})
            fast.get_nowait()
        self.assertTrue(fast.empty())
        self.assertEqual(slow.get_nowait()["n"], 5)
        self.assertEqual(self.pipe.overview()["ws_dropped"], 5)

    def test_no_subscribers_means_batches_are_dropped(self):
        async def run():
            task = asyncio.create_task(self.pipe._loop_broadcast())
            self.pipe.ingest(frame(time.time(), type="BEACON", src=AP, bssid=AP))
            await asyncio.sleep(0.4)
            task.cancel()

        asyncio.run(run())
        self.assertEqual(self.pipe._feed_batch, [])


if __name__ == "__main__":
    unittest.main()
