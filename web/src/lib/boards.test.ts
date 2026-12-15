/**
 * Board health panel logic.
 * Author: gurvinny
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ackText, boardLink, buildSetCommand, fmtFrac, fmtPct, fmtRate, levelColor, linkStat, linkText,
  liveness, loadLevel, lossLevel, malformedLevel, parseChannels, pushSample, rxRates, RATE_SAMPLES,
  bandInName, chartStats, firmwareHead, historyRates, historySpanS, notCapturing, radioLine, resetNote,
  RESTART_FLAG_MS, sectionLevels, smoothPath, worstLevel,
} from "@/lib/boards";
import type { Board, BoardHealth } from "@/lib/types";

test("liveness ages a board from live to stale to silent", () => {
  assert.equal(liveness(null, 1000), "silent");
  // Never seen is silent even right after the epoch, not "seen at 0".
  assert.equal(liveness(null, 10), "silent");
  assert.equal(liveness(1000, 1000), "live");
  assert.equal(liveness(970, 1000), "live");
  assert.equal(liveness(969, 1000), "stale");
  assert.equal(liveness(880, 1000), "stale");
  assert.equal(liveness(879, 1000), "silent");
});

test("loss and load levels have their own thresholds", () => {
  assert.equal(lossLevel(null), "none");
  assert.equal(lossLevel(0.49), "ok");
  assert.equal(lossLevel(0.5), "warn");
  assert.equal(lossLevel(1.99), "warn");
  assert.equal(lossLevel(2), "crit");
  assert.equal(loadLevel(0.69), "ok");
  assert.equal(loadLevel(0.7), "warn");
  assert.equal(loadLevel(0.9), "crit");
  assert.equal(loadLevel(Number.NaN), "none");
});

test("level colours", () => {
  assert.equal(levelColor("ok"), "var(--color-phosphor)");
  assert.equal(levelColor("live"), "var(--color-phosphor)");
  assert.equal(levelColor("warn"), "var(--color-rf-amber)");
  assert.equal(levelColor("stale"), "var(--color-rf-amber)");
  assert.equal(levelColor("crit"), "var(--color-alert)");
  assert.equal(levelColor("silent"), "var(--color-alert)");
  assert.equal(levelColor("none"), "var(--color-ink-mute)");
});

test("percent formatting shows a dash for unknown", () => {
  assert.equal(fmtPct(null), "—");
  assert.equal(fmtPct(3.456), "3.5%");
  assert.equal(fmtPct(3.456, 2), "3.46%");
  assert.equal(fmtFrac(0.5), "50%");
  assert.equal(fmtFrac(null), "—");
});

test("parseChannels reads commas and spaces, blank leaves the list alone", () => {
  assert.deepEqual(parseChannels(""), { ok: true, value: undefined });
  assert.deepEqual(parseChannels("  "), { ok: true, value: undefined });
  assert.deepEqual(parseChannels("1, 6 11"), { ok: true, value: [1, 6, 11] });
  assert.deepEqual(parseChannels("36,40,"), { ok: true, value: [36, 40] });
});

test("parseChannels rejects junk, duplicates and too many", () => {
  for (const bad of ["1,x", "6.5", "-1", "1e2"]) {
    assert.equal(parseChannels(bad).ok, false, bad);
  }
  const dup = parseChannels("1,6,1");
  assert.equal(dup.ok, false);
  assert.match((dup as { error: string }).error, /twice/);
  const many = Array.from({ length: 33 }, (_, i) => i + 1).join(",");
  assert.equal(parseChannels(many).ok, false);
  const max = Array.from({ length: 32 }, (_, i) => i + 1).join(",");
  assert.equal(parseChannels(max).ok, true);
});

test("buildSetCommand sends only filled fields", () => {
  assert.deepEqual(buildSetCommand({ channels: "36,40", dwell: "", pin: "" }),
    { ok: true, value: { cmd: "set", channels: [36, 40] } });
  assert.deepEqual(buildSetCommand({ channels: "", dwell: "250", pin: "0" }),
    { ok: true, value: { cmd: "set", dwell_ms: 250, pin: 0 } });
});

test("buildSetCommand enforces the dwell range and refuses an empty form", () => {
  assert.equal(buildSetCommand({ channels: "", dwell: "49", pin: "" }).ok, false);
  assert.equal(buildSetCommand({ channels: "", dwell: "50", pin: "" }).ok, true);
  assert.equal(buildSetCommand({ channels: "", dwell: "5000", pin: "" }).ok, true);
  assert.equal(buildSetCommand({ channels: "", dwell: "5001", pin: "" }).ok, false);
  assert.equal(buildSetCommand({ channels: "", dwell: "2.5", pin: "" }).ok, false);
  assert.equal(buildSetCommand({ channels: "", dwell: "250.5", pin: "" }).ok, false);
  assert.equal(buildSetCommand({ channels: "", dwell: "", pin: "x" }).ok, false);
  // A bad channel list fails the command even when another field is fine.
  const dup = buildSetCommand({ channels: "1,1", dwell: "250", pin: "" });
  assert.equal(dup.ok, false);
  assert.match((dup as { error: string }).error, /twice/);
  const empty = buildSetCommand({ channels: " ", dwell: "", pin: "" });
  assert.deepEqual(empty, { ok: false, error: "nothing to change" });
});

test("ackText says what the board answered", () => {
  assert.equal(ackText(null), "no reply yet");
  assert.equal(ackText({ cmd: "set", ok: true, received_at: 1 }), "set ok");
  assert.equal(ackText({ cmd: "set", ok: false, err: "bad dwell", received_at: 1 }),
    "set refused: bad dwell");
  assert.equal(ackText({ received_at: 1 }), "command refused: unknown error");
});

test("any line that did not parse is a warning, never critical", () => {
  assert.equal(malformedLevel(null), "none");
  assert.equal(malformedLevel(0), "ok");
  assert.equal(malformedLevel(1), "warn");
  assert.equal(malformedLevel(1e9), "warn");
});

const health = (over: Partial<BoardHealth> = {}): BoardHealth => ({
  rx_total: null, emitted: null, lost: null, loss_pct: null, drops: {}, uart_bps: null,
  uart_load: null, queue_fill: null, heap: null, heap_min: null, temp_c: null, uptime_ms: null,
  ...over,
});
const fwOf = (over: Partial<NonNullable<Board["firmware"]>> = {}): Board["firmware"] => ({
  chip: "esp32c5", fw: "v2", ver: "2.1.0", elf_sha: null, reset: null, baud: 921600, caps: null,
  booted_at: null, ...over,
});

test("telemetry names the link first, then the boot line, else it is a UART", () => {
  assert.equal(boardLink({ health: health({ link: "usb" }), firmware: fwOf({ link: "uart" }) }), "usb");
  assert.equal(boardLink({ health: health({ link: "uart" }), firmware: fwOf({ link: "usb" }) }), "uart");
  assert.equal(boardLink({ health: health(), firmware: fwOf({ link: "usb" }) }), "usb");
  assert.equal(boardLink({ health: health({ link: null }), firmware: fwOf({ link: "usb" }) }), "usb");
  assert.equal(boardLink({ health: health(), firmware: fwOf() }), "uart");
  assert.equal(boardLink({ health: health(), firmware: null }), "uart");
});

test("a USB board shows throughput and refused lines, never a UART load", () => {
  const s = linkStat({
    health: health({ link: "usb", usb_bps: 6400, drop_usb: 860, uart_load: 0.95, queue_fill: 0.035 }),
    firmware: fwOf({ link: "usb" }),
  });
  assert.deepEqual(s, {
    label: "USB link", value: "6.4 KB/s", level: "none",
    sub: "queue peak 4% · 860 refused since boot",
  });
  assert.equal(linkStat({ health: health({ link: "usb" }), firmware: null }).sub, undefined);
  assert.equal(linkStat({ health: health({ link: "usb", drop_usb: 0 }), firmware: null }).sub,
    "0 refused since boot");
  assert.equal(linkStat({ health: health({ link: "usb", queue_fill: 0.5 }), firmware: null }).sub,
    "queue peak 50%");
});

test("a UART board shows its load against the line rate", () => {
  assert.deepEqual(linkStat({ health: health({ uart_load: 0.92, queue_fill: 0.86 }), firmware: fwOf() }), {
    label: "UART load", value: "92%", level: "crit", sub: "queue peak 86%",
  });
  assert.deepEqual(linkStat({ health: health({ uart_load: 0.1 }), firmware: fwOf() }),
    { label: "UART load", value: "10%", level: "ok", sub: undefined });
});

test("rates read in bytes or kilobytes per second", () => {
  assert.equal(fmtRate(null), "—");
  assert.equal(fmtRate(undefined), "—");
  assert.equal(fmtRate(Number.NaN), "—");
  assert.equal(fmtRate(0), "0 B/s");
  assert.equal(fmtRate(999.4), "999 B/s");
  assert.equal(fmtRate(1000), "1.0 KB/s");
  assert.equal(fmtRate(87_600), "87.6 KB/s");
});

test("the firmware cell names native USB instead of a baud it does not use", () => {
  assert.equal(linkText({ health: health({ link: "usb" }), firmware: fwOf() }), "native USB");
  assert.equal(linkText({ health: health(), firmware: fwOf() }), "921600 baud");
  assert.equal(linkText({ health: health(), firmware: fwOf({ baud: null }) }), "baud ?");
  assert.equal(linkText({ health: health(), firmware: null }), "baud ?");
});

test("a counter reading is kept only when the counter moved forward in time", () => {
  const a = pushSample([], { t: 10, rx: 100 });
  assert.deepEqual(a, [{ t: 10, rx: 100 }]);
  assert.equal(pushSample(a, { t: 15, rx: 100 }), a);
  assert.equal(pushSample(a, { t: 10, rx: 200 }), a);
  assert.equal(pushSample(a, { t: 5, rx: 200 }), a);
  assert.deepEqual(pushSample(a, { t: 15, rx: 150 }), [{ t: 10, rx: 100 }, { t: 15, rx: 150 }]);
});

test("a counter that goes down restarts the series", () => {
  const a = [{ t: 10, rx: 100 }, { t: 15, rx: 150 }];
  assert.deepEqual(pushSample(a, { t: 20, rx: 30 }), [{ t: 20, rx: 30 }]);
});

test("the series keeps the newest readings up to the cap", () => {
  let s: { t: number; rx: number }[] = [];
  for (let i = 1; i <= RATE_SAMPLES + 5; i++) s = pushSample(s, { t: i, rx: i * 10 });
  assert.equal(s.length, RATE_SAMPLES);
  assert.equal(s[s.length - 1].t, RATE_SAMPLES + 5);
  assert.equal(s[0].t, 6);
  assert.equal(pushSample([{ t: 1, rx: 1 }, { t: 2, rx: 2 }], { t: 3, rx: 3 }, 2)[0].t, 2);
});

test("rates are frames per second between readings", () => {
  assert.deepEqual(rxRates([{ t: 0, rx: 0 }, { t: 5, rx: 250 }, { t: 10, rx: 300 }]), [50, 10]);
  assert.deepEqual(rxRates([{ t: 0, rx: 0 }]), []);
  assert.deepEqual(rxRates([]), []);
  assert.deepEqual(rxRates([{ t: 5, rx: 0 }, { t: 5, rx: 10 }]), []);
});

const boardOf = (over: Partial<Board> = {}): Board => ({
  sensor_id: "ttyACM0", band: "5GHz", last_seen: 100, controllable: true,
  firmware: fwOf({ link: "usb" }),
  plan: { channels: "36-165", dwell_ms: 200, pin: 0, filter: null, dedup: null, ap_info_s: null },
  health: health({ link: "usb", loss_pct: 0, uart_load: null, queue_fill: 0.1, uptime_ms: 3_600_000 }),
  last_cmd: null, last_ack: null, malformed_lines: 0, rx_history: [],
  ...over,
});

test("stored readings fold into rates, keeping a repeated counter as zero", () => {
  assert.deepEqual(historyRates([{ t: 0, rx: 0 }, { t: 10, rx: 100 }, { t: 20, rx: 100 }, { t: 30, rx: 300 }]),
    [10, 0, 20]);
  assert.deepEqual(historyRates(undefined), []);
  assert.deepEqual(historyRates([]), []);
});

test("a reading at the same time as the last one is dropped", () => {
  assert.deepEqual(historyRates([{ t: 0, rx: 0 }, { t: 10, rx: 100 }, { t: 10, rx: 105 }, { t: 20, rx: 200 }]),
    [10, 10]);
});

test("readings out of order are sorted by time first", () => {
  assert.deepEqual(historyRates([{ t: 20, rx: 300 }, { t: 0, rx: 0 }, { t: 10, rx: 100 }]), [10, 20]);
});

test("a counter that went down restarts the history series", () => {
  assert.deepEqual(historyRates([{ t: 0, rx: 500 }, { t: 10, rx: 600 }, { t: 20, rx: 10 }, { t: 30, rx: 30 }]),
    [2]);
});

test("not capturing needs the last three rates at zero", () => {
  assert.equal(notCapturing([5, 0, 0]), false);
  assert.equal(notCapturing([5, 0, 0, 0]), true);
  assert.equal(notCapturing([0, 0, 0]), true);
  assert.equal(notCapturing([0, 0]), false);
  assert.equal(notCapturing([0, 0, 0, 1]), false);
  assert.equal(notCapturing([]), false);
});

test("history span is the first to last reading", () => {
  assert.equal(historySpanS([]), null);
  assert.equal(historySpanS(undefined), null);
  assert.equal(historySpanS([{ t: 5, rx: 1 }]), null);
  assert.equal(historySpanS([{ t: 5, rx: 1 }, { t: 100, rx: 2 }, { t: 245, rx: 3 }]), 240);
});

test("chart stats: current, average, peak and the change against the average", () => {
  assert.deepEqual(chartStats([]), { current: null, avg: null, peak: null, vsAvgPct: null });
  assert.deepEqual(chartStats([100, 200, 300]), { current: 300, avg: 200, peak: 300, vsAvgPct: 50 });
  assert.deepEqual(chartStats([300, 200, 100]), { current: 100, avg: 200, peak: 300, vsAvgPct: -50 });
  assert.equal(chartStats([0, 0]).vsAvgPct, null);
});

test("the smooth path runs through every point", () => {
  assert.equal(smoothPath([]), "");
  assert.equal(smoothPath([[0, 10]]), "");
  const d = smoothPath([[0, 10], [100, 10]]);
  assert.ok(d.startsWith("M0.00,10.00C"), d);
  assert.ok(d.endsWith("100.00,10.00"), d);
  assert.equal(smoothPath([[0, 0], [50, 20], [100, 0]]).match(/C/g)?.length, 2);
  // Catmull-Rom: the first control point leans toward the next point by a sixth.
  assert.ok(smoothPath([[0, 0], [60, 60], [120, 0]]).startsWith("M0.00,0.00C10.00,10.00 "));
});

test("the radio line says pinned or hopping, with the dwell", () => {
  const plan = boardOf().plan;
  assert.equal(radioLine({ ...plan, pin: 36, channels: "1-13", dwell_ms: 300 }), "Pinned on ch 36 · 300 ms dwell");
  assert.equal(radioLine({ ...plan, pin: 0, channels: "1-13", dwell_ms: 300 }), "Hopping ch 1-13 · 300 ms dwell");
  assert.equal(radioLine({ ...plan, pin: null, channels: null, dwell_ms: null }), "Hopping all channels");
  assert.equal(radioLine({ ...plan, pin: null, channels: "", dwell_ms: 0 }), "Hopping all channels · 0 ms dwell");
});

test("the firmware subtitle names chip, version and link, with the build in the tooltip", () => {
  assert.deepEqual(firmwareHead({ firmware: fwOf({ chip: "ESP32-C5", link: "usb", elf_sha: "abc123" }),
    health: health({ link: "usb" }) }),
  { parts: ["ESP32-C5", "fw 2.1.0", "native USB"], title: "build abc123" });
  assert.deepEqual(firmwareHead({ firmware: fwOf({ chip: "ESP32-C5", baud: 921600 }), health: health() }),
    { parts: ["ESP32-C5", "fw 2.1.0", "UART 921600 baud"], title: "" });
  assert.deepEqual(firmwareHead({ firmware: fwOf({ chip: null, ver: null, baud: null }), health: health() }),
    { parts: ["original firmware", "UART"], title: "" });
  assert.deepEqual(firmwareHead({ firmware: null, health: health() }), { parts: ["no boot line yet"], title: "" });
});

test("a restart is flagged only for abnormal reasons", () => {
  const up = 60_000;
  for (const r of ["poweron", "software", "usb", "external", "jtag"]) assert.equal(resetNote(r, up), null, r);
  assert.equal(resetNote(null, up), null);
  assert.equal(resetNote(undefined, up), null);
  assert.equal(resetNote("panic", up), "crash");
  for (const r of ["int_wdt", "task_wdt", "wdt"]) assert.equal(resetNote(r, up), "watchdog (hang)", r);
  assert.equal(resetNote("brownout", up), "power dip");
  assert.equal(resetNote("other", up), "unknown cause");
  assert.equal(resetNote("sdio", up), "unknown cause");
});

test("a restart is flagged only during the board's first day back", () => {
  assert.equal(RESTART_FLAG_MS, 86_400_000);
  assert.equal(resetNote("panic", 86_399_999), "crash");
  assert.equal(resetNote("panic", 86_400_000), null);
  assert.equal(resetNote("panic", null), null);
  assert.equal(resetNote("panic", undefined), null);
});

test("the worst level wins", () => {
  assert.equal(worstLevel("ok", "warn"), "warn");
  assert.equal(worstLevel("warn", "crit"), "crit");
  assert.equal(worstLevel("crit", "ok"), "crit");
  assert.equal(worstLevel("none"), "ok");
  assert.equal(worstLevel(), "ok");
});

test("section levels for a healthy board are all ok", () => {
  assert.deepEqual(sectionLevels(boardOf()), { throughput: "ok", link: "ok", health: "ok" });
});

test("section levels take each section's worst figure", () => {
  const b = boardOf({
    firmware: fwOf({ reset: "panic" }),
    health: health({ loss_pct: 1.24, uart_load: 0.91, queue_fill: 0.93, uptime_ms: 60_000 }),
    malformed_lines: 3,
  });
  assert.deepEqual(sectionLevels(b), { throughput: "warn", link: "crit", health: "warn" });
  assert.equal(sectionLevels(boardOf({ health: health({ link: "usb", queue_fill: 0.95 }) })).link, "crit");
  assert.equal(sectionLevels(boardOf({ malformed_lines: 2 })).health, "warn");
  assert.equal(sectionLevels(boardOf({ firmware: fwOf({ reset: "brownout" }),
    health: health({ uptime_ms: 1000 }) })).health, "warn");
});

test("a frozen counter marks throughput", () => {
  const rx_history = [0, 10, 20, 30, 40].map((t) => ({ t, rx: 777 }));
  assert.equal(sectionLevels(boardOf({ rx_history })).throughput, "warn");
});

test("the band is named only when the board id does not already say it", () => {
  assert.equal(bandInName("sim-2.4GHz", "2.4GHz"), true);
  assert.equal(bandInName("SIM-5ghz", "5GHz"), true);
  assert.equal(bandInName("ttyACM0", "5GHz"), false);
  // A digit in a device name is not a band: ttyUSB5 is not "5GHz".
  assert.equal(bandInName("ttyUSB5", "5GHz"), false);
  assert.equal(bandInName("x", null), false);
});
