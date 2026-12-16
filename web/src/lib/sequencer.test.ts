/**
 * Request sequencer: only the newest request's response may be applied, so a
 * slow reply for an old query never overwrites a newer one.
 * Author: gurvinny
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSequencer } from "@/lib/sequencer";

test("sequencer drops stale responses", () => {
  const s = createSequencer();
  const a = s.next();
  const b = s.next();
  assert.equal(s.isLatest(a), false);
  assert.equal(s.isLatest(b), true);
  const c = s.next();
  assert.equal(s.isLatest(b), false);
  assert.equal(s.isLatest(c), true);
});

test("sequencers are independent", () => {
  const s1 = createSequencer();
  const s2 = createSequencer();
  const a = s1.next();
  s2.next();
  s2.next();
  assert.equal(s1.isLatest(a), true);
});

test("nothing is latest before the first request", () => {
  assert.equal(createSequencer().isLatest(0), false);
});
