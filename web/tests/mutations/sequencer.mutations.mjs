// Request sequencer: replies apply newest-first per path; a slow link is not starved.
export const TARGET = "src/lib/sequencer.ts";
export const TESTS = "src/lib/sequencer.test.ts";
export const MUTATIONS = [
  ["path-change-ignored", "      pathStart = latest + 1;\n", "", "a reply asked before a path change is dropped"],
  ["path-start-off-by-one", "      pathStart = latest + 1;", "      pathStart = latest;", "a reply asked before a path change is dropped"],
  ["older-same-path-applied", "if (n < pathStart || n <= applied) return false;", "if (n < pathStart) return false;",
   "out of order on the same path keeps the newest"],
  ["applied-not-recorded", "      applied = n;\n", "", "a reply is accepted once"],
  ["latest-only-starves", "if (n < pathStart || n <= applied) return false;", "if (n < pathStart || n !== latest) return false;",
   "same-path replies are never starved by a newer tick"],
  ["shared-counter", "export function createSequencer(): Sequencer {\n  let latest = 0;",
   "let latest = 0;\nexport function createSequencer(): Sequencer {", "sequencers are independent"],
];
