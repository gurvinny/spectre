/**
 * Class merging keeps the type scale's named sizes next to colours.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cn } from "@/lib/utils";

test("named type sizes survive a following text colour", () => {
  for (const size of ["text-micro", "text-ui", "text-title", "text-kpi"]) {
    assert.ok(cn(size, "text-muted").split(" ").includes(size), size);
  }
});

test("a later size still replaces an earlier one", () => {
  assert.equal(cn("text-micro", "text-sm"), "text-sm");
  assert.equal(cn("text-xs", "text-title"), "text-title");
});

test("the label tracking survives and replaces other tracking", () => {
  assert.ok(cn("tracking-label", "text-muted").includes("tracking-label"));
  assert.equal(cn("tracking-wide", "tracking-label"), "tracking-label");
});
