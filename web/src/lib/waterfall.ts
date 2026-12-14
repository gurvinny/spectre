/**
 * Waterfall geometry: which channel columns are drawn, how busy a cell looks,
 * and where the time labels go. Pure, so the drawing component stays thin.
 */

/** 2.4 GHz channels always drawn, so the band's layout never shifts. */
export const CH_24 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13] as const;
/** Seconds per row. */
export const SLICE_SEC = 1;
/** Target row height in CSS px; the row count follows the card height. */
export const ROW_PX = 6;
/** Most rows kept, whatever the card height. */
export const MAX_ROWS = 180;
/** Lowest visible intensity for a cell with any traffic, so one frame still shows. */
export const MIN_LIT = 0.16;

export interface Column {
  ch: number;
  band: "2.4" | "5";
}

/**
 * Columns left to right: every 2.4 GHz channel 1-13, then each 5 GHz channel
 * heard so far in ascending order. A 2.4 GHz channel 14 is shown only if heard.
 */
export function waterfallColumns(seen: Iterable<number>): Column[] {
  const heard = new Set<number>();
  for (const ch of seen) if (Number.isInteger(ch) && ch > 0) heard.add(ch);
  const cols: Column[] = CH_24.map((ch) => ({ ch, band: "2.4" as const }));
  if (heard.has(14)) cols.push({ ch: 14, band: "2.4" });
  for (const ch of [...heard].filter((c) => c > 14).sort((a, b) => a - b)) cols.push({ ch, band: "5" });
  return cols;
}

/** How many rows fit a plot of this height. */
export function rowsFor(plotHeight: number): number {
  return Math.max(1, Math.min(MAX_ROWS, Math.floor(plotHeight / ROW_PX)));
}

/**
 * Cell intensity 0..1 on a log scale against the busiest cell shown, so a
 * quiet channel stays visible next to a saturated one. Zero traffic is 0.
 */
export function intensity(n: number, max: number): number {
  if (!(n > 0)) return 0;
  const top = Math.max(max, n, 1);
  const t = Math.log1p(n) / Math.log1p(top);
  return MIN_LIT + (1 - MIN_LIT) * t;
}

/**
 * Time labels down the left edge: "now" on the newest row, then every
 * `stepSec` seconds while they fit.
 */
export function timeTicks(rows: number, stepSec = 15): { row: number; label: string }[] {
  const out: { row: number; label: string }[] = [{ row: 0, label: "now" }];
  const every = Math.max(1, Math.round(stepSec / SLICE_SEC));
  for (let r = every; r < rows; r += every) out.push({ row: r, label: `-${r * SLICE_SEC} s` });
  return out;
}
