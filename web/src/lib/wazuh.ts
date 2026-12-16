/**
 * Wazuh forwarding as the console shows it. The sensor works out the state;
 * this only maps it to words, and says "unknown" when the console has lost the
 * sensor, so a frozen snapshot never reads as healthy.
 * Author: gurvinny
 */
import { timeAgo } from "@/lib/format";
import type { WazuhStatus } from "@/lib/types";

export type WazuhState = WazuhStatus["state"];
export type WazuhView = WazuhState | "unknown";
export type RingLevel = "quiet" | "healthy" | "warn" | "alert";

export const WAZUH_WORD: Record<WazuhView, string> = {
  ok: "Sending", stale: "Stale", error: "Error", off: "Off", waiting: "Starting", unknown: "Unknown",
};

const STATES: ReadonlySet<string> = new Set(["ok", "stale", "error", "off", "waiting"]);

/**
 * `fresh` is false when the console cannot trust its copy: the stream is down,
 * or the overview poll has not succeeded lately (sensor hung, session expired).
 * A sensor older than this console sends no state: unknown, not a crash.
 */
export function wazuhView(s: WazuhStatus | null | undefined, fresh: boolean): WazuhView {
  if (!fresh || !s || !STATES.has(s.state)) return "unknown";
  return s.state;
}

/** The overview is polled every 4 s; three missed polls and it is stale. */
export const OVERVIEW_STALE_MS = 12_000;

export function overviewFresh(lastOkMs: number | null, nowMs: number): boolean {
  return lastOkMs != null && nowMs - lastOkMs <= OVERVIEW_STALE_MS;
}

/** Healthy or not-yet-known states stay quiet; a problem names itself. */
const QUIET: ReadonlySet<WazuhView> = new Set(["ok", "waiting"]);

export function capsuleText(v: WazuhView, phone: boolean): string {
  if (phone) {
    if (QUIET.has(v)) return "";
    if (v === "unknown") return "?";
    return WAZUH_WORD[v].toUpperCase();
  }
  if (QUIET.has(v) || v === "unknown") return "WAZUH";
  return `WAZUH ${WAZUH_WORD[v].toUpperCase()}`;
}

export function wazuhErrorText(raw: string | null): string | null {
  if (raw == null) return null;
  if (/refused/i.test(raw)) return "Refused: nothing listening on that port";
  if (/name or service not known|name resolution|nodename nor servname/i.test(raw)) return "Can't resolve host";
  return raw;
}

export function lastSentText(ageS: number | null): string {
  return ageS == null ? "never" : `${timeAgo(0, ageS)} ago`;
}

export function offText(reason: WazuhStatus["reason"]): string {
  return reason === "not_configured" ? "No SIEM address set" : "Forwarding is turned off";
}

export function wazuhRows(s: WazuhStatus): { label: string; value: string; alert?: boolean }[] {
  const rows: { label: string; value: string; alert?: boolean }[] = [
    { label: "target", value: `${s.host}:${s.port}/${s.proto}` },
    { label: "last sent", value: lastSentText(s.last_sent_age_s) },
    { label: "sent", value: `${s.sent.toLocaleString("en-US")} · ${s.failures} failed` },
  ];
  const err = wazuhErrorText(s.last_error);
  if (err) rows.push({ label: "error", value: err, alert: true });
  return rows;
}

export function ringLevel(s: WazuhStatus): RingLevel {
  if (s.state === "ok") return "healthy";
  if (s.state === "stale") return "warn";
  if (s.state === "error") return "alert";
  return "quiet";
}
