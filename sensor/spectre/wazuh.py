"""RFC 5424 syslog forwarder to Wazuh.

Only *threats* and periodic *summaries* are forwarded — never raw frames — so
the SIEM stays signal-rich (raw volume is ~50-60 msgs/sec, which would swamp an
all-in-one Wazuh box).

Message shape::

    <PRI>1 TIMESTAMP HOST spectre PROCID MSGID [spectre@32473 k="v" ...] {json}

* PRI   = facility(local7=23)*8 + severity, severity mapped from the threat.
* MSG   = a compact JSON object Wazuh decodes natively (json decoder).
* SD    = structured data with band / sensor / rule for quick filtering.

Transport is UDP by default (fire-and-forget); TCP is available for guaranteed
delivery across network segments. Both are configurable at runtime.

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

import errno
import json
import os
import socket
import threading
import time
from datetime import datetime, timezone
from typing import Callable, Optional

from .config import DEFAULTS
from .models import Threat, SEVERITY

FACILITY_LOCAL7 = 23
ENTERPRISE_ID = "32473"   # IANA example PEN; fine for a self-hosted decoder
MSGID_THREAT = "THREAT"
MSGID_SUMMARY = "SUMMARY"
PLACEHOLDER_HOST = str(DEFAULTS["wazuh_host"])  # shipped documentation address: not set up


def _rfc3339(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=timezone.utc).strftime(
        "%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _sd(pairs: dict) -> str:
    """Build one RFC 5424 STRUCTURED-DATA element (values are escaped)."""
    items = []
    for k, v in pairs.items():
        if v is None:
            continue
        s = str(v).replace("\\", "\\\\").replace('"', '\\"').replace("]", "\\]")
        items.append(f'{k}="{s}"')
    if not items:
        return "-"
    return f"[spectre@{ENTERPRISE_ID} " + " ".join(items) + "]"


def forward_state(*, enabled: bool, host: str, last_error: Optional[str],
                  last_sent_at: Optional[float], active_since: float,
                  window_s: float, now: float) -> tuple[str, Optional[str]]:
    """What the console shows for forwarding, as (state, reason).

    UDP has no receipt, so "ok" means *sending*: sends are happening and the
    target has not refused them. Rules apply in order; exactly ``window_s``
    seconds is still fresh, stale is strictly older.
    """
    if not enabled:
        return "off", "disabled"
    if not host or host == PLACEHOLDER_HOST:
        return "off", "not_configured"
    if last_error:
        return "error", None
    if last_sent_at is None:
        if now - active_since > window_s:
            return "stale", None
        return "waiting", None
    if now - last_sent_at > window_s:
        return "stale", None
    return "ok", None


def _udp_socket() -> socket.socket:
    return socket.socket(socket.AF_INET, socket.SOCK_DGRAM)


class WazuhForwarder:
    """Runtime-configurable syslog client.

    All settings are read through ``cfg(key, default)`` on every send so the
    Settings page can change host/port/proto/enabled without a restart.
    """

    def __init__(self, cfg: Callable[[str, object], object], hostname: str = "spectre",
                 clock: Callable[[], float] = time.time,
                 socket_factory: Callable[[], socket.socket] = _udp_socket) -> None:
        self.cfg = cfg
        self.hostname = hostname
        self.clock = clock
        self._lock = threading.Lock()
        self._tcp: Optional[socket.socket] = None
        self._tcp_target: tuple[str, int] | None = None
        # UDP stays connected so an ICMP port-unreachable reply is queued on the
        # socket and read back before the next send.
        self._udp: Optional[socket.socket] = None
        self._udp_target: tuple[str, int] | None = None
        self._udp_factory = socket_factory
        self._udp_opened_at = 0.0
        self._udp_last_tx: Optional[float] = None
        # A clean socket only proves the previous datagram was accepted once its
        # ICMP reply has had time to come back (far longer than any LAN/WAN RTT).
        self.refusal_grace_s = 1.0
        self.sent = 0
        self.failures = 0
        self.last_error: Optional[str] = None
        self.last_sent_at: Optional[float] = None
        self.active_since = self.clock()
        self._sleeping = 0.0
        self._seen_target = self._target()

    # ── Public API ─────────────────────────────────────────────────────
    def send_threat(self, t: Threat) -> bool:
        severity_code = SEVERITY.get(t.severity, (9, 5))[1]
        sd = _sd({"band": t.band, "rule": t.rule, "bssid": t.bssid,
                  "ssid": t.ssid, "severity": t.severity})
        body = json.dumps({"kind": "threat", **t.to_public()},
                          separators=(",", ":"))
        return self._emit(severity_code, MSGID_THREAT, sd, body)

    def send_summary(self, summary: dict) -> bool:
        sd = _sd({"kind": "summary"})
        body = json.dumps({"kind": "summary", **summary}, separators=(",", ":"))
        return self._emit(6, MSGID_SUMMARY, sd, body)  # info

    # ── Internals ──────────────────────────────────────────────────────
    def set_sleeping_interval(self, seconds: float) -> None:
        """The summary loop says how long it is about to sleep, so a shorter
        interval saved mid-sleep does not make the next send look late."""
        self._sleeping = float(seconds)

    def _target(self) -> tuple:
        return (bool(self.cfg("wazuh_enabled", True)), str(self.cfg("wazuh_host", "")),
                int(self.cfg("wazuh_port", 514)), str(self.cfg("wazuh_proto", "udp")).lower())

    def _sync_target(self) -> None:
        """A new target (or forwarding switched on/off) starts clean: an old
        target's error or last send says nothing about this one. Hold _lock."""
        target = self._target()
        if target == self._seen_target:
            return
        self._seen_target = target
        self.last_error = None
        self.last_sent_at = None
        self.active_since = self.clock()
        self._reset_tcp()
        self._reset_udp()

    def _window_s(self) -> float:
        interval = max(5, int(self.cfg("summary_interval_seconds", 60)))
        return 2 * max(interval, self._sleeping)

    def _emit(self, severity: int, msgid: str, sd: str, body: str) -> bool:
        with self._lock:
            self._sync_target()
        if not bool(self.cfg("wazuh_enabled", True)):
            return False
        host = str(self.cfg("wazuh_host", ""))
        if not host or host == PLACEHOLDER_HOST:
            return False
        port = int(self.cfg("wazuh_port", 514))
        proto = str(self.cfg("wazuh_proto", "udp")).lower()
        app = str(self.cfg("wazuh_app_name", "spectre"))

        pri = FACILITY_LOCAL7 * 8 + severity
        frame = (f"<{pri}>1 {_rfc3339(time.time())} {self.hostname} {app} "
                 f"- {msgid} {sd} {body}")
        data = frame.encode("utf-8", "replace")
        with self._lock:
            now = self.clock()
            prev_tx: Optional[float] = None
            try:
                refused = 0
                if proto == "tcp":
                    self._send_tcp(host, port, data)
                else:
                    refused, prev_tx = self._send_udp(host, port, data, now)
            except OSError as exc:
                self.failures += 1
                self.last_error = str(exc)
                self._reset_tcp()
                self._reset_udp()
                return False
            self.sent += 1
            if refused:
                # The previous datagram was refused (nothing listening). This one
                # still went out, but the target is known to be refusing.
                self.failures += 1
                self.last_error = os.strerror(refused)
                return False
            if (self.last_error is not None and prev_tx is not None
                    and now - prev_tx < self.refusal_grace_s):
                # Sent in a burst after a refusal: the previous datagram's ICMP
                # may still be on its way, so a clean socket proves nothing yet.
                return False
            self.last_error = None
            self.last_sent_at = now
            return True

    UDP_MAX_AGE_S = 300.0   # reopen now and then, so a moved DNS name is looked up again

    def _open_udp(self, host: str, port: int, now: float) -> None:
        self._reset_udp()
        s = self._udp_factory()
        s.settimeout(2.0)
        try:
            s.connect((host, port))   # resolves the name
        except OSError:
            s.close()
            raise
        self._udp, self._udp_target, self._udp_opened_at = s, (host, port), now

    def _send_udp(self, host: str, port: int, data: bytes,
                  now: float) -> tuple[int, Optional[float]]:
        """Send on the connected socket. Returns the errno of a refusal of an
        earlier datagram (0 if none) and when this socket last transmitted
        before this send (None if it had not).

        Reading SO_ERROR first consumes a pending refusal, so this datagram is
        still transmitted and the next send cannot flap to ok. A refusal also
        reopens the socket, which looks the name up again."""
        if (self._udp is None or self._udp_target != (host, port)
                or now - self._udp_opened_at > self.UDP_MAX_AGE_S):
            self._open_udp(host, port, now)
        err = self._udp.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
        if err:
            self._open_udp(host, port, now)
        prev = self._udp_last_tx
        try:
            self._udp.send(data)
        except ConnectionRefusedError:
            # The reply landed between SO_ERROR and send(): the same refusal,
            # consumed by send() instead. Record it and send this datagram again.
            err = errno.ECONNREFUSED
            self._udp.send(data)
        self._udp_last_tx = now
        return err, prev

    def _reset_udp(self) -> None:
        if self._udp is not None:
            try:
                self._udp.close()
            except OSError:
                pass  # a broken socket is being dropped anyway; a fresh one follows
        self._udp = None
        self._udp_target = None
        self._udp_last_tx = None

    def _send_tcp(self, host: str, port: int, data: bytes) -> None:
        if self._tcp is None or self._tcp_target != (host, port):
            self._reset_tcp()
            self._tcp = socket.create_connection((host, port), timeout=3.0)
            self._tcp_target = (host, port)
        # Non-transparent framing (LF-delimited) — accepted by Wazuh remote syslog.
        self._tcp.sendall(data + b"\n")

    def _reset_tcp(self) -> None:
        if self._tcp is not None:
            try:
                self._tcp.close()
            except OSError:
                pass  # a broken socket is being dropped anyway; a fresh one follows
        self._tcp = None
        self._tcp_target = None

    def status(self) -> dict:
        with self._lock:
            self._sync_target()
            now = self.clock()
            window = self._window_s()
            state, reason = forward_state(
                enabled=bool(self.cfg("wazuh_enabled", True)),
                host=str(self.cfg("wazuh_host", "")), last_error=self.last_error,
                last_sent_at=self.last_sent_at, active_since=self.active_since,
                window_s=window, now=now)
            age = None if self.last_sent_at is None else round(now - self.last_sent_at, 1)
        return {
            "state": state,
            "reason": reason,
            "last_sent_age_s": age,
            "window_s": window,
            "enabled": bool(self.cfg("wazuh_enabled", True)),
            "host": self.cfg("wazuh_host", ""),
            "port": self.cfg("wazuh_port", 514),
            "proto": self.cfg("wazuh_proto", "udp"),
            "sent": self.sent,
            "failures": self.failures,
            "last_error": self.last_error,
        }
