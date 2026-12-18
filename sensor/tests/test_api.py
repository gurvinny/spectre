"""REST + WebSocket surface, driven through the real app. Author: gurvinny"""
import time
import unittest

from _support import TempDir, UdpSink, frame

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

import unittest.mock as mock

from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from spectre import __version__
from spectre.api import (DEFAULT_WEB_ORIGINS, MIN_PASSWORD, SESSION_COOKIE,
                         FailureLimiter, create_app, secure_cookie_mode, web_origins)
from spectre.config import Config
from spectre.models import Threat
from spectre.pipeline import Pipeline
from spectre.store import Store

PASSWORD = "correct-horse-battery"
CONSOLE = "http://console.test:4100"
OTHER = "http://other.test:9999"
ROGUE = "00:00:5E:00:53:66"
AP = "00:00:5E:00:53:01"

DATA_ROUTES = ["/api/overview", "/api/frames", "/api/devices", "/api/access-points",
               "/api/search?q=x", "/api/threats", "/api/threats/1", "/api/channels", "/api/summaries",
               "/api/settings", "/api/known-networks", "/api/muted-devices", "/api/version"]


class ApiCase(unittest.TestCase):

    def setUp(self):
        self.tmp = TempDir()
        self.sink = UdpSink()
        self.store = Store(self.tmp.file("spectre.db"))
        self.cfg = Config(self.store)
        self.cfg.set("wazuh_host", "127.0.0.1")
        self.cfg.set("wazuh_port", self.sink.port)
        self.pipe = Pipeline(self.store, self.cfg)
        self.app = create_app(self.store, self.cfg, self.pipe, origins=[CONSOLE])
        self.client = TestClient(self.app)

    def tearDown(self):
        self.client.close()
        self.store.close()
        self.sink.close()
        self.tmp.cleanup()

    def setup_admin(self, **extra):
        r = self.client.post("/api/setup", json={"password": PASSWORD, **extra})
        self.assertEqual(r.status_code, 200, r.text)
        return r


