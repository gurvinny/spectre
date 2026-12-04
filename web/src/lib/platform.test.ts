/**
 * Shortcut labels per platform.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isApplePlatform, modKeyLabel } from "@/lib/platform";

test("unknown platform defaults to Ctrl", () => {
  assert.equal(modKeyLabel({}), "Ctrl");
  assert.equal(modKeyLabel({ uaDataPlatform: "", platform: "", userAgent: "" }), "Ctrl");
});

test("Windows and Linux use Ctrl", () => {
  assert.equal(modKeyLabel({ uaDataPlatform: "Windows" }), "Ctrl");
  assert.equal(modKeyLabel({ platform: "Win32" }), "Ctrl");
  assert.equal(modKeyLabel({ platform: "Linux x86_64" }), "Ctrl");
  assert.equal(modKeyLabel({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" }), "Ctrl");
});

test("Apple platforms use the Command key", () => {
  assert.equal(modKeyLabel({ uaDataPlatform: "macOS" }), "⌘");
  assert.equal(modKeyLabel({ uaDataPlatform: " macOS " }), "⌘");
  assert.equal(modKeyLabel({ platform: "MacIntel" }), "⌘");
  assert.equal(modKeyLabel({ platform: "iPad" }), "⌘");
  assert.equal(modKeyLabel({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)" }), "⌘");
});

test("the most specific hint wins", () => {
  // userAgentData says Windows even if an older field looks Apple.
  assert.equal(isApplePlatform({ uaDataPlatform: "Windows", platform: "MacIntel" }), false);
  assert.equal(isApplePlatform({ uaDataPlatform: "macOS", platform: "Win32" }), true);
  assert.equal(isApplePlatform({ platform: "Win32", userAgent: "Macintosh" }), false);
  // "macOS-like" strings that are not exactly macOS do not count.
  assert.equal(isApplePlatform({ uaDataPlatform: "Chrome OS" }), false);
  // A UA that names both is not trusted as Apple.
  assert.equal(isApplePlatform({ userAgent: "Windows ... Mac OS X" }), false);
});
