"""RFC 5424 forwarder to Wazuh. Author: gurvinny"""
import errno
import json
import os
import re
import socket
import threading
import time
import unittest

from _support import UdpSink, make_cfg

from spectre.models import Threat
from spectre.config import DEFAULTS
from spectre.wazuh import WazuhForwarder, _rfc3339, _sd, forward_state

LINE = re.compile(r"^<(\d+)>1 (\S+) (\S+) (\S+) - (\S+) (\[.*?[^\\]\]|-) (\{.*\})$")


def threat(**kw):
    base = dict(ts=1_700_000_000.5, rule="evil_twin", severity="critical",
                title="Evil twin: 'ExampleNet'", band="5GHz",
                bssid="00:00:5E:00:53:66", ssid="ExampleNet",
                detail={"rogue_bssid": "00:00:5E:00:53:66"})
    base.update(kw)
    return Threat(**base)


class TestFormatting(unittest.TestCase):

    def test_rfc3339_is_utc_with_milliseconds(self):
        # Force a non-UTC local zone, or a dropped tz= is invisible on a UTC host.
        old = os.environ.get("TZ")
        os.environ["TZ"] = "America/New_York"
        time.tzset()
        try:
            self.assertEqual(_rfc3339(0.25), "1970-01-01T00:00:00.250Z")
        finally:
            if old is None:
                os.environ.pop("TZ", None)
            else:
                os.environ["TZ"] = old
            time.tzset()

    def test_sd_escapes_quote_backslash_and_bracket(self):
        self.assertEqual(_sd({"ssid": 'a"b\\c]d'}).split(" ", 1)[1],
                         'ssid="a\\"b\\\\c\\]d"]')

    def test_sd_id_is_name_at_enterprise_number(self):
        # RFC 5424 section 7.2.2: a private SD-ID is "name@<private enterprise number>".
        self.assertTrue(_sd({"band": "5GHz"}).startswith("[spectre@32473 "))

    def test_sd_drops_none_and_is_nil_when_empty(self):
        self.assertNotIn("bssid", _sd({"band": "5GHz", "bssid": None}))
        self.assertEqual(_sd({"x": None}), "-")


class TestUdp(unittest.TestCase):

    def setUp(self):
        self.sink = UdpSink()
        self.cfg = make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                            wazuh_port=self.sink.port, wazuh_proto="udp",
                            wazuh_app_name="spectre")
        self.fwd = WazuhForwarder(self.cfg, hostname="sensor-host")

    def tearDown(self):
        self.sink.close()

    def test_threat_frame_layout_pri_and_body(self):
        self.assertTrue(self.fwd.send_threat(threat()))
        m = LINE.match(self.sink.recv())
        self.assertIsNotNone(m)
        pri, _ts, host, app, msgid, sd, body = m.groups()
        self.assertEqual((int(pri), host, app, msgid),
                         (23 * 8 + 2, "sensor-host", "spectre", "THREAT"))
        for kv in ('band="5GHz"', 'rule="evil_twin"', 'ssid="ExampleNet"',
                   'severity="critical"'):
            self.assertIn(kv, sd)
        decoded = json.loads(body)
        self.assertEqual(decoded["kind"], "threat")
        self.assertEqual(decoded["detail"], {"rogue_bssid": "00:00:5E:00:53:66"})
        self.assertEqual(decoded["rank"], 1)
        self.assertEqual(self.fwd.status()["sent"], 1)

    def test_syslog_urgency_follows_threat_severity(self):
        # Lower syslog code = more urgent. A less severe threat must never be
        # sent as more urgent than a more severe one.
        codes = []
        for sev in ("critical", "high", "medium", "low", "info"):
            self.fwd.send_threat(threat(severity=sev))
            codes.append(int(LINE.match(self.sink.recv()).group(1)) - 23 * 8)
        self.assertEqual(codes, sorted(set(codes)))

    def test_each_severity_maps_to_its_syslog_code(self):
        for sev, code in (("critical", 2), ("high", 3), ("medium", 4),
                          ("low", 5), ("info", 6), ("bogus", 5)):
            self.fwd.send_threat(threat(severity=sev))
            self.assertEqual(int(LINE.match(self.sink.recv()).group(1)),
                             23 * 8 + code, sev)

    def test_attacker_ssid_cannot_break_the_frame(self):
        evil = 'x"] [inject@1 a="b"] {"kind":"fake"}'
        self.fwd.send_threat(threat(ssid=evil, title=evil))
        m = LINE.match(self.sink.recv())
        self.assertIsNotNone(m)
        self.assertEqual(json.loads(m.group(7))["ssid"], evil)

    def test_summary_is_info_with_summary_msgid(self):
        self.assertTrue(self.fwd.send_summary({"fps": 50.0}))
        m = LINE.match(self.sink.recv())
        self.assertEqual((int(m.group(1)), m.group(5)), (23 * 8 + 6, "SUMMARY"))
        self.assertEqual(json.loads(m.group(7)), {"kind": "summary", "fps": 50.0})

    def test_disabled_or_hostless_sends_nothing(self):
        self.cfg.values["wazuh_enabled"] = False
        self.assertFalse(self.fwd.send_threat(threat()))
        self.cfg.values["wazuh_enabled"] = True
        self.cfg.values["wazuh_host"] = ""
        self.assertFalse(self.fwd.send_threat(threat()))
        self.assertTrue(self.sink.empty())
        self.assertEqual((self.fwd.sent, self.fwd.failures), (0, 0))


