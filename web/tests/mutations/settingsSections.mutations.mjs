// Settings menu: hash routing and per-section unsaved-change dots.
export const TARGET = "src/lib/settingsSections.ts";
export const TESTS = "src/lib/settingsSections.test.ts";
export const MUTATIONS = [
  ["assoc-expiry-not-editable", '"client_evidence_min_frames", "assoc_expiry_seconds",', '"client_evidence_min_frames",',
   "every sensor setting belongs to exactly one section"],
  ["hash-kept", '  const id = (hash ?? "").replace(/^#/, "").trim().toLowerCase();', '  const id = (hash ?? "").trim().toLowerCase();',
   "a hash selects its section, case and whitespace ignored"],
  ["case-sensitive", '  const id = (hash ?? "").replace(/^#/, "").trim().toLowerCase();', '  const id = (hash ?? "").replace(/^#/, "").trim();',
   "a hash selects its section, case and whitespace ignored"],
  ["unknown-passthrough", "  return SECTIONS.some((s) => s.id === id) ? id : DEFAULT_SECTION;", "  return id || DEFAULT_SECTION;",
   "an empty or unknown hash falls back to the first section"],
  ["default-last", "export const DEFAULT_SECTION = SECTIONS[0].id;", "export const DEFAULT_SECTION = SECTIONS[SECTIONS.length - 1].id;",
   "an empty or unknown hash falls back to the first section"],
  ["all-dirty", "    if (s.keys.some((k) => saved[k] !== draft[k])) out.add(s.id);", "    out.add(s.id);",
   "only sections with a changed key are dirty"],
  ["every-key", "    if (s.keys.some((k) => saved[k] !== draft[k])) out.add(s.id);", "    if (s.keys.length && s.keys.every((k) => saved[k] !== draft[k])) out.add(s.id);",
   "only sections with a changed key are dirty"],
  ["null-guard", "  if (!saved || !draft) return out;", "  if (!saved && !draft) return out;",
   "only sections with a changed key are dirty"],
  ["menu-drops-section", '{ title: "Data", ids: ["retention", "wazuh"] },', '{ title: "Data", ids: ["retention"] },', "the menu reaches every section once, About at the foot"],
  ["menu-dupes-section", '{ title: "Console", ids: ["appearance", "access"] },', '{ title: "Console", ids: ["appearance", "access", "alerts"] },', "the menu reaches every section once, About at the foot"],
  ["menu-lists-about", '{ title: "Console", ids: ["appearance", "access"] },', '{ title: "Console", ids: ["appearance", "access", "about"] },', "the menu reaches every section once, About at the foot"],
  ["menu-label-typo", 'labels: { detection: "Thresholds" },', 'labels: { detections: "Thresholds" },', "the menu reaches every section once, About at the foot"],
  ["inferred-not-editable", '      "inferred_ap_min_frames", "inferred_ap_window_seconds"],', '      ],',
   "every sensor setting belongs to exactly one section"],
];
