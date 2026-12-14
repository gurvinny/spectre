/**
 * Keeps items that just left a list around for a short exit, flagged as
 * leaving, so they can fade out instead of vanishing. An item that returns
 * before its exit ends is restored at once.
 */
"use client";

import { useEffect, useRef, useState } from "react";

export type Present<T> = T & { leaving?: boolean };

export function usePresence<T extends { id: string }>(items: T[], exitMs: number, enabled = true): Present<T>[] {
  const prev = useRef<Map<string, T>>(new Map());
  const [leaving, setLeaving] = useState<Map<string, T>>(new Map());
  // Exit timers outlive list updates (data refreshes faster than an exit runs).
  const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const now = new Map(items.map((i) => [i.id, i] as const));
    const gone: T[] = [];
    if (enabled) for (const [id, item] of prev.current) if (!now.has(id)) gone.push(item);
    prev.current = now;
    setLeaving((cur) => {
      const next = new Map(cur);
      let changed = false;
      for (const id of cur.keys()) if (now.has(id)) { next.delete(id); changed = true; }
      for (const g of gone) { next.set(g.id, g); changed = true; }
      return changed ? next : cur;
    });
    if (!gone.length) return;
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      setLeaving((cur) => {
        const next = new Map(cur);
        for (const g of gone) if (next.get(g.id) === g) next.delete(g.id);
        return next;
      });
    }, exitMs);
    timers.current.add(timer);
  }, [items, exitMs, enabled]);

  const out: Present<T>[] = [...items];
  for (const [id, item] of leaving) if (!items.some((i) => i.id === id)) out.push({ ...item, leaving: true });
  return out;
}