class TestTcp(unittest.TestCase):

    def test_tcp_frames_are_newline_delimited_on_one_connection(self):
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        got, accepted = [], []

        def serve():
            conn, _ = srv.accept()
            accepted.append(1)
            buf = b""
            conn.settimeout(2)
            while buf.count(b"\n") < 2:
                chunk = conn.recv(65535)
                if not chunk:
                    break
                buf += chunk
            got.extend(buf.split(b"\n")[:2])
            conn.close()

        th = threading.Thread(target=serve)
        th.start()
        cfg = make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                       wazuh_port=srv.getsockname()[1], wazuh_proto="TCP")
        fwd = WazuhForwarder(cfg)
        self.assertTrue(fwd.send_threat(threat()))
        self.assertTrue(fwd.send_summary({"fps": 1}))
        th.join(3)
        srv.close()
        fwd._reset_tcp()
        self.assertEqual(len(accepted), 1)
        self.assertEqual([LINE.match(g.decode()).group(5) for g in got],
                         ["THREAT", "SUMMARY"])

    def test_unreachable_tcp_counts_a_failure(self):
        s = socket.socket()
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
        s.close()  # nothing listens here now
        fwd = WazuhForwarder(make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                                      wazuh_port=port, wazuh_proto="tcp"))
        self.assertFalse(fwd.send_threat(threat()))
        st = fwd.status()
        self.assertEqual((st["sent"], st["failures"]), (0, 1))
        self.assertTrue(st["last_error"])
        self.assertIsNone(fwd._tcp)


