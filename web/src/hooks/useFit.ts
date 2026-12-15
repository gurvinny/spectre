/**
 * How many table rows of a given height fit an element, and the row height that
 * makes them end flush with it. Author: gurvinny
 */
"use client";

import { useElementSize } from "@/hooks/useElementSize";
import { fitCount, stretchRowHeight } from "@/lib/commandCenter";

export function useFit(rowH: number, headerH: number, enabled: boolean, fallback: number) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  // The table head's real height once it has rendered; the estimate until then.
  const head = ref.current?.querySelector("thead")?.getBoundingClientRect().height || headerH;
  const n = enabled ? fitCount(size.height - head, rowH, 1, 60) : fallback;
  // Rows that share the leftover space, so the list ends flush with the panel.
  const fill = enabled ? stretchRowHeight(size.height - head, n, rowH) : rowH;
  return [ref, n, fill] as const;
}
