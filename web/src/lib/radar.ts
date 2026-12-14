/**
 * Threat radar geometry. Every position is measured, not decorative: the angle
 * is the contact's channel inside its band's half of the disc (2.4 GHz on the
 * left, 5 GHz on the right, lowest channel at the top), and the distance from
 * the centre is its RSSI on a linear dBm scale.
 */
import type { AccessPoint, Device, Frame } from "@/lib/types";

/** Centre and edge of the RSSI scale, in dBm. */
export const RSSI_CENTER = -30;
export const RSSI_EDGE = -90;
/** Range rings drawn and labelled on the disc, in dBm. */
export const RSSI_RINGS = [-50, -65, -80] as const;
/** Most contacts drawn at once; the rest are counted, not drawn. */
export const MAX_CONTACTS = 24;
/** Most labels drawn at once. */
export const MAX_LABELS = 3;
/** Head start, in dB, a contact drawn last update keeps over a newcomer. */
export const STICKY_DB = 6;

const CH_24 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const CH_5 = [36, 40, 44, 48, 52, 56, 60, 64, 100, 104, 108, 112, 116, 120, 124, 128,
  132, 136, 140, 144, 149, 153, 157, 161, 165, 169, 173, 177];
/** Degrees kept clear on each side of the vertical band divider. */
const DIVIDER_PAD = 12;

export type RadarBand = "2.4" | "5";

export interface Contact {
  id: string;
  label: string;
  band: RadarBand;
  ch: number | null;
  rssi: number | null;
  flagged: boolean;
  kind: "ap" | "device";
  /** Radians, canvas convention: 0 = east, positive = clockwise, -PI/2 = north. */
  angle: number;
  /** 0 = centre (strong) .. 1 = edge (weak). */
  radius: number;
}

export function bandOf(band: string | null | undefined, ch: number | null): RadarBand | null {
  if (ch != null && Number.isFinite(ch)) return ch <= 14 ? "2.4" : "5";
  if (!band) return null;
  if (band.startsWith("2.4")) return "2.4";
  if (band.startsWith("5")) return "5";
  return null;
}

/**
 * Contacts at RSSI_CENTER or stronger sit on this inner ring rather than the
 * centre point, so a cluster of strong contacts keeps its channel angles apart.
 */
export const INNER_RADIUS = 0.125;

/**
 * RSSI to distance from the centre: -30 dBm or stronger on the inner ring,
 * -90 or weaker at the edge (1), linear in dBm between.
 */
export function rssiRadius(rssi: number | null): number {
  if (rssi == null || !Number.isFinite(rssi)) return 1;
  const r = (RSSI_CENTER - rssi) / (RSSI_CENTER - RSSI_EDGE);
  return INNER_RADIUS + (1 - INNER_RADIUS) * Math.max(0, Math.min(1, r));
}

/**
 * Channel to angle. Each band owns one half: 2.4 GHz runs anticlockwise down the
 * left from the top, 5 GHz clockwise down the right. Channels are spaced by
 * their place in the band's channel list, so the 5 GHz gaps (64 -> 100) do not
 * squeeze the upper channels together. An unknown channel sits mid-band.
 */
export function channelAngle(band: RadarBand, ch: number | null): number {
  const list = band === "2.4" ? CH_24 : CH_5;
  let t = 0.5;
  if (ch != null) {
    let i = list.indexOf(ch);
    if (i < 0) {
      // Off-list channel: place it by value between its neighbours.
      i = list.findIndex((c) => c > ch);
      i = i < 0 ? list.length - 1 : Math.max(0, i - 0.5);
    }
    t = list.length > 1 ? i / (list.length - 1) : 0.5;
  }
  const span = 180 - 2 * DIVIDER_PAD;
  const fromTop = DIVIDER_PAD + t * span; // degrees from north along the band's side
  const deg = band === "5" ? -90 + fromTop : -90 - fromTop;
  return (deg * Math.PI) / 180;
}

/** The AP's channel: the first in its comma list that parses. */
export function apChannel(channels: string | null | undefined): number | null {
  for (const part of (channels ?? "").split(",")) {
    const n = Number(part.trim());
    if (part.trim() && Number.isInteger(n)) return n;
  }
  return null;
}

/** Most recent channel each source MAC was heard on, from a newest-first frame window. */
export function lastChannelBySource(frames: Frame[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of frames) {
    if (!f.src || f.ch == null || !Number.isInteger(Number(f.ch))) continue;
    const k = f.src.toUpperCase();
    if (!out.has(k)) out.set(k, Number(f.ch));
  }
  return out;
}

function shortMac(mac: string): string {
  return mac.slice(-8);
}

/**
 * Pick what the radar draws. Access points are plotted where their channel and
 * signal put them; devices carry no channel of their own, so only flagged ones
 * are drawn, on the channel they were last heard on. Flagged contacts come
 * first, then the strongest, up to `cap`; `hidden` counts the rest. Contacts in
 * `held` (drawn last update) rank STICKY_DB stronger than they read, so RSSI
 * noise does not swap who is drawn: a newcomer must beat one by more than that.
 */
