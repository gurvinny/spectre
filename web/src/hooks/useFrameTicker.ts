/**
 * Turns the batched live feed into a ticker: frames that arrive together over
 * the socket are released into view a few at a time, so the table moves like a
 * capture in progress instead of jumping once per batch. Every frame gets a
 * stable key, so rows already on screen are kept and only new ones animate.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import type { Frame } from "@/lib/types";
import { TICK_MS, capQueue, releaseCount } from "@/lib/frameTicker";

export interface TickFrame extends Frame {
  /** Stable per-frame key for the lifetime of the page. */
  seq: number;
}

export { TICK_MS };

const ids = new WeakMap<Frame, number>();
let nextSeq = 1;
function seqOf(f: Frame): number {
  let s = ids.get(f);
  if (s === undefined) {
    s = nextSeq++;
    ids.set(f, s);
  }
  return s;
}

/**
 * @param frames newest-first live frames
 * @param cap    rows kept on screen
 * @param animate false releases everything at once (reduced motion)
 */
export function useFrameTicker(frames: Frame[], cap: number, animate: boolean) {
  const [shown, setShown] = useState<TickFrame[]>([]);
  const seen = useRef<Set<number>>(new Set());
  const queue = useRef<TickFrame[]>([]); // oldest first

  // Queue every frame not seen before, oldest first.
  useEffect(() => {
    const fresh: TickFrame[] = [];
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      const seq = seqOf(f);
      if (seen.current.has(seq)) continue;
      seen.current.add(seq);
      fresh.push({ ...f, seq });
    }
    if (!fresh.length) return;
    queue.current = capQueue([...queue.current, ...fresh], cap);
    if (seen.current.size > 5000) {
      seen.current = new Set(frames.map(seqOf));
    }
    if (!animate) {
      const all = queue.current.splice(0).reverse();
      setShown((prev) => [...all, ...prev].slice(0, cap));
    }
  }, [frames, cap, animate]);

  useEffect(() => {
    if (!animate) return;
    const id = setInterval(() => {
      const n = releaseCount(queue.current.length);
      if (!n) return;
      const out = queue.current.splice(0, n).reverse();
      setShown((prev) => [...out, ...prev].slice(0, cap));
    }, TICK_MS);
    return () => clearInterval(id);
  }, [animate, cap]);

  // A smaller cap trims at once rather than on the next tick.
  useEffect(() => {
    setShown((prev) => (prev.length > cap ? prev.slice(0, cap) : prev));
  }, [cap]);

  return shown;
}
