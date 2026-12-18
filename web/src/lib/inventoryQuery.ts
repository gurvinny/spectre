/**
 * Inventory view state. The URL is the source of truth: tab, scope, search,
 * sort and filters parse from it, write back to it (defaults omitted), and map
 * one-to-one onto the inventory API, so a shared link asks the sensor the same
 * question. MAC parsing lives on the sensor; this module never parses MACs.
 * Author: gurvinny
 */
import type { InventoryCoverage, SearchResult } from "@/lib/types";

export type Tab = "aps" | "devices";
export type Scope = "active" | "archived" | "all";
export type Sort = "recent" | "rssi_desc" | "rssi_asc" | "beacons";
export type Band = "all" | "2.4" | "5";
/** Devices tab: which derived roles to list. "clients" (default) = client + AP+client. */
export type Role = "clients" | "client" | "ap" | "both" | "all";

export interface InvState {
  tab: Tab;
  scope: Scope;
  q: string;
  sort: Sort;
  band: Band;
  trusted: boolean;
  muted: boolean;
  role: Role;
  /** APs tab: leave out APs heard only through client data (URL `inferred=hide`). */
  hideInferred: boolean;
}

export const DEFAULT_INV: InvState = {
  tab: "aps", scope: "active", q: "", sort: "recent", band: "all", trusted: false, muted: false,
  role: "clients", hideInferred: false,
};

const TABS: readonly Tab[] = ["aps", "devices"];
const SCOPES: readonly Scope[] = ["active", "archived", "all"];
const SORTS: readonly Sort[] = ["recent", "rssi_desc", "rssi_asc", "beacons"];
const BANDS: readonly Band[] = ["all", "2.4", "5"];
export const ROLES: readonly Role[] = ["clients", "client", "ap", "both", "all"];

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Beacon count exists only for access points. */
function sortFor(tab: Tab, sort: Sort): Sort {
  return tab === "devices" && sort === "beacons" ? "recent" : sort;
}

export function parseInventoryParams(p: URLSearchParams): InvState {
  const tab = pick(p.get("tab"), TABS, DEFAULT_INV.tab);
  return {
    tab,
    scope: pick(p.get("scope"), SCOPES, DEFAULT_INV.scope),
    q: p.get("q") ?? "",
    sort: sortFor(tab, pick(p.get("sort"), SORTS, DEFAULT_INV.sort)),
    band: pick(p.get("band"), BANDS, DEFAULT_INV.band),
    trusted: p.get("trusted") === "1",
    muted: p.get("muted") === "1",
    role: pick(p.get("role"), ROLES, DEFAULT_INV.role),
    hideInferred: p.get("inferred") === "hide",
  };
}

/** "" for the defaults, else "?..." with keys in a fixed order. */
export function toInventoryParams(s: InvState): string {
  const p = new URLSearchParams();
  if (s.tab !== DEFAULT_INV.tab) p.set("tab", s.tab);
  if (s.scope !== DEFAULT_INV.scope) p.set("scope", s.scope);
  if (s.q) p.set("q", s.q);
  if (s.sort !== DEFAULT_INV.sort) p.set("sort", s.sort);
  if (s.band !== DEFAULT_INV.band) p.set("band", s.band);
  if (s.trusted) p.set("trusted", "1");
  if (s.muted) p.set("muted", "1");
  if (s.role !== DEFAULT_INV.role) p.set("role", s.role);
  if (s.hideInferred) p.set("inferred", "hide");
  const qs = p.toString();
  return qs ? `?${qs}` : "";
}

export function apiPath(kind: Tab, s: InvState): string {
  const p = new URLSearchParams({ scope: s.scope });
  if (s.q.trim()) p.set("q", s.q);
  const sort = sortFor(kind, s.sort);
  if (sort !== "recent") p.set("sort", sort);
  if (s.band !== "all") p.set("band", s.band);
  if (kind === "aps" && s.trusted) p.set("trusted", "1");
  if (kind === "devices" && s.muted) p.set("muted", "1");
  if (kind === "devices" && s.role !== DEFAULT_INV.role) p.set("role", s.role);
  if (kind === "aps" && s.hideInferred) p.set("inferred", "hide");
  return `${kind === "aps" ? "/api/access-points" : "/api/devices"}?${p.toString()}`;
}

