/**
 * Settings menu sections.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SECTION, SECTIONS, dirtySections, sectionFromHash, MENU } from "@/lib/settingsSections";

test("a hash selects its section, case and whitespace ignored", () => {
  assert.equal(sectionFromHash("#wazuh"), "wazuh");
  assert.equal(sectionFromHash("about"), "about");
  assert.equal(sectionFromHash("#ABOUT "), "about");
});

test("an empty or unknown hash falls back to the first section", () => {
  assert.equal(DEFAULT_SECTION, "detection");
  for (const h of ["", "#", "#nope", null, undefined]) assert.equal(sectionFromHash(h), "detection");
});

test("only sections with a changed key are dirty", () => {
  const saved = { deauth_threshold: 10, wazuh_port: 514, evil_twin_learn: false };
  assert.deepEqual([...dirtySections(saved, { ...saved })], []);
  assert.deepEqual([...dirtySections(saved, { ...saved, wazuh_port: 1514 })], ["wazuh"]);
  assert.deepEqual(
    [...dirtySections(saved, { ...saved, deauth_threshold: 11, evil_twin_learn: true })].sort(),
    ["alerts", "detection"],
  );
  assert.equal(dirtySections(null, saved).size, 0);
  assert.equal(dirtySections(saved, undefined).size, 0);
});

test("every sensor setting belongs to exactly one section", () => {
  const all = SECTIONS.flatMap((s) => s.keys);
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, 27);
  assert.equal(new Set(SECTIONS.map((s) => s.id)).size, SECTIONS.length);
});

test("Retention edits the AP client evidence threshold (#205)", () => {
  const retention = SECTIONS.find((s) => s.id === "retention");
  assert.ok(retention?.keys.includes("client_evidence_min_frames"));
});

test("Retention edits the association expiry (#206)", () => {
  const retention = SECTIONS.find((s) => s.id === "retention");
  assert.ok(retention?.keys.includes("assoc_expiry_seconds"));
});

test("Retention edits the inferred AP minimum and window (#207)", () => {
  const retention = SECTIONS.find((s) => s.id === "retention");
  assert.ok(retention?.keys.includes("inferred_ap_min_frames"));
  assert.ok(retention?.keys.includes("inferred_ap_window_seconds"));
});

test("the menu reaches every section once, About at the foot", () => {
  const settings = SECTIONS.map((x) => x.id).filter((id) => id !== "about").sort();
  const ids = MENU.groups.flatMap((g) => g.ids);
  assert.deepEqual([...ids].sort(), settings);
  assert.ok(!ids.includes("about"));
  for (const id of Object.keys(MENU.labels)) assert.ok(SECTIONS.some((x) => x.id === id), id);
});
