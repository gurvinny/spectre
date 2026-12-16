/**
 * Request sequencer: a reply is applied only if it is newer than the last one
 * applied and was asked after the latest path change. So a slow reply for an
 * old search never lands after a newer one, and a slow link (round trip longer
 * than the poll interval) still gets every same-path reply in order.
 * Author: gurvinny
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSequencer } from "@/lib/sequencer";

test("same-path replies are never starved by a newer tick", () => {
  const s = createSequencer();
  const a = s.next();
  const b = s.next();
  assert.equal(s.accept(a), true);
  assert.equal(s.accept(b), true);
});

test("out of order on the same path keeps the newest", () => {
  const s = createSequencer();
  const a = s.next();
  const b = s.next();
  assert.equal(s.accept(b), true);
  assert.equal(s.accept(a), false);
});

test("a reply asked before a path change is dropped", () => {
  const s = createSequencer();
  const a = s.next();
  s.newPath();
  const b = s.next();
  assert.equal(s.accept(a), false);
  assert.equal(s.accept(b), true);
  // Even when the old reply arrives first.
  const t = createSequencer();
  const old = t.next();
  t.newPath();
  const cur = t.next();
  assert.equal(t.accept(old), false);
  assert.equal(t.accept(cur), true);
});

test("a reply is accepted once", () => {
  const s = createSequencer();
  const a = s.next();
  assert.equal(s.accept(a), true);
  assert.equal(s.accept(a), false);
});

test("sequencers are independent", () => {
  const s1 = createSequencer();
  const s2 = createSequencer();
  const a = s1.next();
  s2.next();
  s2.newPath();
  s2.accept(s2.next());
  assert.equal(s1.accept(a), true);
  // Each counts its own requests: another hook's traffic never shifts the numbering.
  assert.equal(a, 1);
  assert.equal(s1.next(), 2);
});
