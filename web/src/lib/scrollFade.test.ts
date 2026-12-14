/**
 * Scroll-edge fade: only edges with hidden content fade.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { EDGE_SLACK, fadeEdges } from "@/lib/scrollFade";

test("content that fits never fades", () => {
  assert.deepEqual(fadeEdges(0, 300, 300), { top: false, bottom: false });
  assert.deepEqual(fadeEdges(0, 300 + EDGE_SLACK, 300), { top: false, bottom: false });
  assert.deepEqual(fadeEdges(0, 200, 300), { top: false, bottom: false });
  // Rows removed while scrolled down: a stale offset must not fade a list that fits.
  assert.deepEqual(fadeEdges(50, 300, 300), { top: false, bottom: false });
  assert.deepEqual(fadeEdges(10, 300 + EDGE_SLACK, 300), { top: false, bottom: false });
});

test("at the top only the bottom fades", () => {
  assert.deepEqual(fadeEdges(0, 1000, 300), { top: false, bottom: true });
  assert.deepEqual(fadeEdges(EDGE_SLACK, 1000, 300), { top: false, bottom: true });
});

test("in the middle both edges fade", () => {
  assert.deepEqual(fadeEdges(EDGE_SLACK + 1, 1000, 300), { top: true, bottom: true });
  assert.deepEqual(fadeEdges(400, 1000, 300), { top: true, bottom: true });
});

test("at the bottom only the top fades", () => {
  assert.deepEqual(fadeEdges(700, 1000, 300), { top: true, bottom: false });
  assert.deepEqual(fadeEdges(700 - EDGE_SLACK, 1000, 300), { top: true, bottom: false });
  assert.deepEqual(fadeEdges(700 - EDGE_SLACK - 1, 1000, 300), { top: true, bottom: true });
});
