"""Search query parsing shared by Inventory and global search.

A query is split into MAC terms and text terms. MAC terms are normalised to
lowercase hex with no separators, so a pasted list in colon, dash or bare form
matches the same rows. Everything else is text. Inventory turns these into SQL;
global search turns them into an FTS5 expression (``fts_expression``) whose
content is only ``[a-z0-9]``, with every operator added here.

Author: gurvinny
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Optional

MAX_MACS = 64
MAX_TEXT = 8

_SPLIT = re.compile(r"[\s,;]+")
# Pair-separated hex (aa:bb .. aa:bb:cc:dd:ee:ff), or exactly 12 bare hex digits.
_MAC = re.compile(r"^(?:[0-9a-f]{2}(?:[:-][0-9a-f]{2}){1,5}|[0-9a-f]{12})$")
_WORD = re.compile(r"[a-z0-9]+")
# Pasted from JSON, CSV or logs, a MAC arrives quoted, bracketed or labelled:
# "aa:bb:..", (aa:bb:..), src=aa:bb:.., MAC:aa:bb:.., "mac":"aa:bb:..".
_WRAP = "\"'()[]{}<>"
# A label ("mac", src, wlan.sa, "bssid") must hold a non-hex letter, so
# "aa:bb:.." is never read as label "aa". Found by one split, not a
# backtracking regex: a long token must cost linear time.
_NON_HEX = re.compile(r"[g-z_]")
_LABEL_WORD = re.compile(r"[a-z0-9_.\-]+")


def _bare_label(tok: str) -> bool:
    """`mac:`, `src=`, `"bssid":`: a label whose value the paste split off."""
    if tok[-1:] not in (":", "="):
        return False
    word = tok[:-1].strip(_WRAP)
    return bool(_LABEL_WORD.fullmatch(word) and _NON_HEX.search(word))
_FULL_MAC = re.compile(r"^(?:[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}|[0-9a-f]{12})$")


def _mac_term(tok: str) -> Optional[str]:
    """The normalised MAC a token carries, or None. Wrapped tokens may be partial
    MACs; a labelled one must be a full MAC."""
    t = tok.strip(_WRAP)
    if not _MAC.match(t):
        cut = min((i for i in (t.find(":"), t.find("=")) if i > 0), default=-1)
        label, rest = (t[:cut], t[cut + 1:]) if cut > 0 else ("", "")
        ok = _NON_HEX.search(label)
        t = rest.strip(_WRAP) if ok else ""
        if not _FULL_MAC.match(t):
            return None
    return t.replace(":", "").replace("-", "")


@dataclass(frozen=True)
class Query:
    macs: tuple[str, ...]
    text: tuple[str, ...]
    truncated: bool  # the MAC list was cut at MAX_MACS (extra text words drop silently)


def parse_query(q: Optional[str]) -> Query:
    macs: list[str] = []
    text: list[str] = []
    truncated = False
    for raw in _SPLIT.split(q or ""):
        tok = raw.lower()
        if not tok or _bare_label(tok):
            continue
        mac = _mac_term(tok)
        if mac:
            term, bucket, cap = mac, macs, MAX_MACS
        else:
            term, bucket, cap = tok, text, MAX_TEXT
        if term in bucket:
            continue
        if len(bucket) >= cap:
            truncated = truncated or bucket is macs
            continue
        bucket.append(term)
    return Query(tuple(macs), tuple(text), truncated)


def fts_expression(query: Query) -> str:
    """Text sub-tokens AND'd in one group, OR'd with each MAC prefix term."""
    words = [w for t in query.text for w in _WORD.findall(t)]
    parts = []
    if words:
        parts.append("(" + " AND ".join(f'"{w}"*' for w in words) + ")")
    parts.extend(f'"{m}"*' for m in query.macs)
    return " OR ".join(parts)
