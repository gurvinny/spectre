/**
 * Waterfall geometry.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CH_24, MAX_ROWS, MIN_LIT, ROW_PX, intensity, rowsFor, timeTicks, waterfallColumns } from "@/lib/waterfall";

test("2.4 GHz channels 1-13 are always drawn, in order", () => {
  const cols = waterfallColumns([]);
  assert.deepEqual(cols.map((c) => c.ch), [...CH_24]);
  assert.ok(cols.every((c) => c.band === "2.4"));
});

test("5 GHz channels appear once heard, ascending, after 2.4 GHz", () => {
  const cols = waterfallColumns([149, 36, 6, 36, 100]);
  assert.deepEqual(cols.slice(13).map((c) => c.ch), [36, 100, 149]);
  assert.ok(cols.slice(13).every((c) => c.band === "5"));
  assert.equal(cols.length, 16);
});

test("channel 14 is drawn only when heard, inside the 2.4 GHz block", () => {
  assert.equal(waterfallColumns([1]).some((c) => c.ch === 14), false);
  const cols = waterfallColumns([14, 36]);
  assert.deepEqual(cols.slice(12, 15).map((c) => [c.ch, c.band]), [[13, "2.4"], [14, "2.4"], [36, "5"]]);
});

test("junk channel numbers are ignored", () => {
  assert.equal(waterfallColumns([0, -3, 2.5, NaN, 36.5, Infinity]).length, 13);
});

test("the row count follows the card height within limits", () => {
  assert.equal(rowsFor(ROW_PX * 40), 40);
  assert.equal(rowsFor(ROW_PX * 40 + ROW_PX - 1), 40);
  assert.equal(rowsFor(0), 1);
  assert.equal(rowsFor(ROW_PX * (MAX_ROWS + 50)), MAX_ROWS);
});

test("no traffic is dark and any traffic is visible", () => {
  assert.equal(intensity(0, 50), 0);
  assert.equal(intensity(-1, 50), 0);
  assert.equal(intensity(NaN, 50), 0);
  assert.ok(intensity(1, 1000) >= MIN_LIT);
});

test("the busiest cell is full intensity and the scale is logarithmic", () => {
  assert.equal(intensity(50, 50), 1);
  assert.equal(intensity(80, 50), 1);
  const mid = intensity(7, 63); // log1p(7) / log1p(63) = 0.5
  assert.ok(Math.abs(mid - (MIN_LIT + (1 - MIN_LIT) * 0.5)) < 1e-9);
  assert.ok(intensity(10, 100) < intensity(20, 100));
});

test("time labels start at now and step every 15 rows while they fit", () => {
  assert.deepEqual(timeTicks(46), [
    { row: 0, label: "now" }, { row: 15, label: "-15 s" }, { row: 30, label: "-30 s" }, { row: 45, label: "-45 s" },
  ]);
  assert.deepEqual(timeTicks(45).map((t) => t.row), [0, 15, 30]);
  assert.deepEqual(timeTicks(1), [{ row: 0, label: "now" }]);
  assert.deepEqual(timeTicks(25, 10).map((t) => t.label), ["now", "-10 s", "-20 s"]);
});
