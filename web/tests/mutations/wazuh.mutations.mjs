// Wazuh forwarding capsule: a frozen snapshot must never read as healthy, and
// each state must say what it is.
export const TARGET = "src/lib/wazuh.ts";
export const TESTS = "src/lib/wazuh.test.ts";
export const MUTATIONS = [
  ["link-live-ignored", "  if (!fresh || !s ", "  if (!s ",
   "wazuhView is unknown whenever the link is not live"],
  ["phone-ok-gets-a-word", "    if (QUIET.has(v)) return \"\";\n", "",
   "capsule text by view on desktop and phone"],
  ["unknown-phone-blank", "    if (v === \"unknown\") return \"?\";\n", "",
   "capsule text by view on desktop and phone"],
  ["refusal-case-sensitive", "if (/refused/i.test(raw))", "if (/Refused/.test(raw))",
   "error text is plain English for refusal and DNS, raw otherwise"],
  ["dns-not-mapped", "  if (/name or service not known|name resolution|nodename nor servname/i.test(raw)) return \"Can't resolve host\";\n", "",
   "error text is plain English for refusal and DNS, raw otherwise"],
  ["error-row-always", "  if (err) rows.push(", "  rows.push(",
   "rows carry target, last sent, counts, and error only when set"],
  ["stale-is-healthy", "  if (s.state === \"stale\") return \"warn\";", "  if (s.state === \"stale\") return \"healthy\";",
   "ring level follows state"],
  ["off-reasons-swapped", "reason === \"not_configured\" ? \"No SIEM address set\" : \"Forwarding is turned off\"",
   "reason === \"disabled\" ? \"No SIEM address set\" : \"Forwarding is turned off\"",
   "off text by reason"],
  ["never-sent-shows-age", "ageS == null ? \"never\"", "ageS === undefined ? \"never\"",
   "last sent text"],
  ["stale-overview-trusted", "  return lastOkMs != null && nowMs - lastOkMs <= OVERVIEW_STALE_MS;",
   "  return lastOkMs != null;", "an overview is fresh for three polls, then stale"],
  ["stale-boundary-exclusive", "nowMs - lastOkMs <= OVERVIEW_STALE_MS", "nowMs - lastOkMs < OVERVIEW_STALE_MS",
   "an overview is fresh for three polls, then stale"],
  ["missing-state-passed-through", " || !STATES.has(s.state)) return \"unknown\";", ") return \"unknown\";",
   "a sensor that sends no state reads as unknown, not a crash"],
];
