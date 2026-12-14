// escapeHtml(): sensor strings handed to an HTML renderer (chart tooltips).
export const TARGET = "src/lib/escape.ts";
export const TESTS = "src/lib/escape.test.ts";
export const MUTATIONS = [
  ["no-amp", '  "&": "&amp;",\n', "", "every markup character is escaped, ampersand first"],
  ["no-lt", '  "<": "&lt;",\n', "", "a hostile SSID comes out inert"],
  ["no-gt", '  ">": "&gt;",\n', "", "a hostile SSID comes out inert"],
  ["no-quot", "  '\"': \"&quot;\",\n", "", "every markup character is escaped, ampersand first"],
  ["no-apos", `  "'": "&#39;",\n`, "", "every markup character is escaped, ampersand first"],
  ["first-only", "/[&<>\"']/g", "/[&<>\"']/", "every markup character is escaped, ampersand first"],
  ["class-drops-lt", "/[&<>\"']/g", "/[&>\"']/g", "a hostile SSID comes out inert"],
  ["null-literal", 'String(value ?? "")', "String(value)", "plain text and non-strings pass through as text"],
];
