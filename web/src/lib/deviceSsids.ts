/**
 * Devices tab cells for #206: the AP a device is connected to (from data
 * frames, resolved by the sensor) and the networks it probes for. These are
 * different facts; the old "Last SSID" mixed them. Returns plain strings for
 * React text nodes; nothing here builds HTML.
 * Author: gurvinny
 */
import { DEFAULT_INV, toInventoryParams } from "@/lib/inventoryQuery";
import type { Device } from "@/lib/types";

export interface ConnectedLabel {
  /** The AP's SSID, or "" when the sensor has not heard it (hidden or no beacon). */
  ssid: string;
  bssid: string;
}

export interface ProbingLabel {
  first: string;
  /** How many more probed SSIDs than the first. */
  more: number;
  /** The probed SSIDs after the first: what an opened "+N" list adds. */
  rest: string[];
  all: string[];
}

export function connectedLabel(d: Device): ConnectedLabel | null {
  if (!d.assoc_bssid) return null;
  return { ssid: d.assoc_ssid ?? "", bssid: d.assoc_bssid };
}

/** The visible cell text: the SSID, or "unknown SSID" when the sensor has none. */
export function connectedText(c: ConnectedLabel): string {
  return c.ssid || "unknown SSID";
}

/** The link's accessible name. It contains the visible text (WCAG 2.5.3). */
export function connectedAriaLabel(c: ConnectedLabel): string {
  return `Connected to ${connectedText(c)}, ${c.bssid}: open in Access points`;
}

export function probingLabel(d: Device): ProbingLabel | null {
  const all = d.probed_ssids ?? [];
  if (all.length === 0) return null;
  return { first: all[0], more: all.length - 1, rest: all.slice(1), all };
}

/** The Inventory URL of the APs tab searched to one BSSID, in every scope. */
export function apLinkHref(bssid: string): string {
  return `/inventory${toInventoryParams({ ...DEFAULT_INV, tab: "aps", scope: "all", q: bssid })}`;
}
