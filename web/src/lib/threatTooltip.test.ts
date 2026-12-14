/**
 * Threat tooltip HTML: structure kept, every data field inert.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { threatTooltipHtml } from "@/lib/threatTooltip";

const XSS = "<img src=x onerror=alert(1)>";

test("tooltip shows title, severity, rule and time", () => {
  assert.equal(
    threatTooltipHtml({ title: "Evil twin: Cafe", severity: "high", rule: "evil_twin" }, "12:01:02"),
    "<b>Evil twin: Cafe</b><br/>HIGH · evil_twin<br/>12:01:02",
  );
});

test("a hostile title cannot add markup", () => {
  const html = threatTooltipHtml({ title: `Evil twin: ${XSS}`, severity: "high", rule: "evil_twin" }, "x");
  assert.ok(!html.includes("<img"), html);
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"), html);
});

test("hostile rule, severity and clock cannot add markup", () => {
  const html = threatTooltipHtml({ title: "t", severity: XSS, rule: XSS }, XSS);
  assert.equal((html.match(/<img/gi) ?? []).length, 0, html);
  assert.equal((html.match(/&lt;IMG/g) ?? []).length, 1, html);
  assert.equal((html.match(/&lt;img/g) ?? []).length, 2, html);
});
