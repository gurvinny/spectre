/**
 * Keyboard-shortcut labels per platform. Windows and Linux use Ctrl; only a
 * platform that positively identifies as Apple gets the Command key. An
 * unknown platform falls back to Ctrl.
 */

export interface PlatformHints {
  /** navigator.userAgentData.platform (Chromium), e.g. "macOS", "Windows". */
  uaDataPlatform?: string | null;
  /** navigator.platform (deprecated but universal), e.g. "MacIntel", "Win32". */
  platform?: string | null;
  /** navigator.userAgent. */
  userAgent?: string | null;
}

const APPLE = /^(mac|iphone|ipad|ipod)/i;

export function isApplePlatform(h: PlatformHints): boolean {
  if (h.uaDataPlatform) return /^macos$|^ios$/i.test(h.uaDataPlatform.trim());
  if (h.platform) return APPLE.test(h.platform.trim());
  if (h.userAgent) return /\b(Macintosh|Mac OS X|iPhone|iPad)\b/.test(h.userAgent) && !/Windows/.test(h.userAgent);
  return false;
}

/** The modifier label for the search shortcut. */
export function modKeyLabel(h: PlatformHints): "⌘" | "Ctrl" {
  return isApplePlatform(h) ? "⌘" : "Ctrl";
}
