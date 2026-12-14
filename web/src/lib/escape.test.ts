/**
 * HTML escaping for strings that reach an HTML renderer.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeHtml } from "@/lib/escape";

test("a hostile SSID comes out inert", () => {
  assert.equal(escapeHtml("<img src=x onerror=alert(1)>"), "&lt;img src=x onerror=alert(1)&gt;");
  assert.equal(escapeHtml("</b><script>x</script>"), "&lt;/b&gt;&lt;script&gt;x&lt;/script&gt;");
});

test("every markup character is escaped, ampersand first", () => {
  assert.equal(escapeHtml(`a&b<c>d"e'f`), "a&amp;b&lt;c&gt;d&quot;e&#39;f");
  assert.equal(escapeHtml("&lt;"), "&amp;lt;");
  assert.equal(escapeHtml("<<>>"), "&lt;&lt;&gt;&gt;");
});

test("plain text and non-strings pass through as text", () => {
  assert.equal(escapeHtml("Evil Twin: CoffeeShop"), "Evil Twin: CoffeeShop");
  assert.equal(escapeHtml(42), "42");
  assert.equal(escapeHtml(null), "");
  assert.equal(escapeHtml(undefined), "");
});
