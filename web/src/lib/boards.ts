/**
 * Board health panel logic: liveness, warning levels, and building the
 * commands the console may send. The firmware validates every command again
 * and acks errors; this only catches mistakes before they reach the board.
 * Author: gurvinny
 */
import type { Board, BoardAck, RxSample } from "@/lib/types";

export type { RxSample };

/** Telemetry every 10 s and a sweep every few seconds: 30 s of silence is odd. */
export const STALE_S = 30;
export const SILENT_S = 120;
export const DWELL_MIN_MS = 50;
export const DWELL_MAX_MS = 5000;
export const MAX_CHANNELS = 32;

export type Liveness = "live" | "stale" | "silent";
export type Level = "ok" | "warn" | "crit" | "none";

export function liveness(lastSeen: number | null, nowS: number): Liveness {
  if (lastSeen == null) return "silent";
  const age = nowS - lastSeen;
  if (age <= STALE_S) return "live";
  if (age <= SILENT_S) return "stale";
  return "silent";
}

function level(v: number | null, warn: number, crit: number): Level {
  if (v == null || !Number.isFinite(v)) return "none";
  if (v >= crit) return "crit";
  if (v >= warn) return "warn";
  return "ok";
}

/** Percent of received frames lost before the host (ring full, line overflow). */
export const lossLevel = (pct: number | null) => level(pct, 0.5, 2);
/** Fraction of the UART line rate in use; past ~90% lines start queueing. */
export const loadLevel = (frac: number | null) => level(frac, 0.7, 0.9);
/** Lines from the board that did not parse since the sensor started: any is worth a look. */
export const malformedLevel = (n: number | null) => level(n, 1, Infinity);

export function levelColor(l: Level | Liveness): string {
  switch (l) {
    case "ok": case "live": return "var(--color-phosphor)";
    case "warn": case "stale": return "var(--color-rf-amber)";
    case "crit": case "silent": return "var(--color-alert)";
    default: return "var(--color-ink-mute)";
  }
}

export function fmtPct(v: number | null, digits = 1): string {
  return v == null || !Number.isFinite(v) ? "—" : `${v.toFixed(digits)}%`;
}

export function fmtFrac(v: number | null): string {
  return v == null ? "—" : fmtPct(v * 100, 0);
}

/** Bytes per second as B/s or KB/s (1000-based, as the firmware counts). */
export function fmtRate(bps: number | null | undefined): string {
  if (bps == null || !Number.isFinite(bps)) return "—";
  return bps < 1000 ? `${Math.round(bps)} B/s` : `${(bps / 1000).toFixed(1)} KB/s`;
}

/** The board's data link: telemetry names it on 2.1.0, else the boot line, else a UART. */
export function boardLink(board: Pick<Board, "health" | "firmware">): "usb" | "uart" {
  return (board.health.link ?? board.firmware?.link) === "usb" ? "usb" : "uart";
}

export type LinkStat = { label: string; value: string; level: Level; sub?: string };

/** The link cell: UART load against the line rate, or USB throughput and refused lines. */
export function linkStat(board: Pick<Board, "health" | "firmware">): LinkStat {
  const h = board.health;
  const peak = h.queue_fill != null ? `queue peak ${fmtFrac(h.queue_fill)}` : undefined;
  if (boardLink(board) === "usb") {
    // USB has no line rate to fill; drop_usb counts since boot, so a few from before
    // the host opened the port stay on it and are shown, not alarmed on.
    const refused = h.drop_usb != null ? `${h.drop_usb} refused since boot` : undefined;
    return {
      label: "USB link", value: fmtRate(h.usb_bps), level: "none",
      sub: [peak, refused].filter(Boolean).join(" · ") || undefined,
    };
  }
  return { label: "UART load", value: fmtFrac(h.uart_load), level: loadLevel(h.uart_load), sub: peak };
}

