// Search shortcut label: Ctrl unless the platform is positively Apple.
export const TARGET = "src/lib/platform.ts";
export const TESTS = "src/lib/platform.test.ts";
export const MUTATIONS = [
  ["default-mac", "  return false;\n}", "  return true;\n}", "unknown platform defaults to Ctrl"],
  ["uadata-untrimmed", '  if (h.uaDataPlatform) return /^macos$|^ios$/i.test(h.uaDataPlatform.trim());',
   '  if (h.uaDataPlatform) return /^macos$|^ios$/i.test(h.uaDataPlatform);', "Apple platforms use the Command key"],
  ["uadata-ignored", '  if (h.uaDataPlatform) return /^macos$|^ios$/i.test(h.uaDataPlatform.trim());', "",
   "the most specific hint wins"],
  ["platform-ignored", "  if (h.platform) return APPLE.test(h.platform.trim());", "", "the most specific hint wins"],
  ["ua-windows-ignored", "  if (h.userAgent) return /\\b(Macintosh|Mac OS X|iPhone|iPad)\\b/.test(h.userAgent) && !/Windows/.test(h.userAgent);",
   "  if (h.userAgent) return /\\b(Macintosh|Mac OS X|iPhone|iPad)\\b/.test(h.userAgent);", "the most specific hint wins"],
  ["ua-ignored", "  if (h.userAgent) return /\\b(Macintosh|Mac OS X|iPhone|iPad)\\b/.test(h.userAgent) && !/Windows/.test(h.userAgent);", "",
   "Apple platforms use the Command key"],
  ["labels-swapped", '  return isApplePlatform(h) ? "⌘" : "Ctrl";', '  return isApplePlatform(h) ? "Ctrl" : "⌘";', "Windows and Linux use Ctrl"],
];
