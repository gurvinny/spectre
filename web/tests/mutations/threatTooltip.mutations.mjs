// Threat timeline tooltip: ECharts renders it as HTML, so every field is escaped.
export const TARGET = "src/lib/threatTooltip.ts";
export const TESTS = "src/lib/threatTooltip.test.ts";
export const MUTATIONS = [
  ["raw-title", "<b>${escapeHtml(t.title)}</b>", "<b>${t.title}</b>", "a hostile title cannot add markup"],
  ["raw-severity", "${escapeHtml(t.severity.toUpperCase())}", "${t.severity.toUpperCase()}", "hostile rule, severity and clock cannot add markup"],
  ["raw-rule", "${escapeHtml(t.rule)}", "${t.rule}", "hostile rule, severity and clock cannot add markup"],
  ["raw-clock", "${escapeHtml(clock)}", "${clock}", "hostile rule, severity and clock cannot add markup"],
  ["no-upper", "t.severity.toUpperCase()", "t.severity", "tooltip shows title, severity, rule and time"],
];
