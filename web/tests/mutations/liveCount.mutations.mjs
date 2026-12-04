// Running frame counter: rate extrapolation, capped, monotonic.
export const TARGET = "src/lib/liveCount.ts";
export const TESTS = "src/lib/liveCount.test.ts";
export const MUTATIONS = [
  ["no-rate", "  return Math.floor(total + r * dt);", "  return Math.floor(total);", "counts forward at the live rate"],
  ["round-not-floor", "  return Math.floor(total + r * dt);", "  return Math.round(total + r * dt);", "counts forward at the live rate"],
  ["no-cap", "  const dt = Math.min(Math.max(elapsedS, 0), maxAheadS);", "  const dt = Math.max(elapsedS, 0);", "stops extrapolating after the cap"],
  ["negative-time", "  const dt = Math.min(Math.max(elapsedS, 0), maxAheadS);", "  const dt = Math.min(elapsedS, maxAheadS);", "a bad rate or clock never moves the count"],
  ["negative-rate", "  const r = Number.isFinite(rate) && rate > 0 ? rate : 0;", "  const r = Number.isFinite(rate) ? rate : 0;", "a bad rate or clock never moves the count"],
  ["infinite-rate", "  const r = Number.isFinite(rate) && rate > 0 ? rate : 0;", "  const r = rate > 0 ? rate : 0;", "a bad rate or clock never moves the count"],
  ["goes-backwards", "  return estimate > shown ? estimate : shown;", "  return estimate;", "the shown count never goes backwards"],
  ["stuck", "  return estimate > shown ? estimate : shown;", "  return shown;", "the shown count never goes backwards"],
];
