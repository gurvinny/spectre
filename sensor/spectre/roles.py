"""Device roles: what a MAC is, from evidence rather than from one frame.

A MAC that beacons (or that Known Networks names) is an access point. It is
also a client only once it has transmitted enough ToDS data frames, the one
frame kind that only a station associated to some other AP sends. Probe
requests, AUTH and ASSOC do not count: APs background-scan with probe requests,
and management frames are trivially forged.

The role itself is derived when the inventory is read (see ``store.py``), so a
late beacon or a Known Networks edit applies on the next read with no
reclassify step. This module holds the rule and the per-frame gates.

The AP a client is connected to comes from DATA frames only (#206): ToDS names
the sender's AP, FromDS the receiver's. Management frames (DEAUTH, DISASSOC,
AUTH, ASSOC) never set or clear it: they are trivially forged.

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

import math
from typing import Any, Literal, Optional

from .models import Event

Role = Literal["client", "ap", "both"]
# Values of the inventory role filter. "clients" (the default) is client + both.
ROLE_FILTERS = ("clients", "client", "ap", "both", "all")

# ToDS data frames before an AP also counts as a client (setting
# client_evidence_min_frames). One forged frame must never flip an AP.
CLIENT_MIN_DEFAULT = 5

# Seconds without data before "connected to" is no longer shown (setting
# assoc_expiry_seconds, about 60 hop sweeps).
ASSOC_EXPIRY_DEFAULT = 300.0
# Probed SSIDs kept per device, newest first.
PROBED_CAP = 8

# An AP heard only through client data (#207) is inferred once this many gated
# data frames name its BSSID within this many seconds (settings
# inferred_ap_min_frames, inferred_ap_window_seconds).
INFERRED_MIN_DEFAULT = 5
INFERRED_WINDOW_DEFAULT = 60.0

TO_DS = 0x01
FROM_DS = 0x02
_DS_BITS = TO_DS | FROM_DS


def device_role(ap_evidence: bool, client_frames: int, client_min: int) -> Role:
    """The role of a MAC. Without AP evidence it is a client whatever it sent."""
    if not ap_evidence:
        return "client"
    return "both" if client_frames >= client_min else "ap"


def client_min(value: Any) -> int:
    """The client-evidence threshold from a raw setting. A cleared field (0 or
    less) is clamped to 1, so it never makes every AP a client; a missing or
    unreadable one falls back to the default instead of failing every read."""
    try:
        return max(1, int(value))
    except (TypeError, ValueError):
        return CLIENT_MIN_DEFAULT


def is_client_frame(ev: Event) -> bool:
    """A DATA frame a station sent towards its AP: ToDS set, FromDS clear."""
    return (ev.frame_type == "DATA" and ev.fc_flags is not None
            and ev.fc_flags & _DS_BITS == TO_DS)


def is_group(mac: Optional[str]) -> bool:
    """True for a broadcast/multicast address (group bit of the first octet),
    and for a missing or unreadable one, which is never a station."""
    if not mac:
        return True
    try:
        return bool(int(mac[:2], 16) & 1)
    except ValueError:
        return True


def association(ev: Event) -> Optional[tuple[str, str]]:
    """``(client_mac, bssid)`` when this frame shows a client connected to an AP:
    a DATA frame with exactly one DS bit, a unicast BSSID and a unicast client.
    ToDS: the sender is the client; FromDS: the receiver is. WDS/mesh (both
    bits), neither bit, a frame without ``fl`` and any non-DATA frame: None."""
    if ev.frame_type != "DATA" or ev.fc_flags is None or is_group(ev.bssid):
        return None
    ds = ev.fc_flags & _DS_BITS
    if ds == TO_DS:
        client = ev.src
    elif ds == FROM_DS:
        client = ev.dst
    else:
        return None
    if is_group(client):
        return None
    return client, ev.bssid


def inferred_min(value: Any) -> int:
    """Frames that make an inferred AP, from a raw setting. Anything but a
    positive whole number reads as the default, so a cleared field never lets
    one forged frame create an AP."""
    try:
        v = int(value)
    except (TypeError, ValueError, OverflowError):
        return INFERRED_MIN_DEFAULT
    return v if v >= 1 else INFERRED_MIN_DEFAULT


def inferred_window(value: Any) -> float:
    """The inferred-AP counting window in seconds, from a raw setting. Anything
    but a finite positive number reads as the default."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return INFERRED_WINDOW_DEFAULT
    return v if math.isfinite(v) and v > 0 else INFERRED_WINDOW_DEFAULT


def assoc_expiry(value: Any) -> float:
    """The association window from a raw setting, in seconds. A missing,
    unreadable or negative value falls back to the default instead of failing
    every device read."""
    try:
        v = float(value)
    except (TypeError, ValueError):
        return ASSOC_EXPIRY_DEFAULT
    return v if math.isfinite(v) and v >= 0 else ASSOC_EXPIRY_DEFAULT

