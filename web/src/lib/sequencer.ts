/**
 * Request sequencer. Each request takes a number; a reply is applied only if it
 * is newer than the last reply applied and was asked after the latest path
 * change. A slow reply for an old search therefore never lands after a newer
 * one, while on one path a round trip longer than the poll interval still gets
 * every reply, in order, instead of each being overtaken by the next tick.
 * Author: gurvinny
 */
export interface Sequencer {
  next(): number;
  /** The path changed: replies to anything asked before now are stale. */
  newPath(): void;
  /** True (and recorded) if reply `n` should be applied. */
  accept(n: number): boolean;
}

export function createSequencer(): Sequencer {
  let latest = 0;
  let pathStart = 1;
  let applied = 0;
  return {
    next: () => ++latest,
    newPath: () => {
      pathStart = latest + 1;
    },
    accept: (n) => {
      if (n < pathStart || n <= applied) return false;
      applied = n;
      return true;
    },
  };
}