class TestSetupAndLogin(ApiCase):

    def test_public_routes_say_nothing_about_wazuh(self):
        self.cfg.set("wazuh_host", "siem.example.test")
        self.cfg.set("wazuh_port", 1514)
        self.pipe.wazuh.last_error = "Connection refused"
        for path in ("/health", "/api/status"):
            body = self.client.get(path).text.lower()
            for leak in ("wazuh", "siem.example.test", "1514", "refused"):
                self.assertNotIn(leak, body, f"{path} leaks {leak}")
        for path in ("/api/overview", "/api/settings"):
            self.assertEqual(self.client.get(path).status_code, 401, path)

    def test_health_and_status_are_public(self):
        self.assertEqual(self.client.get("/health").json()["status"], "ok")
        self.assertEqual(self.client.get("/api/status").json()["setup_complete"], False)

    def test_public_routes_do_not_disclose_the_version(self):
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        self.assertEqual(self.client.get("/api/status").json(), {"setup_complete": False})
        self.setup_admin()
        self.assertEqual(self.client.get("/api/status").json(), {"setup_complete": True})
        self.assertEqual(self.client.get("/api/version").json(), {"version": __version__})

    def test_every_data_route_needs_a_session(self):
        self.setup_admin()
        self.client.cookies.clear()
        for path in DATA_ROUTES:
            self.assertEqual(self.client.get(path).status_code, 401, path)
        self.assertEqual(self.client.put("/api/settings", json={}).status_code, 401)
        self.assertEqual(self.client.post("/api/known-networks",
                                          json={"ssid": "x"}).status_code, 401)
        self.assertEqual(self.client.post("/api/password", json={}).status_code, 401)

    def test_forged_cookie_is_rejected(self):
        self.setup_admin()
        self.client.cookies.set(SESSION_COOKIE, "forged")
        self.assertEqual(self.client.get("/api/overview").status_code, 401)

    def test_setup_rejects_short_password_and_runs_once(self):
        r = self.client.post("/api/setup", json={"password": "12345"})
        self.assertEqual(r.status_code, 400)
        self.assertFalse(self.store.has_users())
        self.setup_admin()
        again = self.client.post("/api/setup", json={"password": "another-one"})
        self.assertEqual(again.status_code, 409)
        self.assertEqual(self.client.post("/api/login",
                                          json={"password": PASSWORD}).status_code, 200)

    def test_setup_issues_an_httponly_session_and_seeds_wazuh(self):
        r = self.setup_admin(wazuh_host="siem.test", wazuh_port=1514, ignored="x")
        cookie = r.headers["set-cookie"]
        self.assertIn(SESSION_COOKIE + "=", cookie)
        self.assertIn("HttpOnly", cookie)
        self.assertIn("samesite=lax", cookie.lower())
        self.assertEqual((self.cfg("wazuh_host"), self.cfg("wazuh_port")),
                         ("siem.test", 1514))
        self.assertIsNone(self.store.get_config("ignored"))
        self.assertEqual(self.client.get("/api/status").json()["setup_complete"], True)
        self.assertEqual(self.client.get("/api/overview").status_code, 200)

    def test_login_logout(self):
        self.setup_admin()
        self.client.cookies.clear()
        self.assertEqual(self.client.post("/api/login",
                                          json={"password": "wrong"}).status_code, 401)
        self.assertEqual(self.client.post("/api/login", json={}).status_code, 401)
        self.assertEqual(self.client.post("/api/login",
                                          json={"password": PASSWORD}).status_code, 200)
        token = self.client.cookies.get(SESSION_COOKIE)
        self.assertIsNotNone(self.store.get_session(token))
        self.client.post("/api/logout")
        self.assertIsNone(self.store.get_session(token))
        self.client.cookies.set(SESSION_COOKIE, token)
        self.assertEqual(self.client.get("/api/overview").status_code, 401)

    def test_login_before_setup_fails(self):
        self.assertEqual(self.client.post("/api/login",
                                          json={"password": PASSWORD}).status_code, 401)

    def test_password_change_needs_the_current_one(self):
        self.setup_admin()
        bad = self.client.post("/api/password", json={"current": "nope", "new": "abcdefgh"})
        self.assertEqual(bad.status_code, 401)
        short = self.client.post("/api/password", json={"current": PASSWORD, "new": "abc"})
        self.assertEqual(short.status_code, 400)
        ok = self.client.post("/api/password", json={"current": PASSWORD,
                                                     "new": "new-password-1"})
        self.assertEqual(ok.status_code, 200)
        self.client.cookies.clear()
        self.assertEqual(self.client.post("/api/login",
                                          json={"password": PASSWORD}).status_code, 401)
        self.assertEqual(self.client.post("/api/login", json={
            "password": "new-password-1"}).status_code, 200)


