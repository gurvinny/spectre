/**
 * Command Center data shaping: the severity-first detection queue, the selected
 * detection that survives stream refreshes, peak signal per channel, and how
 * many table rows fit the space a panel has.
 */
import { threatKey } from "@/lib/threats";
import type { AccessPoint, Frame, Threat } from "@/lib/types";

/** Display id for a stored detection: DET-0042. Pushed threats without an id get none. */
export function detectionId(id: number | null | undefined): string | null {
  if (id == null || !Number.isInteger(id) || id < 0) return null;
  return `DET-${String(id).padStart(4, "0")}`;
}

/** Stable selection key: the row id when the store gave one, else the identity fields. */
export function selectionKey(t: Threat): string {
  return t.id != null ? `id:${t.id}` : `k:${threatKey(t)}`;
}

const RANK: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4, info: 5 };

function rankOf(t: Threat): number {
  return RANK[t.severity?.toLowerCase()] ?? (Number.isFinite(t.rank) ? t.rank : 9);
}

export type SeverityFilter = "all" | "critical" | "high" | "medium" | "low";

/**
 * The detection queue: threats inside the window (`since`, epoch seconds) that
 * match the severity filter, most severe first, newest first within a severity.
 */
export function detectionQueue(
  threats: Threat[],
  since: number,
  severity: SeverityFilter = "all",
): Threat[] {
  return threats
    .filter((t) => t.ts >= since && (severity === "all" || t.severity?.toLowerCase() === severity))
    .sort((a, b) => rankOf(a) - rankOf(b) || b.ts - a.ts);
}

/**
 * Resolve the selected detection. The chosen one stays selected while it is
 * still in the queue; when it drops out (or nothing was chosen) the queue's
 * first item takes over. A threat that gained its id since it was chosen is
 * still the same detection.
 */
export function resolveSelection(queue: Threat[], chosen: string | null): Threat | null {
  if (chosen) {
    const hit = queue.find((t) => selectionKey(t) === chosen || `k:${threatKey(t)}` === chosen);
    if (hit) return hit;
  }
  return queue[0] ?? null;
}

/** How many rows of `rowHeight` fit in `available` px, between `min` and `max`. */
export function fitCount(available: number, rowHeight: number, min = 1, max = 50): number {
  if (!(rowHeight > 0) || !Number.isFinite(available)) return min;
  return Math.max(min, Math.min(max, Math.floor(available / rowHeight)));
}

/**
 * Row height that shares the leftover space among `count` whole rows, so a list
 * snapped to whole rows ends flush with its panel instead of leaving up to a
 * row of slack. Never shorter than `rowHeight`, never more than `maxGrow` times it.
 */
export function stretchRowHeight(available: number, count: number, rowHeight: number, maxGrow = 1.5): number {
  if (!(count > 0) || !Number.isFinite(available)) return rowHeight;
  return Math.min(rowHeight * maxGrow, Math.max(rowHeight, available / count));
}

/**
 * Strongest signal heard on each channel, in dBm: the peak over the live frame
 * window and the access points' last readings. Channels with no reading are absent.
 */
export function peakByChannel(frames: Frame[], aps: AccessPoint[] = []): Map<number, number> {
  const out = new Map<number, number>();
  const put = (ch: unknown, rssi: unknown) => {
    if (ch == null || rssi == null) return;
    const c = Number(ch);
    const r = Number(rssi);
    if (!Number.isInteger(c) || c <= 0 || !Number.isFinite(r)) return;
    const prev = out.get(c);
    if (prev === undefined || r > prev) out.set(c, r);
  };
  for (const f of frames) put(f.ch, f.rssi);
  for (const a of aps) {
    for (const part of (a.channels ?? "").split(",")) {
      if (part.trim()) put(part.trim(), a.last_rssi);
    }
  }
  return new Map([...out].sort((a, b) => a[0] - b[0]));
}

export const WINDOWS = [
  { value: "900", label: "Last 15 minutes" },
  { value: "3600", label: "Last 60 minutes" },
  { value: "86400", label: "Last 24 hours" },
] as const;
export type WindowValue = (typeof WINDOWS)[number]["value"];

/** The channel a detection names in its evidence, when it names one. */
export function threatChannel(t: Threat): number | null {
  const v = (t.detail ?? {})["channel"];
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** "2.4GHz" -> "2.4 GHz"; unknown or empty -> null. */
export function fmtBand(band: string | null | undefined): string | null {
  if (!band || band === "unknown") return null;
  const m = /^(2\.4|5|6)\s*ghz$/i.exec(band.trim());
  return m ? `${m[1]} GHz` : band;
}

/** Two-digit channel, as the boards print it: 6 -> "06", 149 -> "149". */
export function fmtChannel(ch: number): string {
  return ch < 10 ? `0${ch}` : String(ch);
}

/** "2.4 GHz / 06", or the band alone when the detection names no channel. */
export function bandChannel(t: Threat): string {
  const band = fmtBand(t.band) ?? "—";
  const ch = threatChannel(t);
  return ch == null ? band : `${band} / ${fmtChannel(ch)}`;
}
