/**
 * Running frame counter between server updates.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_AHEAD_S, extrapolate, nextShown } from "@/lib/liveCount";

test("counts forward at the live rate", () => {
  assert.equal(extrapolate(1000, 45, 0), 1000);
  assert.equal(extrapolate(1000, 45, 2), 1090);
  assert.equal(extrapolate(1000, 10, 0.55), 1005);
});

test("stops extrapolating after the cap", () => {
  assert.equal(extrapolate(1000, 10, MAX_AHEAD_S), 1000 + 10 * MAX_AHEAD_S);
  assert.equal(extrapolate(1000, 10, MAX_AHEAD_S + 30), 1000 + 10 * MAX_AHEAD_S);
  assert.equal(extrapolate(1000, 10, 9, 3), 1030);
});

test("a bad rate or clock never moves the count", () => {
  assert.equal(extrapolate(500, -5, 3), 500);
  assert.equal(extrapolate(500, Number.NaN, 3), 500);
  assert.equal(extrapolate(500, Number.POSITIVE_INFINITY, 3), 500);
  assert.equal(extrapolate(500, 10, -4), 500);
});

test("the shown count never goes backwards", () => {
  assert.equal(nextShown(1200, 1150), 1200);
  assert.equal(nextShown(1200, 1200), 1200);
  assert.equal(nextShown(1200, 1201), 1201);
});