class TestData(ApiCase):

    def setUp(self):
        super().setUp()
        self.setup_admin()

    def test_frames_limit_is_capped(self):
        t = time.time()
        self.store.insert_frames([frame(t, type="BEACON", ch=1) for _ in range(1005)])
        self.assertEqual(len(self.client.get("/api/frames?limit=5000").json()["frames"]),
                         1000)
        self.assertEqual(len(self.client.get("/api/frames?limit=3").json()["frames"]), 3)
        only = self.client.get("/api/frames?type=deauth").json()["frames"]
        self.assertEqual(only, [])

    def _inv(self):
        now = time.time()
        dev = lambda m, rssi, bands, ago: {  # noqa: E731
            "mac": m, "first_seen": now - ago, "last_seen": now - ago, "bands": bands,
            "last_rssi": rssi, "min_rssi": rssi, "max_rssi": rssi, "frames": 1,
            "is_random": 0, "last_ssid": None}
        self.store.upsert_devices([dev("AA:00:00:00:00:01", -40, "2.4GHz", 0),
                                   dev("AA:00:00:00:00:02", -80, "5GHz", 1),
                                   dev("AA:00:00:00:00:03", -60, "2.4GHz,5GHz", 2)])
        self.store.upsert_aps([{"bssid": AP, "ssid": "ExampleNet", "band": "2.4GHz",
                                "channels": "6", "first_seen": now - 9000,
                                "last_seen": now - 9000, "last_rssi": -50, "beacons": 3,
                                "is_known": 0}])

    def test_devices_filters_and_sort(self):
        self._inv()
        get = lambda qs: [d["mac"][-2:] for d in  # noqa: E731
                          self.client.get(f"/api/devices?{qs}").json()["devices"]]
        self.assertEqual(get(""), ["01", "02", "03"])
        self.assertEqual(get("sort=rssi_asc"), ["02", "03", "01"])
        self.assertEqual(get("band=5&sort=rssi_desc"), ["03", "02"])
        self.assertEqual(get("q=aa:00:00:00:00:03,AA-00-00-00-00-01"), ["01", "03"])
        self.client.post("/api/muted-devices", json={"mac": "aa:00:00:00:00:02"})
        self.assertEqual(get("muted=1"), ["02"])
        self.assertEqual(get("muted=0"), ["01", "02", "03"])

    def test_aps_trusted_live(self):
        self._inv()
        get = lambda qs: [a["bssid"] for a in  # noqa: E731
                          self.client.get(f"/api/access-points?scope=all&{qs}")
                          .json()["access_points"]]
        self.assertEqual(get("trusted=1"), [])
        self.client.post("/api/known-networks", json={"ssid": "ExampleNet", "bssid": AP})
        self.assertEqual(get("trusted=1"), [AP])
        self.assertEqual(get("sort=beacons&band=2.4"), [AP])
        row = self.client.get("/api/access-points?scope=all").json()["access_points"][0]
        self.assertEqual(row["is_known"], 1)

    def test_aps_inferred_filter(self):
        self._inv()
        now = time.time()
        b2 = "00:00:5E:00:53:0F"
        self.store.upsert_aps([{"bssid": b2, "ssid": "", "band": "2.4GHz",
                                "channels": "6", "first_seen": now, "last_seen": now,
                                "last_rssi": -60, "beacons": 0, "is_known": 0,
                                "observed_via": "data"}])
        get = lambda qs: {a["bssid"]: a["observed_via"] for a in  # noqa: E731
                          self.client.get(f"/api/access-points?scope=all&{qs}")
                          .json()["access_points"]}
        self.assertEqual(get(""), {AP: "beacon", b2: "data"})
        self.assertEqual(get("inferred=show"), {AP: "beacon", b2: "data"})
        self.assertEqual(get("inferred=hide"), {AP: "beacon"})
        self.assertEqual(self.client.get("/api/access-points?inferred=bogus").status_code,
                         422)
        # Trusting an inferred AP by hand is accepted but not shown as trusted.
        r = self.client.post("/api/known-networks", json={"ssid": "X", "bssid": b2})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(get("trusted=1"), {})

    def _roles_inv(self, ap_client_frames=0):
        """Device rows for a client and for the AP's own MAC (#205)."""
        self._inv()
        now = time.time()
        self.store.upsert_devices([{
            "mac": AP, "first_seen": now, "last_seen": now, "bands": "2.4GHz",
            "last_rssi": -50, "min_rssi": -50, "max_rssi": -50, "frames": 9,
            "is_random": 0, "last_ssid": None, "client_frames": ap_client_frames}])

    def test_devices_default_hides_aps(self):
        self._roles_inv()
        get = lambda qs: {d["mac"]: d["role"] for d in  # noqa: E731
                          self.client.get(f"/api/devices?scope=all&{qs}").json()["devices"]}
        default = get("")
        self.assertNotIn(AP, default)
        self.assertEqual(set(default.values()), {"client"})
        self.assertEqual(get("role=clients"), default)
        self.assertEqual(get("role=ap"), {AP: "ap"})
        self.assertEqual(get("role=client"), default)
        self.assertEqual(get("role=both"), {})
        allr = get("role=all")
        self.assertEqual((len(allr), allr[AP]), (4, "ap"))

    def test_association_expires_by_setting(self):
        now = time.time()
        self._inv()
        self.store.upsert_devices([{
            "mac": "AA:00:00:00:00:01", "first_seen": now, "last_seen": now,
            "bands": "2.4GHz", "last_rssi": -40, "min_rssi": -40, "max_rssi": -40,
            "frames": 2, "is_random": 0, "assoc_bssid": AP, "assoc_seen": now - 11,
            "last_probed_ssid": "Cafe", "probed_ssids": '["Cafe", "Home"]'}])
        row = lambda: [d for d in self.client.get("/api/devices").json()["devices"]  # noqa: E731
                       if d["mac"] == "AA:00:00:00:00:01"][0]
        r = row()
        self.assertEqual((r["assoc_bssid"], r["assoc_ssid"], r["probed_ssids"]),
                         (AP, "ExampleNet", ["Cafe", "Home"]))
        self.assertNotIn("last_ssid", r)
        self.client.put("/api/settings", json={"assoc_expiry_seconds": 10})
        r = row()
        self.assertEqual((r["assoc_bssid"], r["assoc_seen"], r["assoc_ssid"]),
                         (None, None, None))
        self.assertEqual(r["probed_ssids"], ["Cafe", "Home"])
        # An unreadable setting falls back to the default instead of failing.
        self.client.put("/api/settings", json={"assoc_expiry_seconds": "soon"})
        self.assertEqual(row()["assoc_bssid"], AP)
        cov = self.client.get("/api/devices?q=AA:00:00:00:00:01 AA:00:00:00:00:09")
        self.assertEqual(cov.status_code, 200)

    def test_devices_bad_role_422(self):
        self.assertEqual(self.client.get("/api/devices?role=router").status_code, 422)

    def test_role_threshold_follows_setting(self):
        self._roles_inv(ap_client_frames=3)
        rows = lambda: {d["mac"]: d["role"] for d in  # noqa: E731
                        self.client.get("/api/devices?role=all").json()["devices"]}
        self.assertEqual(rows()[AP], "ap")
        self.client.put("/api/settings", json={"client_evidence_min_frames": 3})
        self.assertEqual(rows()[AP], "both")
        cov = self.client.get(f"/api/devices?q={AP} AA:00:00:00:00:01").json()["coverage"]
        self.assertEqual(cov["missing"], [])

    def test_bad_threshold_setting_never_lists_aps_or_fails(self):
        self._roles_inv()
        rows = lambda: {d["mac"]: d["role"] for d in  # noqa: E731
                        self.client.get("/api/devices?role=all").json()["devices"]}
        self.client.put("/api/settings", json={"client_evidence_min_frames": 0})
        self.assertEqual(rows()[AP], "ap")
        self.client.put("/api/settings", json={"client_evidence_min_frames": None})
        r = self.client.get("/api/devices")
        self.assertEqual(r.status_code, 200)
        self.assertNotIn(AP, [d["mac"] for d in r.json()["devices"]])
        self.assertEqual(self.client.get("/api/overview").status_code, 200)

    def test_bad_params_422(self):
        for path in ("/api/devices?sort=beacons", "/api/devices?sort=bogus",
                     "/api/devices?band=6", "/api/access-points?sort=bogus",
                     "/api/access-points?band=6", "/api/devices?scope=all&band=2"):
            self.assertEqual(self.client.get(path).status_code, 422, path)

    def test_coverage_shape(self):
        self._inv()
        body = self.client.get("/api/devices?scope=all&q=AA:00:00:00:00:01 "
                               f"{AP} AA:00:00:00:00:99").json()
        self.assertEqual(body["coverage"], {
            "asked": 3, "missing": ["00005e005301", "aa0000000099"],
            "other_tab": ["00005e005301"], "truncated": False})
        one = self.client.get("/api/devices?q=AA:00:00:00:00:01").json()
        self.assertIsNone(one["coverage"])
        aps = self.client.get(f"/api/access-points?scope=all&trusted=1&q={AP} "
                              "AA:00:00:00:00:02").json()
        self.assertEqual(aps["coverage"]["missing"], ["00005e005301", "aa0000000002"])

    def test_capped(self):
        self._inv()
        self.assertTrue(self.client.get("/api/devices?limit=3").json()["capped"])
        self.assertFalse(self.client.get("/api/devices?limit=4").json()["capped"])
        self.assertTrue(self.client.get("/api/devices?limit=1").json()["capped"])

    def test_search_echoes_macs(self):
        body = self.client.get("/api/search?q=AA:BB:CC:DD:EE:FF,11-22-33-44-55-66").json()
        self.assertEqual(body["macs"], ["aabbccddeeff", "112233445566"])
        self.assertEqual(body["results"], [])

    def test_inventory_scopes(self):
        now = time.time()
        rows = [{"mac": m, "first_seen": ts, "last_seen": ts, "bands": "2.4GHz",
                 "last_rssi": -50, "min_rssi": -50, "max_rssi": -50, "frames": 1,
                 "is_random": 0, "last_ssid": None}
                for m, ts in (("AA:00:00:00:00:01", now), ("AA:00:00:00:00:02", now - 3600))]
        self.store.upsert_devices(rows)
        get = lambda s: [d["mac"][-2:] for d in  # noqa: E731
                         self.client.get(f"/api/devices?scope={s}").json()["devices"]]
        self.assertEqual((get("active"), get("archived"), get("all")),
                         (["01"], ["02"], ["01", "02"]))

    def test_settings_roundtrip_reaches_the_engine_live(self):
        r = self.client.put("/api/settings", json={"deauth_threshold": 3})
        self.assertEqual(r.json()["settings"]["deauth_threshold"], 3)
        self.assertEqual(self.client.get("/api/settings").json()["settings"]
                         ["deauth_threshold"], 3)
        t = time.time()
        for i in range(3):
            self.pipe.ingest(frame(t + i * 0.01, type="DEAUTH", src=AP, bssid=AP))
        self.pipe.flush()
        self.assertEqual([x["rule"] for x in self.client.get("/api/threats").json()
                          ["threats"]], ["deauth_flood"])

    def test_inferred_settings_apply_on_save(self):
        # The pipeline caches these between prune ticks; a save must not wait 5 min.
        self.client.put("/api/settings", json={"inferred_ap_min_frames": 3,
                                               "inferred_ap_window_seconds": 200})
        t = time.time()
        for i in range(3):
            self.pipe.ingest(frame(t + i * 70, type="DATA", src=AP, dst=ROGUE,
                                   bssid=ROGUE, fl=0x01))
        self.pipe._flush_inventory()
        aps = self.client.get("/api/access-points?scope=all").json()["access_points"]
        self.assertEqual([(a["bssid"], a["observed_via"]) for a in aps], [(ROGUE, "data")])

    def test_known_network_add_arms_evil_twin_and_delete_disarms(self):
        self.assertEqual(self.client.post("/api/known-networks", json={}).status_code, 400)
        r = self.client.post("/api/known-networks",
                             json={"ssid": "ExampleNet", "bssid": AP.lower()})
        rid = r.json()["id"]
        self.pipe.ingest(frame(time.time(), type="BEACON", src=ROGUE, bssid=ROGUE,
                               ssid="ExampleNet"))
        self.pipe.flush()
        self.assertEqual([x["bssid"] for x in self.client.get("/api/threats").json()
                          ["threats"]], [ROGUE])
        self.client.delete(f"/api/known-networks/{rid}")
        self.assertEqual(self.pipe.engine.rules[1]._allow, {})

    def test_untrust_by_bssid(self):
        self.client.post("/api/known-networks", json={"ssid": "A", "bssid": AP})
        r = self.client.delete(f"/api/known-networks/by-bssid/{AP.lower()}")
        self.assertEqual(r.json()["removed"], 1)
        self.assertEqual(self.client.get("/api/known-networks").json()
                         ["known_networks"], [])

    def test_muted_devices_are_uppercased_deduped_and_removable(self):
        self.assertEqual(self.client.post("/api/muted-devices", json={}).status_code, 400)
        self.client.post("/api/muted-devices", json={"mac": "aa:bb:cc:dd:ee:ff"})
        r = self.client.post("/api/muted-devices", json={"mac": "AA:BB:CC:DD:EE:FF"})
        self.assertEqual(r.json()["muted_devices"], ["AA:BB:CC:DD:EE:FF"])
        self.assertEqual(self.pipe.engine.rules[3]._muted, {"AA:BB:CC:DD:EE:FF"})
        r = self.client.delete("/api/muted-devices/aa:bb:cc:dd:ee:ff")
        self.assertEqual(r.json()["muted_devices"], [])
        self.assertEqual(self.pipe.engine.rules[3]._muted, set())

    def test_search_and_channels(self):
        self.pipe.ingest(frame(time.time(), type="BEACON", ch=6, src=AP, bssid=AP,
                               ssid="ExampleNet"))
        self.pipe._flush_inventory()
        res = self.client.get("/api/search?q=examplenet").json()["results"]
        # An AP's own beacons also land it in the device inventory today, so
        # both kinds come back; the AP row is the one this asserts.
        self.assertIn(("ap", AP), [(x["kind"], x["ref"]) for x in res])
        self.assertEqual({x["ref"] for x in res}, {AP})
        self.assertEqual(self.client.get("/api/channels").json()["channels"], {"6": 1})


    def test_one_threat_by_id(self):
        tid = self.store.insert_threat(Threat(ts=time.time(), rule="evil_twin",
                                              severity="critical", title="Evil twin",
                                              bssid=AP, detail={"k": 1}))
        r = self.client.get(f"/api/threats/{tid}")
        self.assertEqual(r.status_code, 200)
        t = r.json()["threat"]
        self.assertEqual((t["id"], t["rule"], t["bssid"], t["detail"]),
                         (tid, "evil_twin", AP, {"k": 1}))
        self.assertEqual(self.client.get(f"/api/threats/{tid + 1}").status_code, 404)
        self.assertEqual(self.client.get("/api/threats/x").status_code, 422)
        listed = self.client.get("/api/threats").json()["threats"]
        self.assertEqual([x["id"] for x in listed], [tid])


