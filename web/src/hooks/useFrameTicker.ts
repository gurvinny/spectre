/**
 * Turns the batched live feed into a ticker: frames that arrive together over
 * the socket are released into view one row at a time, at a readable pace
 * spread across the gap to the next batch, so the table moves like a capture
 * in progress instead of jumping once per batch. Every frame gets a stable key, so rows
 * already on screen are kept and only new ones animate.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import type { Frame } from "@/lib/types";
import { DEFAULT_GAP_MS, MIN_STEP_MS, capQueue, queueLimit, smoothGap, stepMs } from "@/lib/frameTicker";

export interface TickFrame extends Frame {
  /** Stable per-frame key for the lifetime of the page. */
  seq: number;
}

export interface Ticker {
  /** Rows on screen, newest first. */
  rows: TickFrame[];
  /** How long the newest row's slide should take, in ms (the time to the next row). */
  step: number;
  /** The newest row started from a still list. */
  fromRest: boolean;
  /** No row is queued behind the newest one. */
  last: boolean;
}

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
export function useFrameTicker(frames: Frame[], cap: number, animate: boolean): Ticker {
  const [state, setState] = useState<Ticker>({ rows: [], step: MIN_STEP_MS, fromRest: true, last: true });
  const seen = useRef<Set<number>>(new Set());
  const queue = useRef<TickFrame[]>([]); // oldest first
  const gap = useRef(DEFAULT_GAP_MS);
  const lastBatch = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resting = useRef(true);
  const capRef = useRef(cap);
  const pumpRef = useRef<() => void>(() => {});

  useEffect(() => {
    capRef.current = cap;
    pumpRef.current = () => {
      timer.current = null;
      const next = queue.current.shift();
      if (!next) {
        resting.current = true;
        return;
      }
      const step = stepMs(gap.current, queue.current.length + 1);
      const last = queue.current.length === 0;
      const fromRest = resting.current;
      resting.current = false;
      setState((s) => ({ rows: [next, ...s.rows].slice(0, capRef.current), step, fromRest, last }));
      timer.current = setTimeout(() => pumpRef.current(), step);
    };
  }, [cap]);

  // Queue every frame not seen before, oldest first, and time the batch.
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
    const now = performance.now();
    if (lastBatch.current != null) gap.current = smoothGap(gap.current, now - lastBatch.current);
    lastBatch.current = now;
    queue.current = animate
      ? capQueue([...queue.current, ...fresh], queueLimit(gap.current))
      : capQueue([...queue.current, ...fresh], cap);
    if (seen.current.size > 5000) {
      seen.current = new Set(frames.map(seqOf));
    }
    if (!animate) {
      const all = queue.current.splice(0).reverse();
      setState((s) => ({ rows: [...all, ...s.rows].slice(0, cap), step: 0, fromRest: true, last: true }));
    } else if (timer.current == null) {
      pumpRef.current();
    }
  }, [frames, cap, animate]);

  useEffect(() => {
    if (animate) return;
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
    resting.current = true;
  }, [animate]);

  useEffect(() => () => {
    if (timer.current != null) clearTimeout(timer.current);
  }, []);

  // A smaller cap trims at once rather than on the next row.
  useEffect(() => {
    setState((s) => (s.rows.length > cap ? { ...s, rows: s.rows.slice(0, cap) } : s));
  }, [cap]);

  return state;
}
