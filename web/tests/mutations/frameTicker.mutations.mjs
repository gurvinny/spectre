// Live frame ticker pacing: readable steps, slide then hold, bounded lag.
export const TARGET = "src/lib/frameTicker.ts";
export const TESTS = "src/lib/frameTicker.test.ts";
const SPREAD = "the queue is spread across the gap to the next batch";
const RANGE = "a step never runs faster than readable or slower than the floor";
const SMOOTH = "the batch gap estimate moves part way toward each measurement";
const CLAMP = "a stall or a burst is clamped before it reaches the estimate";
const SLIDE = "a row slides in quickly and the list holds still for the rest of the step";
const LIMIT = "the queue holds about one batch at the reading pace";
const CAP = "capping keeps the newest rows and drops the oldest";
export const MUTATIONS = [
  ["empty-fast", "  if (queued <= 0) return MAX_STEP_MS;", "  if (queued <= 0) return MIN_STEP_MS;", "an empty queue waits the longest step"],
  ["no-empty-guard", "  if (queued <= 0) return MAX_STEP_MS;\n", "", "an empty queue waits the longest step"],
  ["step-not-spread", "  return clamp(MIN_STEP_MS, gap / queued, MAX_STEP_MS);", "  return clamp(MIN_STEP_MS, gap, MAX_STEP_MS);", SPREAD],
  ["no-min-step", "  return clamp(MIN_STEP_MS, gap / queued, MAX_STEP_MS);", "  return clamp(0, gap / queued, MAX_STEP_MS);", RANGE],
  ["no-max-step", "  return clamp(MIN_STEP_MS, gap / queued, MAX_STEP_MS);", "  return clamp(MIN_STEP_MS, gap / queued, Infinity);", RANGE],
  ["gap-jumps", "  return prev + (g - prev) * weight;", "  return g;", SMOOTH],
  ["gap-sticks", "  return prev + (g - prev) * weight;", "  return prev;", SMOOTH],
  ["gap-unclamped", "  const g = clamp(GAP_RANGE[0], observed, GAP_RANGE[1]);", "  const g = observed;", CLAMP],
  ["slide-whole-step", "  return Math.max(0, Math.min(SLIDE_MAX_MS, step * 0.6));", "  return Math.max(0, step);", SLIDE],
  ["slide-uncapped", "  return Math.max(0, Math.min(SLIDE_MAX_MS, step * 0.6));", "  return Math.max(0, step * 0.6);", SLIDE],
  ["slide-negative", "  return Math.max(0, Math.min(SLIDE_MAX_MS, step * 0.6));", "  return Math.min(SLIDE_MAX_MS, step * 0.6);", SLIDE],
  ["limit-floor", "  return Math.ceil(Math.max(gap, 0) / MIN_STEP_MS) + 1;", "  return Math.floor(Math.max(gap, 0) / MIN_STEP_MS) + 1;", LIMIT],
  ["limit-no-spare", "  return Math.ceil(Math.max(gap, 0) / MIN_STEP_MS) + 1;", "  return Math.ceil(Math.max(gap, 0) / MIN_STEP_MS);", LIMIT],
  ["limit-negative", "  return Math.ceil(Math.max(gap, 0) / MIN_STEP_MS) + 1;", "  return Math.ceil(gap / MIN_STEP_MS) + 1;", LIMIT],
  ["cap-zero-empty", "  const n = Math.max(limit, 1);", "  const n = limit;", CAP],
  ["drops-newest", "  return queue.length > n ? queue.slice(queue.length - n) : queue;", "  return queue.length > n ? queue.slice(0, n) : queue;", CAP],
  ["cap-off-by-one", "  return queue.length > n ? queue.slice(queue.length - n) : queue;", "  return queue.length >= n ? queue.slice(queue.length - n + 1) : queue;", CAP],
];
