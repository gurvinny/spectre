/**
 * Pacing for the live frame ticker: how a batch of frames from the socket is
 * spread across ticks, and how far the ticker may fall behind.
 */

/** How often a tick releases queued frames into view, in ms. */
export const TICK_MS = 170;
/** A batch is spread over about this many ticks. */
export const SPREAD_TICKS = 6;

/** How many queued frames one tick releases: at least one, a batch over SPREAD_TICKS. */
export function releaseCount(queued: number, spread = SPREAD_TICKS): number {
  if (queued <= 0) return 0;
  return Math.ceil(queued / spread);
}

/**
 * Drops the oldest queued frames so the ticker never runs more than two
 * screens of rows behind the capture. The queue is oldest first.
 */
export function capQueue<T>(queue: T[], screenRows: number): T[] {
  const limit = Math.max(screenRows, 1) * 2;
  return queue.length > limit ? queue.slice(queue.length - limit) : queue;
}
