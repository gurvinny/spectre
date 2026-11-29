// Theme resolution and the pre-hydration bootstrap that must agree with it.
export const TARGET = "src/lib/theme.ts";
export const TESTS = "src/lib/theme.test.ts";
export const MUTATIONS = [
  ["legacy-follows-system", '  if (saved && (LEGACY_THEME_IDS as readonly string[]).includes(saved)) return "dark";', "",
   "every retired skin resolves to dark, whatever the system says"],
  ["system-ignored", '  return prefersLight ? "light" : DEFAULT_THEME;', "  return DEFAULT_THEME;",
   "nothing or garbage saved follows the system preference"],
  ["saved-ignored", "  if (isThemeId(saved)) return saved;", "",
   "a saved theme wins over the system preference"],
  ["bootstrap-legacy-light", "else if(old.indexOf(t)>=0){r='dark';", "else if(old.indexOf(t)>=0){r='light';",
   "the bootstrap script agrees with resolveTheme on every case"],
  ["bootstrap-no-writeback", "r='dark';localStorage.setItem('${THEME_KEY}',r);", "r='dark';",
   "the bootstrap rewrites a retired skin to dark in storage"],
  ["bootstrap-ignores-system", "?'light':'${DEFAULT_THEME}'", "?'${DEFAULT_THEME}':'${DEFAULT_THEME}'",
   "the bootstrap script agrees with resolveTheme on every case"],
  ["toggle-stuck", '  return t === "light" ? "dark" : "light";', '  return "dark";',
   "only light and dark are theme ids"],
];