export function radarContacts(
  aps: AccessPoint[],
  devices: Device[],
  flaggedIds: Set<string> | undefined,
  deviceChannels: Map<string, number> = new Map(),
  cap = MAX_CONTACTS,
  held: ReadonlySet<string> = new Set(),
): { contacts: Contact[]; hidden: number } {
  const flagged = flaggedIds ?? new Set<string>();
  const all: Contact[] = [];
  const seen = new Set<string>();
  for (const a of aps) {
    const id = a.bssid.toUpperCase();
    if (seen.has(id)) continue;
    const ch = apChannel(a.channels);
    const band = bandOf(a.band, ch);
    if (!band) continue;
    seen.add(id);
    all.push({
      id, kind: "ap", band, ch, rssi: a.last_rssi, flagged: flagged.has(id),
      label: a.ssid && a.ssid !== "?" ? a.ssid : shortMac(id),
      angle: channelAngle(band, ch), radius: rssiRadius(a.last_rssi),
    });
  }
  for (const d of devices) {
    const id = d.mac.toUpperCase();
    if (seen.has(id) || !flagged.has(id)) continue;
    const ch = deviceChannels.get(id) ?? null;
    const band = bandOf(d.bands, ch);
    if (!band) continue;
    seen.add(id);
    all.push({
      id, kind: "device", band, ch, rssi: d.last_rssi, flagged: true,
      label: shortMac(id),
      angle: channelAngle(band, ch), radius: rssiRadius(d.last_rssi),
    });
  }
  const rank = (c: Contact) => (c.rssi ?? -999) + (held.has(c.id) ? STICKY_DB : 0);
  all.sort((x, y) =>
    Number(y.flagged) - Number(x.flagged) ||
    rank(y) - rank(x) ||
    Number(held.has(y.id)) - Number(held.has(x.id)) ||
    (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const n = Math.max(0, cap);
  return { contacts: all.slice(0, n), hidden: Math.max(0, all.length - n) };
}

export interface Box { x: number; y: number; w: number; h: number }

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Choose which candidate labels to draw, in priority order, skipping any that
 * would overlap one already placed or an obstacle (an axis label), and any that
 * leaves the `bounds`. `soft` obstacles (dots) also block a label, except one in
 * `held` (labelled last update), so a held label does not drop out each time a
 * dot drifts against it. Returns the indices kept.
 */
export function placeLabels(
  candidates: Box[],
  obstacles: Box[] = [],
  bounds?: Box,
  max = MAX_LABELS,
  soft: Box[] = [],
  held: ReadonlySet<number> = new Set(),
): number[] {
  const placed: Box[] = [];
  const keep: number[] = [];
  candidates.forEach((b, i) => {
    if (keep.length >= max) return;
    if (bounds && (b.x < bounds.x || b.y < bounds.y || b.x + b.w > bounds.x + bounds.w ||
      b.y + b.h > bounds.y + bounds.h)) return;
    if (placed.some((p) => overlaps(p, b)) || obstacles.some((o) => overlaps(o, b))) return;
    // soft obstacles (dots, which drift with every reading) only keep out new labels
    if (!held.has(i) && soft.some((o) => overlaps(o, b))) return;
    placed.push(b);
    keep.push(i);
  });
  return keep;
}

/** Share of the gap to a new reading a contact covers per update, so RSSI noise does not jitter it. */
export const RADIUS_EASE = 0.5;

/**
 * Display radius after a new reading: part way from where the contact was
 * drawn toward its new measured radius. A new contact starts on its reading.
 */
export function easeRadius(prev: number | undefined, next: number, k = RADIUS_EASE): number {
  if (prev === undefined) return next;
  return prev + (next - prev) * k;
}

/** Width the side key takes beside the disc, in px. */
export const SIDE_KEY_W = 128;
/** Room each side of the disc for contact labels before a side key is worth it. */
export const LABEL_ROOM = 72;
/** One line of the key below the disc, in px. */
export const LEGEND_LINE = 15;
/** Advance of one character of the 11px data font. */
export const KEY_CHAR_W = 6.7;
/** The one-line key, with the count of contacts not drawn when there are any. */
export function keyLine(hidden: number): string {
  return `● 2.4 GHz  ● 5 GHz  ● flagged · edge -90 dBm${hidden > 0 ? ` · +${hidden}` : ""}`;
}

/**
 * Where the radar's key goes. Beside the disc only when the panel is wide enough
 * to keep label room as well (a side key on a short, wide panel squeezes every
 * label into the disc's square); otherwise below, on one line when it fits, so
 * labels may use the panel's full width either side of the disc.
 */
export function radarKeyLayout(w: number, h: number, hidden = 0): { side: boolean; legendH: number } {
  if (w - h >= SIDE_KEY_W + LABEL_ROOM) return { side: true, legendH: 0 };
  const lines = w >= keyLine(hidden).length * KEY_CHAR_W ? 1 : 2;
  return { side: false, legendH: lines * LEGEND_LINE + 4 };
}

/**
 * The order contacts bid for a label: flagged first, then the rest; within each,
 * those labelled last time lead, each group in list order. Keeping last time's labels
 * stops the few labels hopping between contacts (and fading) on every update.
 */
export function labelOrder(items: { id: string; flagged: boolean }[], prev: ReadonlySet<string>): number[] {
  const rank = (i: number) => (items[i].flagged ? 0 : 2) + (prev.has(items[i].id) ? 0 : 1);
  return items.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b);
}