/** The filter button's visible text. */
export const FILTER_TRIGGER_TEXT = "Sort & filter";

/** The filter button's accessible name: its visible text, then the badge count
 * and what it counts, so the name contains what is on screen (WCAG 2.5.3). */
export function filterTriggerLabel(active: number): string {
  return active > 0 ? `${FILTER_TRIGGER_TEXT} ${active} active` : FILTER_TRIGGER_TEXT;
}

/** Choices off their default on the current tab: the "Sort & filter" badge. */
export function activeFilterCount(s: InvState): number {
  const flag = s.tab === "aps" ? s.trusted : s.muted;
  const role = s.tab === "devices" && s.role !== DEFAULT_INV.role;
  const inferred = s.tab === "aps" && s.hideInferred;
  return (sortFor(s.tab, s.sort) !== "recent" ? 1 : 0) + (s.band !== "all" ? 1 : 0) + (flag ? 1 : 0) +
    (role ? 1 : 0) + (inferred ? 1 : 0);
}

/** "aabbcc" -> "AA:BB:CC" (works for partial MACs too). */
export function formatMac(norm: string): string {
  return (norm.toUpperCase().match(/.{1,2}/g) ?? []).join(":");
}

export const MAX_LISTED_MACS = 64;

export function coverageText(c: InventoryCoverage, filtersActive: boolean): string {
  const elsewhere = new Set(c.other_tab);
  const notFound = c.missing.filter((m) => !elsewhere.has(m));
  const hit = c.asked - c.missing.length;
  let text = `${hit} of ${c.asked} matched`;
  if (notFound.length > 0) {
    if (filtersActive) text += " with these filters";
    text += ` · not found: ${notFound.map(formatMac).join(", ")}`;
  }
  if (c.truncated) text += ` · list cut to the first ${MAX_LISTED_MACS} MACs`;
  return text;
}

export function otherTabText(n: number, other: Tab): string {
  if (other === "aps") return n === 1 ? "1 is an access point →" : `${n} are access points →`;
  return n === 1 ? "1 is a device →" : `${n} are devices →`;
}

/**
 * A text input strips newlines on paste, gluing a one-per-line MAC list into one
 * word. Returns the text with newline runs turned into single spaces, or null
 * when there is nothing to fix (let the browser paste as usual).
 */
export function pasteAsLine(text: string): string | null {
  if (!/[\r\n]/.test(text)) return null;
  return text.replace(/[\r\n]+/g, " ").trim();
}

/** ⌘K: with 2+ MACs, a row that opens them all in Inventory (APs tab only when every inventory hit is an AP). */
export function openAllTarget(macs: string[], results: SearchResult[], q: string): string | null {
  if (macs.length < 2) return null;
  const inventory = results.filter((r) => r.kind === "device" || r.kind === "ap");
  const tab: Tab = inventory.length > 0 && inventory.every((r) => r.kind === "ap") ? "aps" : "devices";
  return `/inventory${toInventoryParams({ ...DEFAULT_INV, tab, scope: "all", q })}`;
}

/**
 * The optimistic view state after the URL changes. `ours` holds every query
 * string this page has asked router.replace for. An older write of ours landing
 * late keeps the newer choice on screen; the pending state's own URL settles it;
 * a URL we never wrote (back/forward, a pasted link) replaces it.
 */
export function nextPending(pending: InvState | null, fromUrl: InvState, ours: ReadonlySet<string>): InvState | null {
  if (!pending) return null;
  const url = toInventoryParams(fromUrl);
  if (url === toInventoryParams(pending) || !ours.has(url)) return null;
  return pending;
}
