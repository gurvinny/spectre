// Scroll-edge fade: which edges of a list still hide rows.
export const TARGET = "src/lib/scrollFade.ts";
export const TESTS = "src/lib/scrollFade.test.ts";
export const MUTATIONS = [
  ["fits-fades", "  if (!(scrollHeight > clientHeight + EDGE_SLACK)) return { top: false, bottom: false };", "  if (!(scrollHeight > clientHeight)) return { top: false, bottom: false };", "content that fits never fades"],
  ["no-fit-check", "  if (!(scrollHeight > clientHeight + EDGE_SLACK)) return { top: false, bottom: false };", "", "content that fits never fades"],
  ["top-no-slack", "    top: scrollTop > EDGE_SLACK,", "    top: scrollTop > 0,", "at the top only the bottom fades"],
  ["top-inclusive", "    top: scrollTop > EDGE_SLACK,", "    top: scrollTop >= EDGE_SLACK,", "at the top only the bottom fades"],
  ["top-always", "    top: scrollTop > EDGE_SLACK,", "    top: true,", "at the top only the bottom fades"],
  ["top-never", "    top: scrollTop > EDGE_SLACK,", "    top: false,", "in the middle both edges fade"],
  ["bottom-no-slack", "    bottom: scrollTop + clientHeight < scrollHeight - EDGE_SLACK,", "    bottom: scrollTop + clientHeight < scrollHeight,", "at the bottom only the top fades"],
  ["bottom-inclusive", "    bottom: scrollTop + clientHeight < scrollHeight - EDGE_SLACK,", "    bottom: scrollTop + clientHeight <= scrollHeight - EDGE_SLACK,", "at the bottom only the top fades"],
  ["bottom-always", "    bottom: scrollTop + clientHeight < scrollHeight - EDGE_SLACK,", "    bottom: true,", "at the bottom only the top fades"],
  ["bottom-never", "    bottom: scrollTop + clientHeight < scrollHeight - EDGE_SLACK,", "    bottom: false,", "at the top only the bottom fades"],
];
