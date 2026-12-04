// Live frame ticker pacing: batches spread over ticks, bounded lag.
export const TARGET = "src/lib/frameTicker.ts";
export const TESTS = "src/lib/frameTicker.test.ts";
export const MUTATIONS = [
  ["no-guard", "  if (queued <= 0) return 0;", "", "an empty queue releases nothing"],
  ["floor-not-ceil", "  return Math.ceil(queued / spread);", "  return Math.floor(queued / spread);",
   "a batch is spread across SPREAD_TICKS ticks, rounding up"],
  ["release-all", "  return Math.ceil(queued / spread);", "  return queued;",
   "a batch is spread across SPREAD_TICKS ticks, rounding up"],
  ["one-screen-limit", "  const limit = Math.max(screenRows, 1) * 2;", "  const limit = Math.max(screenRows, 1);",
   "the queue keeps the newest two screens of rows, oldest dropped"],
  ["zero-cap-unbounded", "  const limit = Math.max(screenRows, 1) * 2;", "  const limit = screenRows * 2;",
   "the queue keeps the newest two screens of rows, oldest dropped"],
  ["drops-newest", "  return queue.length > limit ? queue.slice(queue.length - limit) : queue;",
   "  return queue.length > limit ? queue.slice(0, limit) : queue;",
   "the queue keeps the newest two screens of rows, oldest dropped"],
  ["off-by-one-cap", "  return queue.length > limit ? queue.slice(queue.length - limit) : queue;",
   "  return queue.length >= limit ? queue.slice(queue.length - limit + 1) : queue;",
   "the queue keeps the newest two screens of rows, oldest dropped"],
];
