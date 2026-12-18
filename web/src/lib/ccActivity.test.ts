/** Command Center when nothing is detected: layout mode, recent activity rows, all-clear status. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIVITY_LOOKBACK_S, DEVICE_FETCH_LIMIT, airspaceStatus, ccMode, recentActivity } from "@/lib/ccActivity";
import type { AccessPoint, Device, Threat } from "@/lib/types";

const t = (ts: number, over: Partial<Threat> = {}): Threat => ({
  ts, rule: "r", severity: "high", rank: 2, title: `threat@${ts}`, band: "2.4GHz",
  bssid: null, ssid: null, src: null, detail: {}, ...over,
});
const ap = (bssid: string, first_seen: number): AccessPoint => ({
  bssid, ssid: `net-${bssid}`, band: "5GHz", channels: "36", first_seen, last_seen: first_seen,
  last_rssi: -60, beacons: 10, is_known: 0, observed_via: "beacon",
});
const dev = (mac: string, first_seen: number, is_random = 0): Device => ({
  mac, first_seen, last_seen: first_seen, bands: "2.4GHz", last_rssi: -70, min_rssi: -80, max_rssi: -60,
  frames: 5, is_random, role: "client", client_frames: 0,
  assoc_bssid: null, assoc_seen: null, assoc_ssid: null, last_probed_ssid: null, probed_ssids: [],
});

const NOW = 1_000_000;
const none = { threats: [] as Threat[], aps: [] as AccessPoint[], devices: [] as Device[] };

test("ccMode is clear only when no threat is inside the window", () => {
  assert.equal(ccMode([t(100)], 101), "clear");
  assert.equal(ccMode([t(100)], 100), "queue");
  assert.equal(ccMode([], 0), "clear");
});

test("ccMode ignores severity", () => {
  assert.equal(ccMode([t(100, { severity: "low", rank: 4 })], 50), "queue");
});

test("cleared rows are threats older than the window", () => {
  const rows = recentActivity({ ...none, threats: [t(50, { id: 7, ssid: "Cafe" }), t(150)], since: 100, now: NOW });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].kind, "cleared");
  assert.equal(rows[0].ts, 50);
  assert.equal(rows[0].title, "threat@50");
  assert.equal(rows[0].detail, "DET-0007 · Cafe · 2.4GHz");
});

test("new APs and devices only within the lookback", () => {
  const edge = NOW - ACTIVITY_LOOKBACK_S;
  assert.equal(ACTIVITY_LOOKBACK_S, 86400);
  const rows = recentActivity({
    ...none,
    aps: [ap("AA", edge), ap("BB", edge - 1)],
    devices: [dev("CC", edge), dev("DD", edge - 1)],
    since: NOW, now: NOW,
  });
  assert.deepEqual(rows.map((r) => r.kind).sort(), ["ap", "device"]);
  assert.ok(rows.some((r) => r.detail.startsWith("AA")));
  assert.ok(rows.some((r) => r.detail.startsWith("CC")));
});

test("an AP row names a hidden network and an inferred AP apart", () => {
  const rows = recentActivity({
    ...none,
    aps: [
      { ...ap("AA", NOW - 10), ssid: "" },
      { ...ap("BB", NOW - 20), ssid: "", observed_via: "data" },
      ap("CC", NOW - 30),
    ],
    since: NOW, now: NOW,
  });
  assert.deepEqual(rows.map((r) => r.title), ["Hidden network", "Inferred AP, no beacon heard", "net-CC"]);
});

test("random-MAC devices collapse per hour", () => {
  const h = Math.floor(NOW / 3600) * 3600; // start of NOW's hour
  const rows = recentActivity({
    ...none,
    devices: [
      dev("R1", h - 3600 + 10, 1), dev("R2", h - 3600 + 1200, 1), dev("R3", h - 3600 + 3000, 1),
      dev("R4", h + 5, 1),
      dev("FX", h + 6, 0),
    ],
    since: NOW, now: NOW,
  });
  const random = rows.filter((r) => r.kind === "random");
  assert.deepEqual(random.map((r) => r.count), [1, 3]);
  assert.equal(random[1].ts, h - 3600 + 3000, "a bucket is stamped with its newest member");
  assert.equal(random[1].title, "3 new devices");
  assert.equal(random[1].detail, "random MAC");
  assert.equal(rows.filter((r) => r.kind === "device").length, 1);
});

test("rows are newest first", () => {
  const rows = recentActivity({
    threats: [t(NOW - 500)], aps: [ap("AA", NOW - 100)], devices: [dev("CC", NOW - 300)],
    since: NOW - 400, now: NOW,
  });
  assert.deepEqual(rows.map((r) => r.ts), [NOW - 100, NOW - 300, NOW - 500]);
});

test("airspaceStatus with no threats", () => {
  const s = airspaceStatus({ ...none, now: NOW });
  assert.equal(s.last, null);
  assert.equal(s.quietFor, "no detections yet");
});

test("airspaceStatus names the newest threat and how long it has been quiet", () => {
  const s = airspaceStatus({ ...none, threats: [t(NOW - 7200), t(NOW - 120)], now: NOW });
  assert.equal(s.last?.ts, NOW - 120);
  assert.equal(s.quietFor, "2m");
});

test("airspaceStatus counts the last hour", () => {
  const s = airspaceStatus({
    ...none,
    aps: [ap("AA", NOW - 3600), ap("BB", NOW - 3601)],
    devices: [dev("CC", NOW - 3600), dev("DD", NOW - 3601), dev("EE", NOW - 10, 1)],
    now: NOW,
  });
  assert.equal(s.newAps1h, 1);
  assert.equal(s.newDevices1h, 2);
});

test("airspaceStatus flags a device list cut at the fetch limit", () => {
  assert.equal(DEVICE_FETCH_LIMIT, 500);
  const many = Array.from({ length: DEVICE_FETCH_LIMIT }, (_, k) => dev(`M${k}`, NOW - 10));
  assert.equal(airspaceStatus({ ...none, devices: many, now: NOW }).devicesCapped, true);
  assert.equal(airspaceStatus({ ...none, devices: many.slice(1), now: NOW }).devicesCapped, false);
});

test("a new device row names what it probes for", () => {
  const d = { ...dev("00:00:5E:00:53:10", NOW - 10), last_probed_ssid: "Cafe", probed_ssids: ["Cafe", "Home"] };
  const [row] = recentActivity({ ...none, devices: [d], since: NOW, now: NOW });
  assert.equal(row.detail, "00:00:5E:00:53:10 · probing Cafe · -70 dBm");
  // Retired field: a stale last_ssid is never shown.
  const old = { ...dev("00:00:5E:00:53:11", NOW - 10), last_ssid: "Old" };
  const [row2] = recentActivity({ ...none, devices: [old], since: NOW, now: NOW });
  assert.equal(row2.detail, "00:00:5E:00:53:11 · -70 dBm");
});