class TestWebSocket(ApiCase):

    def test_no_session_is_refused_with_policy_violation(self):
        self.setup_admin()
        self.client.cookies.clear()
        with self.assertRaises(WebSocketDisconnect) as cm:
            with self.client.websocket_connect("/ws") as ws:
                ws.receive_json()
        self.assertEqual(cm.exception.code, 1008)

    def test_session_gets_a_snapshot_first(self):
        self.setup_admin()
        with self.client.websocket_connect("/ws") as ws:
            msg = ws.receive_json()
        self.assertEqual(msg["type"], "snapshot")
        self.assertIn("total_frames", msg["overview"])
        self.assertEqual(self.pipe.subscribers, set())  # unsubscribed on close


class TestOrigins(ApiCase):

    def test_console_origin_is_allowed_with_credentials(self):
        self.setup_admin()
        r = self.client.get("/api/overview", headers={"Origin": CONSOLE})
        self.assertEqual(r.headers.get("access-control-allow-origin"), CONSOLE)
        self.assertEqual(r.headers.get("access-control-allow-credentials"), "true")

    def test_other_origins_get_no_cors_grant(self):
        self.setup_admin()
        r = self.client.get("/api/overview", headers={"Origin": OTHER})
        self.assertIsNone(r.headers.get("access-control-allow-origin"))
        pre = self.client.options("/api/overview", headers={
            "Origin": OTHER, "Access-Control-Request-Method": "GET"})
        self.assertIsNone(pre.headers.get("access-control-allow-origin"))

    def test_websocket_from_another_origin_is_refused_even_with_a_session(self):
        self.setup_admin()
        with self.assertRaises(WebSocketDisconnect) as cm:
            with self.client.websocket_connect("/ws", headers={"Origin": OTHER}) as ws:
                ws.receive_json()
        self.assertEqual(cm.exception.code, 1008)
        with self.client.websocket_connect("/ws", headers={"Origin": CONSOLE}) as ws:
            self.assertEqual(ws.receive_json()["type"], "snapshot")

    def test_origins_come_from_the_environment_and_never_a_wildcard(self):
        with mock.patch.dict("os.environ", {"SPECTRE_WEB_ORIGINS":
                                            " http://a.test:1/ ,*, http://b.test:2"}):
            self.assertEqual(web_origins(), ["http://a.test:1", "http://b.test:2"])
        with mock.patch.dict("os.environ", {"SPECTRE_WEB_ORIGINS": ""}):
            self.assertEqual(web_origins(), DEFAULT_WEB_ORIGINS.split(","))


