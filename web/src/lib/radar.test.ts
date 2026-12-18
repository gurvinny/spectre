/** Threat radar geometry: angle from channel, radius from RSSI, a capped contact list. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INNER_RADIUS, LABEL_ROOM, LEGEND_LINE, KEY_CHAR_W, RADIUS_EASE, STICKY_DB, keyLine, labelOrder, SIDE_KEY_W, apChannel, radarKeyLayout, bandOf, easeRadius, channelAngle, lastChannelBySource, placeLabels, radarContacts, rssiRadius,
} from "@/lib/radar";
import type { AccessPoint, Device, Frame } from "@/lib/types";
import type { Box } from "@/lib/radar";

const deg = (rad: number) => Math.round((rad * 180) / Math.PI);

const ap = (bssid: string, channels: string, rssi: number | null, band = "2.4GHz", ssid: string | null = "Net"): AccessPoint => ({
  bssid, ssid, band, channels, first_seen: 0, last_seen: 0, last_rssi: rssi, beacons: 1, is_known: 0, observed_via: "beacon",
});
const dev = (mac: string, rssi: number, bands = "2.4GHz"): Device => ({
  mac, first_seen: 0, last_seen: 0, bands, last_rssi: rssi, min_rssi: rssi, max_rssi: rssi,
  frames: 1, is_random: 0, role: "client", client_frames: 0,
  assoc_bssid: null, assoc_seen: null, assoc_ssid: null, last_probed_ssid: null, probed_ssids: [],
});

test("rssi maps linearly from -30 at the inner ring to -90 at the edge, clamped", () => {
  assert.equal(rssiRadius(-30), INNER_RADIUS);
  assert.equal(rssiRadius(-90), 1);
  assert.equal(rssiRadius(-60), INNER_RADIUS + (1 - INNER_RADIUS) / 2);
  assert.equal(rssiRadius(-20), INNER_RADIUS);
  assert.equal(rssiRadius(-100), 1);
  assert.equal(rssiRadius(null), 1);
  assert.ok(Math.abs(rssiRadius(-50) - (INNER_RADIUS + (1 - INNER_RADIUS) / 3)) < 1e-9);
});

test("strong contacts on different channels never share the centre point", () => {
  assert.ok(INNER_RADIUS > 0);
  assert.ok(rssiRadius(-10) > 0);
});

test("2.4 GHz channels run down the left half and 5 GHz down the right, low channels on top", () => {
  // canvas angles: -90 north, 180/-180 west, 0 east, 90 south
  assert.equal(deg(channelAngle("2.4", 1)), -102);
  assert.equal(deg(channelAngle("2.4", 14)), -258);
  assert.equal(deg(channelAngle("5", 36)), -78);
  assert.equal(deg(channelAngle("5", 177)), 78);
  // monotonic within a band
  assert.ok(channelAngle("2.4", 6) < channelAngle("2.4", 1));
  assert.ok(channelAngle("5", 149) > channelAngle("5", 64));
  // the 5 GHz gap 64 -> 100 is one slot, not 36 channels' worth
  const step = channelAngle("5", 40) - channelAngle("5", 36);
  assert.ok(Math.abs(channelAngle("5", 100) - channelAngle("5", 64) - step) < 1e-9);
  // unknown channel sits mid-band (west / east)
  assert.equal(deg(channelAngle("2.4", null)), -180);
  assert.equal(deg(channelAngle("5", null)), 0);
});

test("an off-list channel lands between its neighbours", () => {
  const a = channelAngle("5", 38);
  assert.ok(a > channelAngle("5", 36) && a < channelAngle("5", 40));
  assert.equal(channelAngle("5", 10), channelAngle("5", 36));
  assert.equal(channelAngle("5", 200), channelAngle("5", 177));
});

test("band comes from the channel first, then the band string", () => {
  assert.equal(bandOf("5GHz", 6), "2.4");
  assert.equal(bandOf("2.4GHz", 36), "5");
  assert.equal(bandOf("5GHz", null), "5");
  assert.equal(bandOf("2.4GHz,5GHz", null), "2.4");
  assert.equal(bandOf("unknown", null), null);
  assert.equal(bandOf(null, null), null);
});

test("an AP's channel is the first number in its list", () => {
  assert.equal(apChannel("6,11"), 6);
  assert.equal(apChannel(" ,x,149"), 149);
  assert.equal(apChannel(""), null);
  assert.equal(apChannel(null), null);
});

test("the newest frame from a source sets its channel", () => {
  const f = (src: string | null, ch: number | null): Frame => ({
    ts: 0, sensor: "s", band: "2.4GHz", type: "DATA", ch, rssi: -50, src, dst: null, bssid: null, ssid: null,
  });
  const m = lastChannelBySource([f("aa:bb", 11), f("AA:BB", 1), f("cc", null), f(null, 6), f("cc", 36)]);
  assert.equal(m.get("AA:BB"), 11);
  assert.equal(m.get("CC"), 36);
  assert.equal(m.size, 2);
});

test("contacts put flagged first, then strongest, capped with a hidden count", () => {
  const aps = [ap("A1", "1", -70), ap("A2", "6", -40), ap("A3", "36", -55, "5GHz"), ap("A4", "11", -80)];
  const { contacts, hidden } = radarContacts(aps, [], new Set(["A4"]), new Map(), 3);
  assert.deepEqual(contacts.map((c) => c.id), ["A4", "A2", "A3"]);
  assert.equal(hidden, 1);
  assert.equal(contacts[0].flagged, true);
  assert.equal(contacts[1].flagged, false);
  assert.equal(contacts[2].band, "5");
  assert.equal(contacts[1].angle, channelAngle("2.4", 6));
  assert.equal(contacts[1].radius, rssiRadius(-40));
});

test("only flagged devices are drawn, on the channel they were last heard on", () => {
  const devices = [dev("d1", -40), dev("d2", -45, "5GHz")];
  const { contacts } = radarContacts([], devices, new Set(["D2"]), new Map([["D2", 149]]));
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].id, "D2");
  assert.equal(contacts[0].kind, "device");
  assert.equal(contacts[0].ch, 149);
  assert.equal(contacts[0].angle, channelAngle("5", 149));
});

test("an id seen as an AP is not drawn twice, and bandless contacts are skipped", () => {
  const aps = [ap("a1", "6", -50), ap("A1", "6", -50), ap("X", "", -50, "unknown")];
  const { contacts, hidden } = radarContacts(aps, [dev("a1", -30)], new Set(["A1"]));
  assert.deepEqual(contacts.map((c) => c.id), ["A1"]);
  assert.equal(hidden, 0);
});

test("hidden SSIDs label by the MAC tail", () => {
  const { contacts } = radarContacts([ap("00:00:5E:00:53:01", "1", -50, "2.4GHz", "?")], [], undefined);
  assert.equal(contacts[0].label, "00:53:01");
});

test("labels skip overlaps, obstacles and out-of-bounds, up to the max", () => {
  const b = (x: number, y: number) => ({ x, y, w: 10, h: 5 });
  assert.deepEqual(placeLabels([b(0, 0), b(5, 2), b(20, 0), b(40, 0), b(60, 0)], [], undefined, 3), [0, 2, 3]);
  assert.deepEqual(placeLabels([b(0, 0), b(20, 0)], [b(22, 1)]), [0]);
  assert.deepEqual(placeLabels([b(-1, 0), b(5, 0)], [], { x: 0, y: 0, w: 100, h: 100 }), [1]);
  assert.deepEqual(placeLabels([b(95, 0)], [], { x: 0, y: 0, w: 100, h: 100 }), []);
  // touching edges do not overlap
  assert.deepEqual(placeLabels([b(0, 0), b(10, 0)]), [0, 1]);
});

test("a new contact is drawn on its reading", () => {
  assert.equal(easeRadius(undefined, 0.4), 0.4);
});

test("a moving contact covers RADIUS_EASE of the gap per update", () => {
  assert.equal(easeRadius(0.25, 0.75), 0.25 + 0.5 * RADIUS_EASE);
  assert.equal(easeRadius(0.75, 0.25), 0.75 - 0.5 * RADIUS_EASE);
  assert.equal(easeRadius(0.5, 0.5), 0.5);
  assert.equal(easeRadius(0.25, 0.75, 1), 0.75);
  assert.equal(easeRadius(0.25, 0.75, 0), 0.25);
});

test("the key goes beside the disc only when labels keep room too", () => {
  // Command Center at 1280x720 (366x180): below, on one line, labels use the full width.
  assert.deepEqual(radarKeyLayout(366, 180), { side: false, legendH: LEGEND_LINE + 4 });
  // Exactly enough width for the key plus label room: beside.
  assert.deepEqual(radarKeyLayout(180 + SIDE_KEY_W + LABEL_ROOM, 180), { side: true, legendH: 0 });
  assert.equal(radarKeyLayout(180 + SIDE_KEY_W + LABEL_ROOM - 1, 180).side, false);
  // Width for the key alone is not enough any more.
  assert.equal(radarKeyLayout(180 + SIDE_KEY_W, 180).side, false);
  // A narrow panel wraps the key onto two lines.
  const one = keyLine(0).length * KEY_CHAR_W;
  assert.equal(radarKeyLayout(one, 400).legendH, LEGEND_LINE + 4);
  assert.equal(radarKeyLayout(Math.ceil(one), 400).legendH, LEGEND_LINE + 4);
  assert.equal(radarKeyLayout(Math.ceil(one) - 1, 400).legendH, 2 * LEGEND_LINE + 4);
  // The not-shown count lengthens the line: a width that fits the bare key wraps with it.
  assert.equal(radarKeyLayout(Math.ceil(one), 400, 467).legendH, 2 * LEGEND_LINE + 4);
  assert.equal(radarKeyLayout(keyLine(467).length * KEY_CHAR_W, 400, 467).legendH, LEGEND_LINE + 4);
});

test("the one-line key carries the not-shown count only when there is one", () => {
  assert.equal(keyLine(0), "● 2.4 GHz  ● 5 GHz  ● flagged · edge -90 dBm");
  assert.equal(keyLine(467), "● 2.4 GHz  ● 5 GHz  ● flagged · edge -90 dBm · +467");
});

test("labels stay with last update's contacts unless a flagged one needs the room", () => {
  const items = [
    { id: "a", flagged: false }, { id: "b", flagged: false },
    { id: "c", flagged: true }, { id: "d", flagged: false },
  ];
  assert.deepEqual(labelOrder(items, new Set()), [2, 0, 1, 3]);
  assert.deepEqual(labelOrder(items, new Set(["d"])), [2, 3, 0, 1]);
  // a flagged contact outranks a held label; ties keep list order
  assert.deepEqual(labelOrder(items, new Set(["d", "b", "c"])), [2, 1, 3, 0]);
  // among flagged contacts, the one labelled last time leads too
  const flagged = [{ id: "e", flagged: true }, { id: "f", flagged: true }, { id: "g", flagged: false }];
  assert.deepEqual(labelOrder(flagged, new Set(["f", "g"])), [1, 0, 2]);
});

test("a drawn contact keeps its place until a newcomer beats it by more than STICKY_DB", () => {
  const aps = [ap("A1", "1", -70), ap("A2", "6", -70 + STICKY_DB), ap("A3", "11", -70 + STICKY_DB + 1)];
  const ids = (held: string[]) =>
    radarContacts(aps, [], undefined, new Map(), 1, new Set(held)).contacts.map((c) => c.id);
  assert.deepEqual(ids([]), ["A3"]);            // no history: strongest wins
  assert.deepEqual(ids(["A2"]), ["A2"]);        // A3 is only 1 dB stronger: A2 holds
  assert.deepEqual(ids(["A1"]), ["A3"]);        // A3 beats A1 by STICKY_DB + 1: it takes the place
  // exactly STICKY_DB stronger is a tie, and the held contact keeps it (even
  // when it would lose the id tiebreak)
  const tie = [ap("B1", "1", -70 + STICKY_DB), ap("B2", "6", -70)];
  assert.deepEqual(radarContacts(tie, [], undefined, new Map(), 1, new Set(["B2"])).contacts.map((c) => c.id), ["B2"]);
  // a flagged contact still comes first, held or not
  assert.deepEqual(radarContacts(aps, [], new Set(["A1"]), new Map(), 1, new Set(["A3"])).contacts.map((c) => c.id), ["A1"]);
  assert.equal(radarContacts(aps, [], undefined, new Map(), 1, new Set(["A2"])).hidden, 2);
});

test("a held label rides over a drifting dot; a new one is kept off it", () => {
  const label: Box = { x: 0, y: 0, w: 40, h: 12 };
  const dot: Box = { x: 30, y: 4, w: 6, h: 6 };
  const ring: Box = { x: 100, y: 0, w: 20, h: 12 };
  assert.deepEqual(placeLabels([label], [], undefined, 3, [dot]), []);
  assert.deepEqual(placeLabels([label], [], undefined, 3, [dot], new Set([0])), [0]);
  // held does not excuse a hard obstacle or another label
  assert.deepEqual(placeLabels([{ ...label, x: 95 }], [ring], undefined, 3, [], new Set([0])), []);
  assert.deepEqual(placeLabels([label, { ...label, x: 10 }], [], undefined, 3, [], new Set([0, 1])), [0]);
});
