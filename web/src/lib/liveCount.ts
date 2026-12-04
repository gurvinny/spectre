/**
 * A running counter between server updates: the last known total plus the
 * live rate times the time since, capped so a stalled feed cannot run away,
 * and never shown going backwards.
 */

/** Longest stretch the counter extrapolates past the last server total, in seconds. */
export const MAX_AHEAD_S = 6;

export function extrapolate(total: number, rate: number, elapsedS: number, maxAheadS = MAX_AHEAD_S): number {
  const r = Number.isFinite(rate) && rate > 0 ? rate : 0;
  const dt = Math.min(Math.max(elapsedS, 0), maxAheadS);
  return Math.floor(total + r * dt);
}

/** The next value to show: the estimate, but never below what is already shown. */
export function nextShown(shown: number, estimate: number): number {
  return estimate > shown ? estimate : shown;
}