class TestSecureCookie(ApiCase):
    """#198: the session cookie is Secure whenever the console is reached over HTTPS."""

    def client_for(self, mode, base="http://testserver", trusted=None):
        app = create_app(self.store, self.cfg, self.pipe, origins=[CONSOLE],
                         secure_cookie=mode)
        if trusted is not None:
            # What uvicorn wraps the app in: X-Forwarded-Proto is applied only
            # when the peer is listed in FORWARDED_ALLOW_IPS.
            app = ProxyHeadersMiddleware(app, trusted_hosts=trusted)
        client = TestClient(app, base_url=base)
        self.addCleanup(client.close)
        return client

    def session_cookie(self, response):
        cookies = [c for c in response.headers.get_list("set-cookie")
                   if c.startswith(SESSION_COOKIE + "=")]
        self.assertEqual(len(cookies), 1, response.headers.get_list("set-cookie"))
        return cookies[0]

    def assertSecure(self, response, secure):
        attrs = [a.strip().lower() for a in self.session_cookie(response).split(";")]
        self.assertEqual("secure" in attrs, secure, attrs)

    def test_plain_http_in_auto_mode_is_not_secure_so_dev_keeps_working(self):
        client = self.client_for("auto")
        self.assertSecure(client.post("/api/setup", json={"password": PASSWORD}), False)
        self.assertEqual(client.get("/api/overview").status_code, 200)
        self.assertSecure(client.post("/api/login", json={"password": PASSWORD}), False)

    def test_https_in_auto_mode_is_secure_on_setup_and_login(self):
        client = self.client_for("auto", base="https://testserver")
        setup = client.post("/api/setup", json={"password": PASSWORD})
        self.assertSecure(setup, True)
        self.assertIn("httponly", setup.headers["set-cookie"].lower())
        self.assertIn("samesite=lax", setup.headers["set-cookie"].lower())
        self.assertSecure(client.post("/api/login", json={"password": PASSWORD}), True)

    def test_forwarded_https_from_a_trusted_proxy_is_secure(self):
        client = self.client_for("auto", trusted="*")
        r = client.post("/api/setup", json={"password": PASSWORD},
                        headers={"X-Forwarded-Proto": "https"})
        self.assertSecure(r, True)
        plain = client.post("/api/login", json={"password": PASSWORD})
        self.assertSecure(plain, False)

    def test_forwarded_https_from_an_untrusted_peer_is_ignored(self):
        client = self.client_for("auto", trusted="192.0.2.1")
        r = client.post("/api/setup", json={"password": PASSWORD},
                        headers={"X-Forwarded-Proto": "https"})
        self.assertSecure(r, False)

    def test_true_forces_secure_even_over_plain_http(self):
        client = self.client_for("true")
        self.assertSecure(client.post("/api/setup", json={"password": PASSWORD}), True)

    def test_false_never_sets_secure_even_over_https(self):
        client = self.client_for("false", base="https://testserver")
        self.assertSecure(client.post("/api/setup", json={"password": PASSWORD}), False)

    def test_logout_clears_the_cookie_with_the_same_attributes(self):
        client = self.client_for("auto", base="https://testserver")
        client.post("/api/setup", json={"password": PASSWORD})
        out = client.post("/api/logout")
        self.assertEqual(out.status_code, 200)
        cookie = self.session_cookie(out).lower()
        self.assertIn("max-age=0", cookie)
        self.assertIn("httponly", cookie)
        self.assertIn("samesite=lax", cookie)
        self.assertSecure(out, True)
        self.assertSecure(self.client_for("auto").post("/api/logout"), False)

    def test_mode_comes_from_the_environment(self):
        with mock.patch.dict("os.environ", {}, clear=False) as env:
            env.pop("SPECTRE_SECURE_COOKIE", None)
            self.assertEqual(secure_cookie_mode(), "auto")
        for raw, mode in (("", "auto"), (" TRUE ", "true"), ("false", "false"),
                          ("Auto", "auto")):
            with mock.patch.dict("os.environ", {"SPECTRE_SECURE_COOKIE": raw}):
                self.assertEqual(secure_cookie_mode(), mode)

    def test_an_unknown_mode_refuses_to_start(self):
        for raw in ("yes", "1", "https"):
            with mock.patch.dict("os.environ", {"SPECTRE_SECURE_COOKIE": raw}):
                with self.assertRaises(ValueError):
                    secure_cookie_mode()
                with self.assertRaises(ValueError):
                    create_app(self.store, self.cfg, self.pipe, origins=[])
        with self.assertRaises(ValueError):
            create_app(self.store, self.cfg, self.pipe, origins=[], secure_cookie="on")

    def test_the_environment_mode_reaches_the_app(self):
        with mock.patch.dict("os.environ", {"SPECTRE_SECURE_COOKIE": "true"}):
            app = create_app(self.store, self.cfg, self.pipe, origins=[])
        client = TestClient(app)
        self.addCleanup(client.close)
        self.assertSecure(client.post("/api/setup", json={"password": PASSWORD}), True)


