/** Mark a scroll box's edges that still hide content, for the CSS fade mask. */
"use client";

import { useEffect, useRef } from "react";
import { fadeEdges } from "@/lib/scrollFade";

/** `bottom` keeps the top edge crisp, for tables with a sticky header row. */
export type FadeMode = boolean | "bottom";

export function useScrollFade<T extends HTMLElement>(mode: FadeMode = true) {
  const enabled = mode !== false;
  const topToo = mode === true;
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const update = () => {
      const e = fadeEdges(el.scrollTop, el.scrollHeight, el.clientHeight);
      el.toggleAttribute("data-fade-top", topToo && e.top);
      el.toggleAttribute("data-fade-bottom", e.bottom);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    // Rows arrive after mount (polls, the live stream): watch the content too.
    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true, subtree: true });
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
      mo.disconnect();
      el.removeAttribute("data-fade-top");
      el.removeAttribute("data-fade-bottom");
    };
  }, [enabled, topToo]);
  return ref;
}
