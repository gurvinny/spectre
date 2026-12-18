// Devices tab "Connected to" and "Probing for" cells (#206).
export const TARGET = "src/lib/deviceSsids.ts";
export const TESTS = "src/lib/deviceSsids.test.ts";
export const MUTATIONS = [
  ["more-count-off", "more: all.length - 1,", "more: all.length,",
   "probing shows the newest SSID and how many more"],
  ["first-not-newest", "first: all[0],", "first: all[all.length - 1],",
   "probing shows the newest SSID and how many more"],
  ["null-assoc-renders", "  if (!d.assoc_bssid) return null;\n", "",
   "no association reads as none"],
  ["unknown-ssid-null", 'ssid: d.assoc_ssid ?? "",', "ssid: d.assoc_ssid as string,",
   "association with an unknown SSID keeps the BSSID"],
  ["empty-probes-shown", "  if (all.length === 0) return null;\n", "",
   "no probes reads as none"],
  ["missing-probes-crash", "const all = d.probed_ssids ?? [];", "const all = d.probed_ssids;",
   "no probes reads as none"],
  ["link-active-scope", 'scope: "all", q: bssid', 'q: bssid',
   "the AP link opens the APs tab searched to that BSSID"],
  ["link-wrong-tab", 'tab: "aps", scope', 'tab: "devices", scope',
   "the AP link opens the APs tab searched to that BSSID"],
  ["link-drops-query", 'scope: "all", q: bssid', 'scope: "all", q: ""',
   "the AP link opens the APs tab searched to that BSSID"],
  ["aria-name-not-visible-text", "return `Connected to ${connectedText(c)},", 'return `Connected to ${c.ssid || "unknown network"},',
   "the link's accessible name contains its visible text"],
  ["unknown-text-blank", 'return c.ssid || "unknown SSID";', "return c.ssid;",
   "the cell text names the SSID, or says it is unknown"],
  ["opened-list-repeats-first", "rest: all.slice(1),", "rest: all,",
   "probing shows the newest SSID and how many more"],
];
