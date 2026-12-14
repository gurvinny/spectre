/**
 * Which edges of a scroll box still hide content. A list that ends on a half
 * row reads as clipped; fading the edge that has more behind it reads as
 * "keeps going" instead.
 */

/** Pixels of slack before an edge counts as reached (subpixel scroll offsets). */
export const EDGE_SLACK = 2;

export interface FadeEdges {
  top: boolean;
  bottom: boolean;
}

export function fadeEdges(scrollTop: number, scrollHeight: number, clientHeight: number): FadeEdges {
  if (!(scrollHeight > clientHeight + EDGE_SLACK)) return { top: false, bottom: false };
  return {
    top: scrollTop > EDGE_SLACK,
    bottom: scrollTop + clientHeight < scrollHeight - EDGE_SLACK,
  };
}
