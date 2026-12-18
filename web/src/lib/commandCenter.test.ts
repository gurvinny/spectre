/** Command Center shaping: queue order, sticky selection, row fitting, peak signal. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bandChannel, detectionId, detectionQueue, fitCount, stretchRowHeight, fmtBand, fmtChannel, peakByChannel,
  resolveSelection, selectionKey, threatChannel,
} from "@/lib/commandCenter";
import type { AccessPoint, Frame, Threat } from "@/lib/types";

const t = (ts: number, severity: string, over: Partial<Threat> = {}): Threat => ({
  ts, rule: "r", severity, rank: 0, title: `${severity}@${ts}`, band: "2.4GHz",
  bssid: null, ssid: null, src: null, detail: {}, ...over,
});

test("detection ids are DET plus four digits, none without a stored id", () => {
  assert.equal(detectionId(42), "DET-0042");
  assert.equal(detectionId(12345), "DET-12345");
  assert.equal(detectionId(0), "DET-0000");
  assert.equal(detectionId(undefined), null);
  assert.equal(detectionId(-1), null);
  assert.equal(detectionId(1.5), null);
});

test("the queue is most severe first, newest first within a severity", () => {
  const q = detectionQueue([t(10, "low"), t(20, "high"), t(30, "low"), t(5, "critical"), t(15, "high")], 0);
  assert.deepEqual(q.map((x) => x.title), ["critical@5", "high@20", "high@15", "low@30", "low@10"]);
});

test("the queue keeps only the window and the chosen severity", () => {
  const all = [t(10, "low"), t(20, "high"), t(30, "low")];
  assert.deepEqual(detectionQueue(all, 15).map((x) => x.ts), [20, 30]);
  assert.deepEqual(detectionQueue(all, 0, "low").map((x) => x.ts), [30, 10]);
  assert.deepEqual(detectionQueue(all, 10, "all").length, 3);
  assert.deepEqual(detectionQueue([t(1, "HIGH")], 0, "high").length, 1);
});

test("an unknown severity sorts by its rank after the known ones", () => {
  const q = detectionQueue([t(1, "weird", { rank: 7 }), t(2, "info")], 0);
  assert.deepEqual(q.map((x) => x.severity), ["info", "weird"]);
});

test("selection keys use the id when present", () => {
  assert.equal(selectionKey(t(1, "low", { id: 9 })), "id:9");
  assert.match(selectionKey(t(1, "low")), /^k:/);
});

test("the chosen detection stays selected across refreshes while it exists", () => {
  const a = t(10, "high", { id: 1 });
  const b = t(20, "low", { id: 2 });
  const key = selectionKey(b);
  // a refresh brings new objects and a new head of the queue
  const refreshed = [t(30, "critical", { id: 3 }), { ...a }, { ...b }];
  assert.equal(resolveSelection(refreshed, key)?.id, 2);
  // gone: falls back to the head
  assert.equal(resolveSelection([a], key)?.id, 1);
  assert.equal(resolveSelection([a, b], null)?.id, 1);
  assert.equal(resolveSelection([], key), null);
});

test("a selection made before the threat had an id still resolves after", () => {
  const pushed = t(10, "high");
  const key = selectionKey(pushed);
  const stored = { ...pushed, id: 5 };
  assert.equal(resolveSelection([t(99, "critical", { id: 6 }), stored], key)?.id, 5);
});

test("rows that fit: floor of space over height, clamped", () => {
  assert.equal(fitCount(200, 44), 4);
  assert.equal(fitCount(176, 44), 4);
  assert.equal(fitCount(175.9, 44), 3);
  assert.equal(fitCount(10, 44), 1);
  assert.equal(fitCount(10, 44, 0), 0);
  assert.equal(fitCount(10000, 20, 1, 8), 8);
  assert.equal(fitCount(100, 0), 1);
  assert.equal(fitCount(NaN, 10, 2), 2);
});

test("peak signal per channel is the strongest frame or AP reading", () => {
  const f = (ch: number | null, rssi: number | null): Frame => ({
    ts: 0, sensor: "s", band: "2.4GHz", type: "BEACON", ch, rssi, src: null, dst: null, bssid: null, ssid: null,
  });
  const a = (channels: string, rssi: number | null): AccessPoint => ({
    bssid: "x", ssid: null, band: "5GHz", channels, first_seen: 0, last_seen: 0, last_rssi: rssi, beacons: 0, is_known: 0, observed_via: "beacon",
  });
  const m = peakByChannel([f(6, -70), f(6, -50), f(1, -80), f(null, -10), f(11, null), f(0, -20)],
    [a("36,40", -60), a("6", -45), a("", -10), a("1", null)]);
  assert.deepEqual([...m], [[1, -80], [6, -45], [36, -60], [40, -60]]);
});

test("band and channel read from the threat and its evidence", () => {
  assert.equal(bandChannel(t(1, "high", { detail: { channel: 6 } })), "2.4 GHz / 06");
  assert.equal(bandChannel(t(1, "high", { band: "5GHz", detail: { channel: "149" } })), "5 GHz / 149");
  assert.equal(bandChannel(t(1, "high", { detail: { channel: "x" } })), "2.4 GHz");
  assert.equal(bandChannel(t(1, "high", { band: "unknown", detail: { channel: 0 } })), "—");
  assert.equal(threatChannel(t(1, "high", { detail: { channel: 2.5 } })), null);
  assert.equal(fmtBand("5ghz"), "5 GHz");
  assert.equal(fmtBand("weird"), "weird");
  assert.equal(fmtBand(null), null);
  assert.equal(fmtChannel(11), "11");
});

test("whole rows stretch to fill the slack, within limits", () => {
  // 4 rows of 22 in 104: 16 px slack shared, 26 each.
  assert.equal(stretchRowHeight(104, 4, 22), 26);
  // Never shorter than the base height.
  assert.equal(stretchRowHeight(60, 4, 22), 22);
  // Never more than maxGrow times it.
  assert.equal(stretchRowHeight(400, 2, 22), 33);
  assert.equal(stretchRowHeight(400, 2, 22, 2), 44);
  // Nothing to share among, or a bad measurement: the base height.
  assert.equal(stretchRowHeight(104, 0, 22), 22);
  assert.equal(stretchRowHeight(Number.NaN, 4, 22), 22);
});
