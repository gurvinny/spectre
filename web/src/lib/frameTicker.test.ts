/**
 * Live frame ticker pacing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GAP_RANGE, GAP_WEIGHT, MAX_STEP_MS, MIN_STEP_MS, SLIDE_MAX_MS, capQueue, queueLimit, slideMs, smoothGap, stepMs,
} from "@/lib/frameTicker";

test("the queue is spread across the gap to the next batch", () => {
  assert.equal(stepMs(2000, 4), 500);
  assert.equal(stepMs(1800, 3), 600);
});

test("a step never runs faster than readable or slower than the floor", () => {
  assert.equal(stepMs(1000, 50), MIN_STEP_MS);
  assert.equal(stepMs(10_000, 1), MAX_STEP_MS);
  assert.equal(stepMs(MIN_STEP_MS * 2, 2), MIN_STEP_MS);
  assert.equal(stepMs(MIN_STEP_MS * 2 - 2, 2), MIN_STEP_MS);
  assert.equal(stepMs(MAX_STEP_MS + 2, 1), MAX_STEP_MS);
});

test("an empty queue waits the longest step", () => {
  assert.equal(stepMs(1000, 0), MAX_STEP_MS);
  assert.equal(stepMs(1000, -2), MAX_STEP_MS);
});

test("the batch gap estimate moves part way toward each measurement", () => {
  assert.equal(smoothGap(1000, 2000), 1000 + 1000 * GAP_WEIGHT);
  assert.equal(smoothGap(1000, 500), 1000 - 500 * GAP_WEIGHT);
  assert.equal(smoothGap(1000, 1000), 1000);
  assert.equal(smoothGap(1000, 2000, 1), 2000);
});

test("a stall or a burst is clamped before it reaches the estimate", () => {
  assert.equal(smoothGap(1000, 60_000, 1), GAP_RANGE[1]);
  assert.equal(smoothGap(1000, 1, 1), GAP_RANGE[0]);
});

test("a row slides in quickly and the list holds still for the rest of the step", () => {
  assert.equal(slideMs(1000), SLIDE_MAX_MS);
  assert.equal(slideMs(300), 180);
  assert.equal(slideMs(0), 0);
  assert.equal(slideMs(-50), 0);
  assert.ok(slideMs(MIN_STEP_MS) < MIN_STEP_MS);
});

test("the queue holds about one batch at the reading pace", () => {
  assert.equal(queueLimit(MIN_STEP_MS * 3), 4);
  assert.equal(queueLimit(MIN_STEP_MS * 3 + 1), 5);
  assert.equal(queueLimit(0), 1);
  assert.equal(queueLimit(-100), 1);
  assert.equal(queueLimit(-MIN_STEP_MS * 5), 1);
});

test("capping keeps the newest rows and drops the oldest", () => {
  const q = Array.from({ length: 30 }, (_, i) => i);
  assert.deepEqual(capQueue(q, 10), q.slice(20));
  assert.deepEqual(capQueue(q, 30), q);
  assert.deepEqual(capQueue(q, 0), [29]);
  const short = [1, 2];
  assert.equal(capQueue(short, 10), short);
});
