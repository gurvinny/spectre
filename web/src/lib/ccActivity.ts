/**
 * Command Center with nothing detected: which layout row A uses, the recent
 * activity that fills it (cleared detections, new access points, new devices)
 * and the all-clear status card. Author: gurvinny
 */
import { detectionId } from "@/lib/commandCenter";
import { timeAgo } from "@/lib/format";
import type { AccessPoint, Device, Threat } from "@/lib/types";

export type CcMode = "queue" | "clear";

/**
 * "clear" when no detection falls inside the window (`since`, epoch seconds).
 * The severity filter is deliberately not consulted: a filter that hides every
 * row keeps the queue, so the filter control stays on screen.
 */
export function ccMode(threats: Threat[], since: number): CcMode {
  return threats.some((t) => t.ts >= since) ? "queue" : "clear";
}

export type ActivityKind = "cleared" | "ap" | "device" | "random";

export interface ActivityRow {
  key: string;
  ts: number;
  kind: ActivityKind;
  title: string;
  detail: string;
  count?: number;
}

/** How far back new access points and devices are listed. */
export const ACTIVITY_LOOKBACK_S = 86400;
const HOUR_S = 3600;

const joined = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/**
 * Activity rows, newest first: detections older than the window, plus access
 * points and devices first seen within the lookback. Devices with a random
 * (rotating) MAC are collapsed to one counted row per clock hour so a busy
 * room does not flood the list.
 */
export function recentActivity(i: {
  threats: Threat[];
  aps: AccessPoint[];
  devices: Device[];
  since: number;
  now: number;
}): ActivityRow[] {
  const from = i.now - ACTIVITY_LOOKBACK_S;
  const rows: ActivityRow[] = [];

  for (const t of i.threats) {
    if (t.ts >= i.since) continue;
    rows.push({
      key: `t:${t.id ?? `${t.rule}@${t.ts}`}`,
      ts: t.ts,
      kind: "cleared",
      title: t.title,
      detail: joined([detectionId(t.id), t.ssid, t.band]),
    });
  }

  for (const a of i.aps) {
    if (a.first_seen < from) continue;
    rows.push({
      key: `a:${a.bssid}`,
      ts: a.first_seen,
      kind: "ap",
      // An inferred AP (#207) has no SSID because no beacon was heard, not a hidden one.
      title: a.observed_via === "data" ? "Inferred AP, no beacon heard" : a.ssid || "Hidden network",
      detail: joined([a.bssid, a.band, a.last_rssi != null ? `${a.last_rssi} dBm` : null]),
    });
  }

  const buckets = new Map<number, { ts: number; count: number }>();
  for (const d of i.devices) {
    if (d.first_seen < from) continue;
    if (d.is_random) {
      const hour = Math.floor(d.first_seen / HOUR_S);
      const b = buckets.get(hour);
      if (b) {
        b.count += 1;
        b.ts = Math.max(b.ts, d.first_seen);
      } else {
        buckets.set(hour, { ts: d.first_seen, count: 1 });
      }
      continue;
    }
    rows.push({
      key: `d:${d.mac}`,
      ts: d.first_seen,
      kind: "device",
      title: "New device",
      detail: joined([d.mac, d.last_probed_ssid ? `probing ${d.last_probed_ssid}` : null,
        d.last_rssi != null ? `${d.last_rssi} dBm` : null]),
    });
  }
  for (const [hour, b] of buckets) {
    rows.push({
      key: `r:${hour}`,
      ts: b.ts,
      kind: "random",
      title: `${b.count} new device${b.count === 1 ? "" : "s"}`,
      detail: "random MAC",
      count: b.count,
    });
  }

  return rows.sort((a, b) => b.ts - a.ts || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** GET /api/devices returns at most this many (most recently seen first). */
export const DEVICE_FETCH_LIMIT = 500;

export interface AirspaceStatus {
  last: Threat | null;
  quietFor: string;
  newDevices1h: number;
  newAps1h: number;
  /** The device list hit the fetch limit, so counts from it are a floor. */
  devicesCapped: boolean;
}

/** The all-clear card: newest detection, how long it has been quiet, and what is new this hour. */
export function airspaceStatus(i: {
  threats: Threat[];
  aps: AccessPoint[];
  devices: Device[];
  now: number;
}): AirspaceStatus {
  let last: Threat | null = null;
  for (const t of i.threats) if (!last || t.ts > last.ts) last = t;
  const hourAgo = i.now - HOUR_S;
  return {
    last,
    quietFor: last ? timeAgo(last.ts, i.now) : "no detections yet",
    newDevices1h: i.devices.filter((d) => d.first_seen >= hourAgo).length,
    newAps1h: i.aps.filter((a) => a.first_seen >= hourAgo).length,
    devicesCapped: i.devices.length >= DEVICE_FETCH_LIMIT,
  };
}