class TestPasswordPolicy(ApiCase):

    def test_setup_requires_the_minimum_length(self):
        # The policy is stated here, not read from the module, so lowering the
        # constant is a failing test rather than a test that follows along.
        self.assertEqual(MIN_PASSWORD, 12)
        short = self.client.post("/api/setup", json={"password": "x" * 11})
        self.assertEqual(short.status_code, 400)
        ok = self.client.post("/api/setup", json={"password": "x" * 12})
        self.assertEqual(ok.status_code, 200)

    def test_new_password_requires_the_minimum_length(self):
        self.setup_admin()
        r = self.client.post("/api/password", json={"current": PASSWORD,
                                                    "new": "y" * (MIN_PASSWORD - 1)})
        self.assertEqual(r.status_code, 400)


class TestLoginThrottle(ApiCase):

    def setUp(self):
        super().setUp()
        self.setup_admin()
        self.client.cookies.clear()

    def login(self, password):
        return self.client.post("/api/login", json={"password": password})

    def test_sixth_failure_in_the_window_is_refused_even_with_the_right_password(self):
        codes = [self.login("wrong-%d" % i).status_code for i in range(5)]
        self.assertEqual(codes, [401] * 5)
        blocked = self.login(PASSWORD)
        self.assertEqual(blocked.status_code, 429)
        self.assertGreater(int(blocked.headers["retry-after"]), 0)
        self.assertIsNone(self.client.cookies.get(SESSION_COOKIE))

    def test_success_resets_the_count(self):
        for i in range(4):
            self.login("wrong-%d" % i)
        self.assertEqual(self.login(PASSWORD).status_code, 200)
        self.client.cookies.clear()
        codes = [self.login("again-%d" % i).status_code for i in range(5)]
        self.assertEqual(codes, [401] * 5)

    def test_password_change_failures_count_too(self):
        self.login(PASSWORD)
        for i in range(5):
            self.client.post("/api/password", json={"current": "bad-%d" % i,
                                                    "new": "z" * MIN_PASSWORD})
        r = self.client.post("/api/password", json={"current": PASSWORD,
                                                    "new": "z" * MIN_PASSWORD})
        self.assertEqual(r.status_code, 429)