def closed_port() -> int:
    """A loopback UDP port that nothing listens on (bound, read, then closed)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


class TestRefusal(unittest.TestCase):
    """A connected UDP socket hears ICMP port-unreachable; the state must not flap."""

    def fwd_to(self, port: int, **kw) -> WazuhForwarder:
        self.cfg = make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                            wazuh_port=port, wazuh_proto="udp")
        return WazuhForwarder(self.cfg, **kw)

    def send(self, fwd: WazuhForwarder) -> bool:
        ok = fwd.send_summary({"fps": 1})
        time.sleep(0.05)  # let the ICMP reply land before the next send
        return ok

    def test_refusal_is_steady_not_flapping(self):
        fwd = self.fwd_to(closed_port())
        self.assertTrue(self.send(fwd))
        self.assertIsNone(fwd.last_error)
        for n in range(1, 6):
            # Each send finds the previous datagram refused, so each one went out.
            self.assertFalse(self.send(fwd), f"send {n + 1}")
            self.assertEqual(fwd.failures, n)
            self.assertIn("refused", fwd.last_error.lower())

    def test_refusal_clears_when_target_listens(self):
        port = closed_port()
        fwd = self.fwd_to(port)
        fwd.refusal_grace_s = 0.01  # loopback ICMP is immediate; sends here are 50 ms apart
        for _ in range(3):
            self.send(fwd)
        sink = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sink.bind(("127.0.0.1", port))
        sink.settimeout(2.0)
        try:
            self.assertFalse(self.send(fwd), "the last refused datagram is still reported")
            self.assertTrue(self.send(fwd))
            self.assertIsNone(fwd.last_error)
            frames = [sink.recvfrom(65535)[0] for _ in range(2)]
            self.assertEqual(len(frames), 2)
        finally:
            sink.close()

    def test_threat_during_refusal_is_not_marked_sent(self):
        fwd = self.fwd_to(closed_port())
        self.send(fwd)
        self.send(fwd)
        self.assertFalse(fwd.send_threat(threat()))

    def test_one_socket_reused_until_target_changes(self):
        a, b = UdpSink(), UdpSink()
        try:
            fwd = self.fwd_to(a.port)
            self.assertTrue(fwd.send_summary({}))
            first = fwd._udp
            self.assertIsNotNone(first)
            for _ in range(2):
                self.assertTrue(fwd.send_summary({}))
                self.assertIs(fwd._udp, first)
            self.cfg.values["wazuh_port"] = b.port
            self.assertTrue(fwd.send_summary({}))
            self.assertIsNot(fwd._udp, first)
            self.assertIn("SUMMARY", b.recv())
            for _ in range(3):
                self.assertIn("SUMMARY", a.recv())
        finally:
            a.close()
            b.close()

    def test_unresolvable_host_is_an_error_and_recovers(self):
        sink = UdpSink()
        try:
            fwd = self.fwd_to(sink.port)
            self.cfg.values["wazuh_host"] = "nonexistent.invalid"
            self.assertFalse(fwd.send_summary({}))
            self.assertEqual(fwd.failures, 1)
            self.assertTrue(fwd.last_error)
            self.assertIsNone(fwd._udp)
            self.cfg.values["wazuh_host"] = "127.0.0.1"
            self.assertTrue(fwd.send_summary({}))
            self.assertIsNone(fwd.last_error)
            self.assertIn("SUMMARY", sink.recv())
        finally:
            sink.close()

    def test_send_error_drops_the_socket(self):
        # A send that raises (here: a datagram over the UDP size limit) drops the
        # connected socket, so the next send reconnects and picks a fresh route.
        sink = UdpSink()
        try:
            fwd = self.fwd_to(sink.port)
            self.assertTrue(fwd.send_summary({}))
            self.assertFalse(fwd.send_summary({"pad": "x" * 70000}))
            self.assertEqual(fwd.failures, 1)
            self.assertIsNone(fwd._udp)
            self.assertTrue(fwd.send_summary({}))
            self.assertIsNone(fwd.last_error)
        finally:
            sink.close()

    def test_success_stamps_last_sent_at(self):
        sink = UdpSink()
        try:
            fwd = self.fwd_to(sink.port, clock=lambda: 1000.0)
            self.assertIsNone(fwd.last_sent_at)
            self.assertTrue(fwd.send_summary({}))
            self.assertEqual(fwd.last_sent_at, 1000.0)
        finally:
            sink.close()
        fwd2 = self.fwd_to(closed_port(), clock=iter([1.0, 2.0, 3.0, 4.0]).__next__)
        self.send(fwd2)
        stamped = fwd2.last_sent_at
        self.assertFalse(self.send(fwd2))
        self.assertEqual(fwd2.last_sent_at, stamped, "a refused send is not a success")


class TestState(unittest.TestCase):
    """forward_state(): off > error > waiting/stale > ok; exactly the window is still fresh."""

    def state(self, **kw):
        base = dict(enabled=True, host="10.0.0.20", last_error=None, last_sent_at=990.0,
                    active_since=0.0, window_s=120.0, now=1000.0)
        base.update(kw)
        return forward_state(**base)

    def test_off_when_disabled_or_unset(self):
        self.assertEqual(self.state(enabled=False), ("off", "disabled"))
        self.assertEqual(self.state(host=""), ("off", "not_configured"))
        self.assertEqual(self.state(host=DEFAULTS["wazuh_host"]), ("off", "not_configured"))
        self.assertEqual(self.state(enabled=False, last_error="refused"), ("off", "disabled"))

    def test_error_beats_stale_and_ok(self):
        self.assertEqual(self.state(last_error="x"), ("error", None))
        self.assertEqual(self.state(last_error="x", last_sent_at=1.0), ("error", None))

    def test_waiting_until_window_then_stale(self):
        self.assertEqual(self.state(last_sent_at=None, active_since=880.0), ("waiting", None))
        self.assertEqual(self.state(last_sent_at=None, active_since=879.9), ("stale", None))

    def test_ok_until_window_then_stale(self):
        self.assertEqual(self.state(last_sent_at=880.0), ("ok", None))
        self.assertEqual(self.state(last_sent_at=879.9), ("stale", None))

    def test_window_uses_longer_of_configured_and_sleeping(self):
        cfg = make_cfg(wazuh_enabled=True, wazuh_host="10.0.0.20", summary_interval_seconds=5)
        fwd = WazuhForwarder(cfg)
        self.assertEqual(fwd.status()["window_s"], 10)
        fwd.set_sleeping_interval(60)
        self.assertEqual(fwd.status()["window_s"], 120)
        cfg.values["summary_interval_seconds"] = 300
        self.assertEqual(fwd.status()["window_s"], 600)
        fresh = WazuhForwarder(make_cfg(wazuh_enabled=True, wazuh_host="10.0.0.20",
                                        summary_interval_seconds=2))
        self.assertEqual(fresh.status()["window_s"], 10, "the loop clamps to 5 s; so does the window")

    def test_target_change_resets_error_and_age(self):
        now = [100.0]
        sink = UdpSink()
        try:
            cfg = make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                           wazuh_port=sink.port, wazuh_proto="udp")
            fwd = WazuhForwarder(cfg, clock=lambda: now[0])
            self.assertTrue(fwd.send_summary({}))
            port = closed_port()
            cfg.values["wazuh_port"] = port
            fwd.send_summary({})
            time.sleep(0.05)
            fwd.send_summary({})
            self.assertEqual(fwd.status()["state"], "error")
            now[0] = 150.0
            cfg.values["wazuh_port"] = sink.port
            st = fwd.status()
            self.assertEqual((st["state"], st["last_error"], st["last_sent_age_s"]),
                             ("waiting", None, None))
            self.assertEqual(fwd.active_since, 150.0)
        finally:
            sink.close()

    def test_placeholder_host_sends_nothing(self):
        fwd = WazuhForwarder(make_cfg(wazuh_enabled=True, wazuh_host=DEFAULTS["wazuh_host"]))
        self.assertFalse(fwd.send_summary({}))
        self.assertEqual((fwd.sent, fwd.failures), (0, 0))
        st = fwd.status()
        self.assertEqual((st["state"], st["reason"]), ("off", "not_configured"))

    def test_status_age_is_server_computed(self):
        now = [1000.0]
        sink = UdpSink()
        try:
            fwd = WazuhForwarder(make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1",
                                          wazuh_port=sink.port), clock=lambda: now[0])
            self.assertIsNone(fwd.status()["last_sent_age_s"])
            now[0] = 1005.0
            self.assertTrue(fwd.send_summary({}))
            now[0] = 1017.34
            st = fwd.status()
            self.assertEqual(st["last_sent_age_s"], 12.3)
            self.assertEqual(st["state"], "ok")
            self.assertEqual(st["sent"], 1, "existing keys are kept")
        finally:
            sink.close()


class FakeUdp:
    """A stand-in connected UDP socket: scripted SO_ERROR values and send() raises."""

    def __init__(self, errors=(), raise_on_send=()):
        self.errors = list(errors)
        self.raises = list(raise_on_send)
        self.sent: list[bytes] = []
        self.closed = False

    def settimeout(self, _t):
        pass

    def connect(self, addr):
        self.addr = addr

    def getsockopt(self, *_a):
        return self.errors.pop(0) if self.errors else 0

    def send(self, data):
        if self.raises and self.raises.pop(0):
            raise ConnectionRefusedError(111, "Connection refused")
        self.sent.append(data)
        return len(data)

    def close(self):
        self.closed = True


class TestRefusalTiming(unittest.TestCase):
    """Refusals over a real network: ICMP comes back one round trip after the send."""

    def setUp(self):
        self.now = [100.0]
        self.socks: list[FakeUdp] = []
        self.script: list[FakeUdp] = []

    def fwd(self, *socks: FakeUdp) -> WazuhForwarder:
        self.script = list(socks)

        def factory():
            sock = self.script.pop(0) if self.script else FakeUdp()
            self.socks.append(sock)
            return sock

        cfg = make_cfg(wazuh_enabled=True, wazuh_host="127.0.0.1", wazuh_port=5140, wazuh_proto="udp")
        return WazuhForwarder(cfg, clock=lambda: self.now[0], socket_factory=factory)

    def test_burst_inside_rtt_keeps_error(self):
        fwd = self.fwd(FakeUdp(errors=[0, errno.ECONNREFUSED]))
        self.assertTrue(fwd.send_summary({}))
        self.assertFalse(fwd.send_summary({}), "the first datagram was refused")
        # A burst: the next send finds no refusal only because its ICMP is still in flight.
        self.assertFalse(fwd.send_threat(threat()))
        self.assertIsNotNone(fwd.last_error)
        self.assertEqual(fwd.status()["state"], "error")
        self.now[0] += 1.5  # longer than any round trip: a clean socket now means clean
        self.assertTrue(fwd.send_summary({}))
        self.assertIsNone(fwd.last_error)

    def test_refusal_raised_by_send_is_recorded_and_retried(self):
        sock = FakeUdp(raise_on_send=[True])
        fwd = self.fwd(sock)
        self.assertFalse(fwd.send_summary({}))
        self.assertIn("refused", fwd.last_error.lower())
        self.assertIs(fwd._udp, sock, "the socket is kept, not dropped")
        self.assertEqual(len(sock.sent), 1, "the datagram still went out")

    def test_refusal_reconnects_to_re_resolve(self):
        first = FakeUdp(errors=[0, errno.ECONNREFUSED])
        fwd = self.fwd(first)
        fwd.send_summary({})
        fwd.send_summary({})
        self.assertTrue(first.closed, "a refused target is looked up again")
        self.assertEqual(len(self.socks), 2)
        self.assertEqual((len(first.sent), len(self.socks[1].sent)), (1, 1))

    def test_socket_reopened_after_max_age(self):
        fwd = self.fwd()
        fwd.send_summary({})
        self.now[0] += 299
        fwd.send_summary({})
        self.assertEqual(len(self.socks), 1)
        self.now[0] += 2
        fwd.send_summary({})
        self.assertEqual(len(self.socks), 2, "an old socket is reopened so a moved name re-resolves")
        self.assertTrue(self.socks[0].closed)


if __name__ == "__main__":
    unittest.main()
