/**
 * Request sequencer: number each request and apply a response only if it
 * belongs to the newest one, so a slow reply for an old query never lands
 * after a newer one. Author: gurvinny
 */
export interface Sequencer {
  next(): number;
  isLatest(n: number): boolean;
}

export function createSequencer(): Sequencer {
  let latest = 0;
  return {
    next: () => ++latest,
    isLatest: (n) => n > 0 && n === latest,
  };
}
