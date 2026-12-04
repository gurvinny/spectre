/**
 * Rolls a server total forward at the live rate between updates, so a count
 * polled every few seconds reads as a running counter. Snaps to the server
 * total when motion is reduced.
 */
"use client";

import { useEffect, useRef, useState } from "react";
import { extrapolate, nextShown } from "@/lib/liveCount";

const TICK_MS = 100;

export function useLiveCount(total: number, rate: number): number {
  const [shown, setShown] = useState(total);
  const anchor = useRef({ total, at: 0 });

  useEffect(() => {
    anchor.current = { total, at: performance.now() };
    setShown((s) => nextShown(s, total));
  }, [total]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => {
      const { total: t, at } = anchor.current;
      const est = extrapolate(t, rate, (performance.now() - at) / 1000);
      setShown((s) => nextShown(s, est));
    }, TICK_MS);
    return () => clearInterval(id);
  }, [rate]);

  return shown;
}