class TestFailureLimiter(unittest.TestCase):

    def test_window_slides(self):
        lim = FailureLimiter(max_failures=3, window=60)
        for t in (0, 10, 20):
            lim.fail("ip", now=t)
        self.assertEqual(lim.retry_after("ip", now=30), 31)
        self.assertEqual(lim.retry_after("ip", now=61), 0)  # first failure aged out
        self.assertEqual(lim.retry_after("other", now=30), 0)

    def test_reset_clears(self):
        lim = FailureLimiter(max_failures=1, window=60)
        lim.fail("ip", now=0)
        lim.reset("ip")
        self.assertEqual(lim.retry_after("ip", now=1), 0)


class TestLimits(ApiCase):

    def test_negative_limits_cannot_unbound_a_query(self):
        self.setup_admin()
        t = time.time()
        self.store.insert_frames([frame(t, type="BEACON") for _ in range(5)])
        for ts in range(3):
            self.store.insert_summary({"ts": ts})
        self.assertEqual(len(self.client.get("/api/frames?limit=-1").json()["frames"]), 1)
        self.assertEqual(len(self.client.get("/api/summaries?limit=-1").json()
                             ["summaries"]), 1)
        self.assertEqual(len(self.client.get("/api/frames?limit=0").json()["frames"]), 1)


if __name__ == "__main__":
    unittest.main()
