/**
 * Inventory view state: URL params <-> state <-> API path, coverage copy, the
 * paste fix for one-per-line MAC lists, and the ⌘K "Open all" target.
 * Author: gurvinny
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { InventoryCoverage, SearchResult } from "@/lib/types";
import {
  DEFAULT_INV, FILTER_TRIGGER_TEXT, activeFilterCount, apiPath, filterTriggerLabel, coverageText, formatMac, nextPending, openAllTarget,
  otherTabText, parseInventoryParams, pasteAsLine, toInventoryParams,
  type InvState,
} from "@/lib/inventoryQuery";

const parse = (qs: string) => parseInventoryParams(new URLSearchParams(qs));
const FULL: InvState = {
  tab: "devices", scope: "all", q: "aa:bb:cc:dd:ee:ff, 11-22-33-44-55-66", sort: "rssi_asc",
  band: "5", trusted: true, muted: true, role: "ap", hideInferred: true,
};

test("round-trips every field", () => {
  assert.deepEqual(parse(toInventoryParams(FULL).slice(1)), FULL);
  const aps: InvState = { ...FULL, tab: "aps", sort: "beacons", scope: "archived", band: "2.4" };
  assert.deepEqual(parse(toInventoryParams(aps).slice(1)), aps);
});

test("defaults are omitted", () => {
  assert.equal(toInventoryParams(DEFAULT_INV), "");
  assert.deepEqual(DEFAULT_INV, {
    tab: "aps", scope: "active", q: "", sort: "recent", band: "all", trusted: false, muted: false,
    role: "clients", hideInferred: false,
  });
  assert.equal(toInventoryParams({ ...DEFAULT_INV, band: "5" }), "?band=5");
  assert.equal(toInventoryParams({ ...DEFAULT_INV, trusted: true, sort: "rssi_desc" }),
    "?sort=rssi_desc&trusted=1");
});

test("key order is fixed", () => {
  assert.equal(toInventoryParams(FULL),
    "?tab=devices&scope=all&q=aa%3Abb%3Acc%3Add%3Aee%3Aff%2C+11-22-33-44-55-66&sort=rssi_asc&band=5&trusted=1&muted=1&role=ap&inferred=hide");
});

test("unknown params fall back to defaults", () => {
  assert.deepEqual(parse("sort=bogus&band=6&tab=x&scope=y&trusted=yes&muted=true&role=router"), DEFAULT_INV);
  assert.deepEqual(parse(""), DEFAULT_INV);
});

test("beacons falls back on devices", () => {
  assert.equal(parse("tab=devices&sort=beacons").sort, "recent");
  assert.equal(parse("tab=aps&sort=beacons").sort, "beacons");
  assert.equal(parse("sort=beacons").sort, "beacons");
});

test("apiPath carries only its own flag", () => {
  assert.equal(apiPath("aps", DEFAULT_INV), "/api/access-points?scope=active");
  assert.equal(apiPath("devices", DEFAULT_INV), "/api/devices?scope=active");
  assert.equal(apiPath("aps", FULL),
    "/api/access-points?scope=all&q=aa%3Abb%3Acc%3Add%3Aee%3Aff%2C+11-22-33-44-55-66&sort=rssi_asc&band=5&trusted=1&inferred=hide");
  assert.equal(apiPath("devices", FULL),
    "/api/devices?scope=all&q=aa%3Abb%3Acc%3Add%3Aee%3Aff%2C+11-22-33-44-55-66&sort=rssi_asc&band=5&muted=1&role=ap");
  assert.equal(apiPath("devices", { ...DEFAULT_INV, sort: "beacons" }), "/api/devices?scope=active");
  assert.equal(apiPath("aps", { ...DEFAULT_INV, sort: "beacons" }), "/api/access-points?scope=active&sort=beacons");
  assert.equal(apiPath("aps", { ...DEFAULT_INV, q: "   " }), "/api/access-points?scope=active");
});

test("the filter button's name starts with its visible text, then the badge", () => {
  // WCAG 2.5.3: the visible "Sort & filter" and badge number, in that order.
  assert.equal(FILTER_TRIGGER_TEXT, "Sort & filter");
  assert.equal(filterTriggerLabel(0), "Sort & filter");
  assert.equal(filterTriggerLabel(3), "Sort & filter 3 active");
  assert.ok(filterTriggerLabel(1).startsWith(`${FILTER_TRIGGER_TEXT} 1`));
});

test("activeFilterCount counts sort, band and this tab's flag", () => {
  assert.equal(activeFilterCount(DEFAULT_INV), 0);
  assert.equal(activeFilterCount(FULL), 4);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, tab: "aps", muted: true }), 0);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, tab: "aps", trusted: true }), 1);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, tab: "devices", trusted: true }), 0);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, q: "x" }), 0);
});

test("role round-trips", () => {
  assert.equal(parse("tab=devices&role=ap").role, "ap");
  assert.equal(parse("tab=devices&role=both").role, "both");
  assert.match(toInventoryParams({ ...DEFAULT_INV, tab: "devices", role: "ap" }), /[?&]role=ap(&|$)/);
  assert.equal(toInventoryParams({ ...DEFAULT_INV, tab: "devices", role: "clients" }), "?tab=devices");
  assert.equal(parse("tab=devices").role, "clients");
});

test("hide inferred round-trips", () => {
  assert.equal(parse("tab=aps&inferred=hide").hideInferred, true);
  assert.equal(parse("tab=aps").hideInferred, false);
  assert.equal(parse("tab=aps&inferred=show").hideInferred, false);
  assert.equal(parse("tab=aps&inferred=1").hideInferred, false);
  const s: InvState = { ...DEFAULT_INV, hideInferred: true };
  assert.equal(toInventoryParams(s), "?inferred=hide");
  assert.deepEqual(parse(toInventoryParams(s).slice(1)), s);
  assert.equal(toInventoryParams({ ...DEFAULT_INV, hideInferred: false }), "");
});

test("hide inferred only on access points", () => {
  const s: InvState = { ...DEFAULT_INV, hideInferred: true };
  assert.equal(apiPath("aps", s), "/api/access-points?scope=active&inferred=hide");
  assert.doesNotMatch(apiPath("devices", s), /inferred/);
  assert.doesNotMatch(apiPath("aps", DEFAULT_INV), /inferred/);
  assert.equal(activeFilterCount({ ...s, tab: "aps" }), 1);
  assert.equal(activeFilterCount({ ...s, tab: "devices" }), 0);
});

test("unknown role falls back", () => {
  assert.equal(parse("tab=devices&role=router").role, "clients");
  assert.equal(parse("tab=devices&role=").role, "clients");
});

test("role only on devices", () => {
  const s: InvState = { ...DEFAULT_INV, role: "both" };
  assert.match(apiPath("devices", s), /[?&]role=both(&|$)/);
  assert.doesNotMatch(apiPath("aps", s), /role=/);
  assert.doesNotMatch(apiPath("devices", DEFAULT_INV), /role=/);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, tab: "devices", role: "all" }), 1);
  assert.equal(activeFilterCount({ ...DEFAULT_INV, tab: "aps", role: "all" }), 0);
});

test("formatMac", () => {
  assert.equal(formatMac("00005e005399"), "00:00:5E:00:53:99");
  assert.equal(formatMac("aabbcc"), "AA:BB:CC");
});

const cov = (over: Partial<InventoryCoverage> = {}): InventoryCoverage => ({
  asked: 3, missing: [], other_tab: [], truncated: false, ...over,
});

test("coverageText", () => {
  assert.equal(coverageText(cov(), false), "3 of 3 matched");
  assert.equal(coverageText(cov({ missing: ["00005e005399"] }), false),
    "2 of 3 matched · not found: 00:00:5E:00:53:99");
  assert.equal(coverageText(cov({ missing: ["00005e005399", "aabbccddeeff"] }), true),
    "1 of 3 matched with these filters · not found: 00:00:5E:00:53:99, AA:BB:CC:DD:EE:FF");
  // A MAC that lives on the other tab is not "not found"; the other-tab link says where it is.
  assert.equal(coverageText(cov({ missing: ["00005e0053a1"], other_tab: ["00005e0053a1"] }), false),
    "2 of 3 matched");
  assert.equal(coverageText(cov({ truncated: true }), false),
    "3 of 3 matched · list cut to the first 64 MACs");
});

test("otherTabText", () => {
  assert.equal(otherTabText(1, "aps"), "1 is an access point →");
  assert.equal(otherTabText(2, "aps"), "2 are access points →");
  assert.equal(otherTabText(1, "devices"), "1 is a device →");
  assert.equal(otherTabText(3, "devices"), "3 are devices →");
});

test("pasteAsLine", () => {
  assert.equal(pasteAsLine("a\r\nb\n\nc"), "a b c");
  assert.equal(pasteAsLine("\nAA:BB:CC:DD:EE:FF\n11:22:33:44:55:66\n"), "AA:BB:CC:DD:EE:FF 11:22:33:44:55:66");
  assert.equal(pasteAsLine("a\rb"), "a b");
  assert.equal(pasteAsLine("a, b"), null);
});

const r = (kind: SearchResult["kind"], ref: string): SearchResult => ({ kind, ref, label: ref, sub: ref, band: "" });

test("openAllTarget", () => {
  const q = "AA:BB:CC:DD:EE:FF 11:22:33:44:55:66";
  assert.equal(openAllTarget(["aabbccddeeff"], [r("device", "x")], q), null);
  assert.equal(openAllTarget([], [], q), null);
  assert.equal(openAllTarget(["aabbccddeeff", "112233445566"], [r("ap", "a"), r("device", "b")], q),
    "/inventory?tab=devices&scope=all&q=AA%3ABB%3ACC%3ADD%3AEE%3AFF+11%3A22%3A33%3A44%3A55%3A66");
  assert.equal(openAllTarget(["aabbccddeeff", "112233445566"], [r("ap", "a"), r("threat", "1"), r("ap", "b")], q),
    "/inventory?scope=all&q=AA%3ABB%3ACC%3ADD%3AEE%3AFF+11%3A22%3A33%3A44%3A55%3A66");
  assert.equal(openAllTarget(["aabbccddeeff", "112233445566"], [r("threat", "1")], q),
    "/inventory?tab=devices&scope=all&q=AA%3ABB%3ACC%3ADD%3AEE%3AFF+11%3A22%3A33%3A44%3A55%3A66");
});

test("nextPending holds until its own URL lands, and yields to a URL it did not write", () => {
  const first: InvState = { ...DEFAULT_INV, band: "5" };
  const second: InvState = { ...first, trusted: true };
  const ours = new Set([toInventoryParams(first), toInventoryParams(second)]);
  // An older write of ours lands first: keep showing the newer choice.
  assert.equal(nextPending(second, first, ours), second);
  // Its own URL lands: settled.
  assert.equal(nextPending(second, second, ours), null);
  // A URL we never wrote (back/forward, a pasted link): it wins.
  assert.equal(nextPending(second, { ...DEFAULT_INV, scope: "all" }, ours), null);
  assert.equal(nextPending(null, first, ours), null);
});
