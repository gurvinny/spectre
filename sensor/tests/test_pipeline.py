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
                          d["last_rssi"], d["bands"]),
                         (DEV, 3, -70, -40, -55, "2.4GHz"))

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
        self.assertEqual(self.roles(), {AP: "ap"})
        self.assertEqual(self.store.list_devices(), [])
        self.assertEqual(self.pipe.overview()["devices"], 0)
        self.assertEqual(self.pipe.build_summary()["devices"], 0)
        self.assertEqual(self.pipe.overview()["access_points"], 1)

    def test_frame_before_first_beacon_reclassifies_without_work(self):
        t = time.time()
        self.ingest(t, type="DATA", src=AP, dst=DEV, bssid=AP, fl=0x02)
        self.assertEqual(self.roles(), {AP: "client"})
        self.assertEqual(self.pipe.overview()["devices"], 1)
        self.beacon(t + 1)
        self.assertEqual(self.roles(), {AP: "ap"})
        self.assertEqual([d["mac"] for d in self.store.list_devices()], [])
        self.assertEqual(self.pipe.overview()["devices"], 0)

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
        self.assertEqual(self.pipe.device_count(), 0)

    def test_known_network_mac_is_ap(self):
        self.store.add_known_network("Mine", DEV.lower(), None)
        self.pipe.refresh_known_networks()
        self.ingest(time.time(), type="DATA", src=DEV, dst=OTHER, bssid=DEV, fl=0x02)
        self.assertEqual(self.pipe.overview()["devices"], 0)
        self.assertEqual(self.roles(), {DEV: "ap"})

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
