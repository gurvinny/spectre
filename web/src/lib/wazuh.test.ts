/**
 * Wazuh forwarding: what the top-bar capsule, its tooltip, Settings and the
 * battlespace ring show for the sensor's forwarding state.
 * Author: gurvinny
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { WazuhStatus } from "@/lib/types";
import {
  OVERVIEW_STALE_MS, WAZUH_WORD, capsuleText, lastSentText, offText, overviewFresh, ringLevel,
  wazuhErrorText, wazuhRows, wazuhView,
  type WazuhState, type WazuhView,
} from "@/lib/wazuh";

const STATES: WazuhState[] = ["ok", "stale", "error", "off", "waiting"];

function status(over: Partial<WazuhStatus> = {}): WazuhStatus {
  return {
    enabled: true, host: "10.0.0.20", port: 514, proto: "udp", sent: 1204, failures: 0,
    last_error: null, state: "ok", reason: null, last_sent_age_s: 8, window_s: 120, ...over,
  };
}

test("wazuhView is unknown whenever the link is not live", () => {
  assert.equal(wazuhView(status(), false), "unknown");
  assert.equal(wazuhView(null, true), "unknown");
  assert.equal(wazuhView(undefined, true), "unknown");
  for (const s of STATES) assert.equal(wazuhView(status({ state: s }), true), s);
});

test("capsule text by view on desktop and phone", () => {
  const desk: Record<WazuhView, string> = {
    ok: "WAZUH", waiting: "WAZUH", unknown: "WAZUH",
    stale: "WAZUH STALE", error: "WAZUH ERROR", off: "WAZUH OFF",
  };
  const phone: Record<WazuhView, string> = {
    ok: "", waiting: "", unknown: "?", stale: "STALE", error: "ERROR", off: "OFF",
  };
  for (const v of Object.keys(desk) as WazuhView[]) {
    assert.equal(capsuleText(v, false), desk[v], `desktop ${v}`);
    assert.equal(capsuleText(v, true), phone[v], `phone ${v}`);
  }
  assert.equal(WAZUH_WORD.ok, "Sending");
  assert.equal(WAZUH_WORD.waiting, "Starting");
});

test("error text is plain English for refusal and DNS, raw otherwise", () => {
  const refused = "Refused: nothing listening on that port";
  assert.equal(wazuhErrorText("Connection refused"), refused);
  assert.equal(wazuhErrorText("[Errno 111] Connection refused"), refused);
  assert.equal(wazuhErrorText("[Errno -2] Name or service not known"), "Can't resolve host");
  assert.equal(wazuhErrorText("[Errno -3] Temporary failure in name resolution"), "Can't resolve host");
  assert.equal(wazuhErrorText("timed out"), "timed out");
  assert.equal(wazuhErrorText(null), null);
});

test("last sent text", () => {
  assert.equal(lastSentText(null), "never");
  assert.equal(lastSentText(12.3), "12s ago");
  assert.equal(lastSentText(125), "2m ago");
  assert.equal(lastSentText(7200), "2h ago");
});

test("off text by reason", () => {
  assert.equal(offText("disabled"), "Forwarding is turned off");
  assert.equal(offText("not_configured"), "No SIEM address set");
});

test("rows carry target, last sent, counts, and error only when set", () => {
  const rows = wazuhRows(status({ failures: 3, last_error: "Connection refused", state: "error" }));
  assert.deepEqual(rows.map((r) => r.label), ["target", "last sent", "sent", "error"]);
  assert.deepEqual(rows.map((r) => r.value), [
    "10.0.0.20:514/udp", "8s ago", "1,204 · 3 failed", "Refused: nothing listening on that port",
  ]);
  assert.equal(rows[3].alert, true);
  assert.ok(!rows.slice(0, 3).some((r) => r.alert), "only the error row is an alert");
  assert.deepEqual(wazuhRows(status()).map((r) => r.label), ["target", "last sent", "sent"]);
});

test("ring level follows state", () => {
  assert.equal(ringLevel(status({ state: "ok" })), "healthy");
  assert.equal(ringLevel(status({ state: "stale" })), "warn");
  assert.equal(ringLevel(status({ state: "error" })), "alert");
  assert.equal(ringLevel(status({ state: "off" })), "quiet");
  assert.equal(ringLevel(status({ state: "waiting" })), "quiet");
});

test("an overview is fresh for three polls, then stale", () => {
  const now = 1_000_000;
  assert.equal(OVERVIEW_STALE_MS, 12_000);
  assert.equal(overviewFresh(null, now), false, "never loaded");
  assert.equal(overviewFresh(now - 12_000, now), true);
  assert.equal(overviewFresh(now - 12_001, now), false);
});

test("a sensor that sends no state reads as unknown, not a crash", () => {
  const old = { ...status() } as Partial<WazuhStatus>;
  delete old.state;
  const v = wazuhView(old as WazuhStatus, true);
  assert.equal(v, "unknown");
  assert.equal(capsuleText(v, false), "WAZUH");
  assert.equal(wazuhView(status({ state: "bogus" as WazuhState }), true), "unknown");
});
