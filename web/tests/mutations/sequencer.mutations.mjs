// Request sequencer: only the newest request's response may be applied.
export const TARGET = "src/lib/sequencer.ts";
export const TESTS = "src/lib/sequencer.test.ts";
export const MUTATIONS = [
  ["always-latest", "isLatest: (n) => n > 0 && n === latest,", "isLatest: (n) => n > 0,", "sequencer drops stale responses"],
  ["zero-is-latest", "isLatest: (n) => n > 0 && n === latest,", "isLatest: (n) => n === latest,",
   "nothing is latest before the first request"],
  ["shared-counter", "export function createSequencer(): Sequencer {\n  let latest = 0;",
   "let latest = 0;\nexport function createSequencer(): Sequencer {", "sequencers are independent"],
];