/** Firmware cell detail: the link and, on a UART, its baud. */
export function linkText(board: Pick<Board, "health" | "firmware">): string {
  if (boardLink(board) === "usb") return "native USB";
  const baud = board.firmware?.baud;
  return baud ? `${baud} baud` : "baud ?";
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** "1, 6, 11" -> [1, 6, 11]; blank means "leave the list alone". */
export function parseChannels(text: string): Parsed<number[] | undefined> {
  const t = text.trim();
  if (!t) return { ok: true, value: undefined };
  const parts = t.split(/[\s,]+/).filter(Boolean);
  const out: number[] = [];
  for (const p of parts) {
    if (!/^\d+$/.test(p)) return { ok: false, error: `"${p}" is not a channel number` };
    const n = Number(p);
    if (out.includes(n)) return { ok: false, error: `channel ${n} is listed twice` };
    out.push(n);
  }
  if (out.length > MAX_CHANNELS) {
    return { ok: false, error: `at most ${MAX_CHANNELS} channels` };
  }
  return { ok: true, value: out };
}

function parseInteger(text: string, name: string, min: number, max: number): Parsed<number | undefined> {
  const t = text.trim();
  if (!t) return { ok: true, value: undefined };
  if (!/^\d+$/.test(t)) return { ok: false, error: `${name} must be a whole number` };
  const n = Number(t);
  if (n < min || n > max) return { ok: false, error: `${name} must be ${min}-${max}` };
  return { ok: true, value: n };
}

export type SetForm = { channels: string; dwell: string; pin: string };

/** A `set` command from the form, holding only the fields that were filled in. */
export function buildSetCommand(form: SetForm): Parsed<Record<string, unknown>> {
  const cmd: Record<string, unknown> = { cmd: "set" };
  const ch = parseChannels(form.channels);
  if (!ch.ok) return ch;
  if (ch.value) cmd.channels = ch.value;
  const dwell = parseInteger(form.dwell, "dwell", DWELL_MIN_MS, DWELL_MAX_MS);
  if (!dwell.ok) return dwell;
  if (dwell.value !== undefined) cmd.dwell_ms = dwell.value;
  // 0 unpins; the firmware checks the channel against the band.
  const pin = parseInteger(form.pin, "pin", 0, 196);
  if (!pin.ok) return pin;
  if (pin.value !== undefined) cmd.pin = pin.value;
  if (Object.keys(cmd).length === 1) return { ok: false, error: "nothing to change" };
  return { ok: true, value: cmd };
}

export function ackText(ack: BoardAck | null | undefined): string {
  if (!ack) return "no reply yet";
  if (ack.ok === true) return `${ack.cmd ?? "command"} ok`;
  return `${ack.cmd ?? "command"} refused: ${ack.err ?? "unknown error"}`;
}

/** Readings kept per board for the rate sparkline. */
export const RATE_SAMPLES = 60;

/**
 * Adds a counter reading. Only a changed counter is kept (telemetry arrives
 * slower than the page polls); a counter that went down means the board
 * restarted, so the series starts again from that reading.
 */
export function pushSample(prev: RxSample[], s: RxSample, max = RATE_SAMPLES): RxSample[] {
  const last = prev[prev.length - 1];
  if (last && (s.t <= last.t || s.rx === last.rx)) return prev;
  if (last && s.rx < last.rx) return [s];
  const next = [...prev, s];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Frames per second between consecutive readings. */
export function rxRates(samples: RxSample[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    if (dt > 0) out.push((samples[i].rx - samples[i - 1].rx) / dt);
  }
  return out;
}

/**
 * Rates from the sensor's stored readings. Readings are taken in time order and
 * one at the same or an earlier time is dropped; a counter that went down means
 * the board restarted, so the series starts again there. A repeated counter is
 * kept: the board reported and captured nothing, which is a rate of 0.
 */
export function historyRates(h: RxSample[] | undefined): number[] {
  const sorted = [...(h ?? [])].sort((a, b) => a.t - b.t);
  let series: RxSample[] = [];
  for (const s of sorted) {
    const last = series[series.length - 1];
    if (last && s.t <= last.t) continue;
    if (last && s.rx < last.rx) series = [];
    series.push(s);
  }
  return rxRates(series);
}

/** Rates kept at 0 this many readings in a row (30 s of telemetry) mean the radio is stuck. */
export const NOT_CAPTURING_RATES = 3;

export function notCapturing(rates: number[]): boolean {
  if (rates.length < NOT_CAPTURING_RATES) return false;
  return rates.slice(-NOT_CAPTURING_RATES).every((r) => r === 0);
}

/** Seconds from the first to the last stored reading, or null with fewer than two. */
export function historySpanS(h: RxSample[] | undefined): number | null {
  if (!h || h.length < 2) return null;
  return h[h.length - 1].t - h[0].t;
}

export type ChartStats = { current: number | null; avg: number | null; peak: number | null;
  vsAvgPct: number | null };

export function chartStats(rates: number[]): ChartStats {
  if (!rates.length) return { current: null, avg: null, peak: null, vsAvgPct: null };
  const current = rates[rates.length - 1];
  const avg = rates.reduce((a, v) => a + v, 0) / rates.length;
  const vsAvgPct = avg ? Math.round(((current - avg) / avg) * 100) : null;
  return { current, avg, peak: Math.max(...rates), vsAvgPct };
}

/** A smooth line through every point: Catmull-Rom segments as cubic Béziers. */
export function smoothPath(pts: [number, number][]): string {
  if (pts.length < 2) return "";
  const f = (p: number[]) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  let d = `M${f(pts[0])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1)} ${f(c2)} ${f(p2)}`;
  }
  return d;
}

/** The card's radio line: pinned or hopping, and the dwell. A pin of 0 means unpinned. */
export function radioLine(plan: Board["plan"]): string {
  const head = plan.pin ? `Pinned on ch ${plan.pin}`
    : plan.channels ? `Hopping ch ${plan.channels}` : "Hopping all channels";
  return plan.dwell_ms != null ? `${head} · ${plan.dwell_ms} ms dwell` : head;
}

/** The header subtitle: chip, firmware version and link; the build hash goes in the tooltip. */
export function firmwareHead(b: Pick<Board, "firmware" | "health">): { parts: string[]; title: string } {
  const fw = b.firmware;
  if (!fw) return { parts: ["no boot line yet"], title: "" };
  const link = boardLink(b) === "usb" ? "native USB" : fw.baud ? `UART ${fw.baud} baud` : "UART";
  const parts = [fw.chip ?? "", fw.ver ? `fw ${fw.ver}` : "original firmware", link].filter(Boolean);
  return { parts, title: fw.elf_sha ? `build ${fw.elf_sha}` : "" };
}

/** A crash stays on the card for the board's first day back; a crash loop keeps it up. */
export const RESTART_FLAG_MS = 86_400_000;
const NORMAL_RESETS = new Set(["poweron", "software", "usb", "external", "jtag"]);

/** Why the board last restarted, in words, only when that was abnormal and recent. */
export function resetNote(reason: string | null | undefined, uptimeMs: number | null | undefined): string | null {
  if (reason == null || NORMAL_RESETS.has(reason)) return null;
  if (typeof uptimeMs !== "number" || !(uptimeMs < RESTART_FLAG_MS)) return null;
  if (reason === "panic") return "crash";
  if (reason === "int_wdt" || reason === "task_wdt" || reason === "wdt") return "watchdog (hang)";
  if (reason === "brownout") return "power dip";
  return "unknown cause";
}

/** crit beats warn beats ok; "none" (nothing to judge) counts as ok. */
export function worstLevel(...ls: Level[]): Level {
  if (ls.includes("crit")) return "crit";
  if (ls.includes("warn")) return "warn";
  return "ok";
}

export type SectionLevels = { throughput: Level; link: Level; health: Level };

/** The level each rail section shows by its title. */
export function sectionLevels(b: Board): SectionLevels {
  const h = b.health;
  return {
    throughput: worstLevel(lossLevel(h.loss_pct), notCapturing(historyRates(b.rx_history)) ? "warn" : "ok"),
    link: worstLevel(loadLevel(h.uart_load), loadLevel(h.queue_fill)),
    health: worstLevel(malformedLevel(b.malformed_lines ?? 0),
      resetNote(b.firmware?.reset, h.uptime_ms) != null ? "warn" : "ok"),
  };
}

/** True when the board id already names its band ("sim-2.4GHz"), so the card need not. */
export function bandInName(id: string, band: string | null): boolean {
  if (!band) return false;
  return id.toLowerCase().includes(band.toLowerCase());
}
