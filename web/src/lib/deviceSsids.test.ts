/** Devices tab: "Connected to" and "Probing for" cells (#206). Author: gurvinny */
import assert from "node:assert/strict";
import { test } from "node:test";
import { apLinkHref, connectedLabel, probingLabel } from "@/lib/deviceSsids";
import type { Device } from "@/lib/types";

const AP = "00:00:5E:00:53:01";
const dev = (over: Partial<Device> = {}): Device => ({
  mac: "00:00:5E:00:53:10", first_seen: 1, last_seen: 2, bands: "2.4GHz", last_rssi: -60,
  min_rssi: -70, max_rssi: -50, frames: 3, is_random: 0, role: "client", client_frames: 0,
  assoc_bssid: null, assoc_seen: null, assoc_ssid: null, last_probed_ssid: null, probed_ssids: [],
  ...over,
});

test("no association reads as none", () => {
  assert.equal(connectedLabel(dev()), null);
  // An SSID without a BSSID is not an association.
  assert.equal(connectedLabel(dev({ assoc_ssid: "ExampleNet" })), null);
});

test("association shows the AP's SSID and BSSID", () => {
  assert.deepEqual(connectedLabel(dev({ assoc_bssid: AP, assoc_seen: 2, assoc_ssid: "ExampleNet" })),
    { ssid: "ExampleNet", bssid: AP });
});

test("association with an unknown SSID keeps the BSSID", () => {
  assert.deepEqual(connectedLabel(dev({ assoc_bssid: AP, assoc_seen: 2 })), { ssid: "", bssid: AP });
});

test("probing shows the newest SSID and how many more", () => {
  const all = ["A", "B", "C"];
  assert.deepEqual(probingLabel(dev({ probed_ssids: all, last_probed_ssid: "A" })), { first: "A", more: 2, all });
  assert.deepEqual(probingLabel(dev({ probed_ssids: ["Only"] })), { first: "Only", more: 0, all: ["Only"] });
});

test("no probes reads as none", () => {
  assert.equal(probingLabel(dev()), null);
  // An older sensor that sends no list at all.
  assert.equal(probingLabel(dev({ probed_ssids: undefined as unknown as string[] })), null);
});

test("the AP link opens the APs tab searched to that BSSID", () => {
  // Every scope: an AP heard only a while ago (archived) still has its row.
  assert.equal(apLinkHref(AP), "/inventory?scope=all&q=00%3A00%3A5E%3A00%3A53%3A01");
});
