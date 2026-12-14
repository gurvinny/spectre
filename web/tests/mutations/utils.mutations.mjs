// cn(): the type scale's named sizes and tracking must be known to tailwind-merge.
export const TARGET = "src/lib/utils.ts";
export const TESTS = "src/lib/utils.test.ts";
export const MUTATIONS = [
  ["no-sizes", '      text: ["micro", "ui", "title", "kpi"],\n', "", "named type sizes survive a following text colour"],
  ["no-kpi", '"title", "kpi"]', '"title"]', "named type sizes survive a following text colour"],
  ["no-tracking", '      tracking: ["label"],\n', "", "the label tracking survives and replaces other tracking"],
];
