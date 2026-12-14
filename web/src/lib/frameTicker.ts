/**
 * Pacing for the live frame ticker. Frames arrive over the socket in batches;
 * the ticker releases them one row at a time, spreading what is queued across
 * the expected time to the next batch. Each row slides in quickly and the list
 * then holds still, so every row can be read; when the capture outruns the
 * reading pace the oldest queued rows are dropped, keeping the list live.
 */

/** Fastest step between rows, in ms: above this rate rows stop being readable. */
export const MIN_STEP_MS = 420;
/** Slowest step between rows, in ms: a quiet airspace still moves. */
export const MAX_STEP_MS = 1400;
/** Assumed gap between socket batches until one has been measured, in ms. */
export const DEFAULT_GAP_MS = 1000;
/** Weight of the newest batch gap in the running estimate. */
export const GAP_WEIGHT = 0.3;
/** Measured gaps are clamped to this range so a stall or a burst cannot skew the estimate. */
export const GAP_RANGE = [100, 5000] as const;

const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Folds one measured batch gap into the running estimate. */
export function smoothGap(prev: number, observed: number, weight = GAP_WEIGHT): number {
  const g = clamp(GAP_RANGE[0], observed, GAP_RANGE[1]);
  return prev + (g - prev) * weight;
}

/**
 * Time until the next row is released: the queue is spread across the
 * expected gap to the next batch, within the readable range.
 */
export function stepMs(gap: number, queued: number): number {
  if (queued <= 0) return MAX_STEP_MS;
  return clamp(MIN_STEP_MS, gap / queued, MAX_STEP_MS);
}

/** Longest a row's slide-in takes, in ms; the rest of the step the list holds still. */
export const SLIDE_MAX_MS = 260;

/** Slide-in time for a step: short, so most of every step is a still, readable list. */
export function slideMs(step: number): number {
  return Math.max(0, Math.min(SLIDE_MAX_MS, step * 0.6));
}

/** Rows that can be shown before the next batch at the reading pace, plus one. */
export function queueLimit(gap: number): number {
  return Math.ceil(Math.max(gap, 0) / MIN_STEP_MS) + 1;
}

/**
 * Drops the oldest queued frames past the limit, so the ticker stays about
 * one batch behind the capture. The queue is oldest first.
 */
export function capQueue<T>(queue: T[], limit: number): T[] {
  const n = Math.max(limit, 1);
  return queue.length > n ? queue.slice(queue.length - n) : queue;
}
