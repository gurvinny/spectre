/**
 * Theme resolution: the saved/legacy/system rules, and the pre-hydration
 * bootstrap string agreeing with them case for case.
 * Author: gurvinny
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LEGACY_THEME_IDS, THEME_KEY, isThemeId, otherTheme, resolveTheme, themeBootstrap,
} from "@/lib/theme";

test("a saved theme wins over the system preference", () => {
  assert.equal(resolveTheme("light", false), "light");
  assert.equal(resolveTheme("dark", true), "dark");
});

test("every retired skin resolves to dark, whatever the system says", () => {
  for (const id of LEGACY_THEME_IDS) assert.equal(resolveTheme(id, true), "dark");
});

test("nothing or garbage saved follows the system preference", () => {
  assert.equal(resolveTheme(null, true), "light");
  assert.equal(resolveTheme(null, false), "dark");
  assert.equal(resolveTheme("dark-oled", true), "light");
  assert.equal(resolveTheme("", false), "dark");
});

test("only light and dark are theme ids", () => {
  assert.ok(isThemeId("light") && isThemeId("dark"));
  assert.ok(!isThemeId("phosphor") && !isThemeId(null));
  assert.equal(otherTheme("light"), "dark");
  assert.equal(otherTheme("dark"), "light");
});

/** Run the inline script against a fake document and storage. */
function runBootstrap(saved: string | null, prefersLight: boolean, storageThrows = false) {
  const store = new Map<string, string>();
  if (saved !== null) store.set(THEME_KEY, saved);
  let applied: string | null = null;
  const env = {
    document: { documentElement: { setAttribute: (_: string, v: string) => { applied = v; } } },
    localStorage: {
      getItem: (k: string) => { if (storageThrows) throw new Error("denied"); return store.get(k) ?? null; },
      setItem: (k: string, v: string) => { store.set(k, v); },
    },
    window: { matchMedia: (q: string) => ({ matches: prefersLight && q.includes("light") }) },
  };
  new Function("document", "localStorage", "window", themeBootstrap)(env.document, env.localStorage, env.window);
  return { applied, stored: store.get(THEME_KEY) ?? null };
}

test("the bootstrap script agrees with resolveTheme on every case", () => {
  const saves: (string | null)[] = [null, "", "light", "dark", "dark-oled", ...LEGACY_THEME_IDS];
  for (const saved of saves) {
    for (const prefersLight of [true, false]) {
      assert.equal(runBootstrap(saved, prefersLight).applied, resolveTheme(saved, prefersLight),
        `saved=${saved} prefersLight=${prefersLight}`);
    }
  }
});

test("the bootstrap rewrites a retired skin to dark in storage", () => {
  assert.equal(runBootstrap("amber", true).stored, "dark");
  assert.equal(runBootstrap("light", false).stored, "light");
});

test("blocked storage still applies a theme", () => {
  assert.equal(runBootstrap(null, false, true).applied, "dark");
});
