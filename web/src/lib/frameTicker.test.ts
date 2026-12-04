/**
 * Live frame ticker pacing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { SPREAD_TICKS, capQueue, releaseCount } from "@/lib/frameTicker";

test("an empty queue releases nothing", () => {
  assert.equal(releaseCount(0), 0);
  assert.equal(releaseCount(-3), 0);
});

test("a small queue still releases one frame per tick", () => {
  assert.equal(releaseCount(1), 1);
  assert.equal(releaseCount(SPREAD_TICKS - 1), 1);
});

test("a batch is spread across SPREAD_TICKS ticks, rounding up", () => {
  assert.equal(releaseCount(SPREAD_TICKS), 1);
  assert.equal(releaseCount(SPREAD_TICKS + 1), 2);
  assert.equal(releaseCount(60, 6), 10);
  assert.equal(releaseCount(61, 6), 11);
});

test("the queue keeps the newest two screens of rows, oldest dropped", () => {
  const q = Array.from({ length: 30 }, (_, i) => i);
  assert.deepEqual(capQueue(q, 10), q.slice(10));
  assert.deepEqual(capQueue(q, 15), q);
  assert.deepEqual(capQueue(q, 0), [28, 29]);
  const short = [1, 2];
  assert.equal(capQueue(short, 10), short);
});
