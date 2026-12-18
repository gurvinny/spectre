"""Device roles: what a MAC is, from evidence rather than from one frame.

A MAC that beacons (or that Known Networks names) is an access point. It is
also a client only once it has transmitted enough ToDS data frames, the one
frame kind that only a station associated to some other AP sends. Probe
requests, AUTH and ASSOC do not count: APs background-scan with probe requests,
and management frames are trivially forged.

The role itself is derived when the inventory is read (see ``store.py``), so a
late beacon or a Known Networks edit applies on the next read with no
reclassify step. This module holds the rule and the per-frame gates.

Author: gurvinny
Project: SPECTRE
"""
from __future__ import annotations

from typing import Any, Literal, Optional

from .models import Event

Role = Literal["client", "ap", "both"]
# Values of the inventory role filter. "clients" (the default) is client + both.
ROLE_FILTERS = ("clients", "client", "ap", "both", "all")

# ToDS data frames before an AP also counts as a client (setting
# client_evidence_min_frames). One forged frame must never flip an AP.
CLIENT_MIN_DEFAULT = 5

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
