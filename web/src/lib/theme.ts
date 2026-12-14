/**
 * Theme registry. The console has two themes, Light and Dark; the palettes live
 * in app/tokens.css under html[data-theme]. Saved ids from the retired skins
 * (Phosphor, Amber, Ice, Nightvision were all dark) resolve to Dark.
 * Author: gurvinny
 */
import { scriptJson } from "@/lib/escape";

export type ThemeId = "light" | "dark";

export interface ThemeMeta {
  id: ThemeId;
  label: string;
}

export const THEMES: ThemeMeta[] = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
];

export const DEFAULT_THEME: ThemeId = "dark";
export const THEME_KEY = "spectre-theme";
export const THEME_EVENT = "spectre-theme";

/** Skin ids saved by 1.0.0-beta builds. */
export const LEGACY_THEME_IDS = ["phosphor", "amber", "ice", "nightvision"] as const;

export function isThemeId(v: string | null): v is ThemeId {
  return !!v && THEMES.some((t) => t.id === v);
}

/**
 * The theme to apply on load: a saved theme wins, a retired skin becomes Dark,
 * and with nothing saved the system preference decides.
 */
export function resolveTheme(saved: string | null, prefersLight: boolean): ThemeId {
  if (isThemeId(saved)) return saved;
  if (saved && (LEGACY_THEME_IDS as readonly string[]).includes(saved)) return "dark";
  return prefersLight ? "light" : DEFAULT_THEME;
}

/** The other theme, for the one-button switcher. */
export function otherTheme(t: ThemeId): ThemeId {
  return t === "light" ? "dark" : "light";
}

/**
 * Inline bootstrap: runs before first paint to avoid a flash. It mirrors
 * resolveTheme() in lib/theme.ts (the unit suite runs both over the same cases)
 * and writes back a migrated legacy id so the next load needs no mapping.
 */
export const themeBootstrap: string = `(function(){var d=document.documentElement;var k=${scriptJson(THEME_KEY)};var def=${scriptJson(DEFAULT_THEME)};try{var t=localStorage.getItem(k);var ok=${scriptJson(THEMES.map((m) => m.id))};var old=${scriptJson(LEGACY_THEME_IDS)};var r;if(ok.indexOf(t)>=0){r=t;}else if(old.indexOf(t)>=0){r='dark';localStorage.setItem(k,r);}else{r=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':def;}d.setAttribute('data-theme',r);}catch(e){d.setAttribute('data-theme',def);}})();`;
