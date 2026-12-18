/**
 * Inventory — access points and client devices in one place. Access points carry
 * one-click evil-twin allowlisting (Trust); devices carry per-device anomaly muting
 * (Mute). A segmented control switches views; a scope control shows Active (recently
 * seen), Archived (aged out but retained) or All. Search, sort and filters run on
 * the sensor, before its row limit, and the whole view lives in the URL
 * (?tab&scope&q&sort&band&trusted&muted), so a link reproduces it exactly and the
 * global search can jump straight to a result or a pasted MAC list. Author: gurvinny
 */
"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck, ShieldPlus, Bell, BellOff } from "lucide-react";
import { usePoll } from "@/hooks/usePoll";
import { useDebounce } from "@/hooks/useDebounce";
import { api } from "@/lib/api";
import { Panel, Pill, Empty, Screen, SectionHeader } from "@/components/ui";
import { InventoryControls } from "@/components/inventory/InventoryControls";
import { CoverageLine } from "@/components/inventory/CoverageLine";
import { rssiColor, timeAgo, bandColor } from "@/lib/format";
import { apLinkHref, connectedAriaLabel, connectedLabel, connectedText, probingLabel } from "@/lib/deviceSsids";
import {
  activeFilterCount, apiPath, nextPending, parseInventoryParams, toInventoryParams,
  type InvState, type Scope, type Tab,
} from "@/lib/inventoryQuery";
import type { AccessPoint, AccessPointsResponse, Device, DevicesResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

const SCOPES: { id: Scope; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "archived", label: "Archived" },
  { id: "all", label: "All" },
];

/** How long the search box waits after the last keystroke before it searches. */
const SEARCH_DEBOUNCE_MS = 250;

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <Inventory />
    </Suspense>
  );
}

// One empty list for "not loaded yet": a fresh [] each render would read as new data
// to the tables and drop an optimistic Trust or Mute click.
const NONE: never[] = [];

function Inventory() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const fromUrl = useMemo(() => parseInventoryParams(new URLSearchParams(params.toString())), [params]);
  // router.replace lands a beat later; until it does, show the choice just made, so a
  // controlled radio or checkbox never flips back for a frame.
  const [pending, setPending] = useState<InvState | null>(null);
  const ours = useRef(new Set<string>());
  useEffect(() => setPending((p) => nextPending(p, fromUrl, ours.current)), [fromUrl]);
  useEffect(() => {
    if (pending === null) ours.current.clear();
  }, [pending]);
  const state = pending ?? fromUrl;
  // Two writes in one tick (before a re-render) must build on each other, not on the
  // same render's state.
  const latest = useRef(state);
  useEffect(() => {
    latest.current = state;
  }, [state]);

  const write = useCallback(
    (patch: Partial<InvState>) => {
      const next = { ...latest.current, ...patch };
      if (next.tab === "devices" && next.sort === "beacons") next.sort = "recent";
      latest.current = next;
      const qs = toInventoryParams(next);
      ours.current.add(qs);
      setPending(next);
      // replace, not push: a filter change or keystroke is not a step for the back button.
      router.replace(pathname + qs, { scroll: false });
    },
    [router, pathname],
  );

  // The box updates on every keystroke; the URL (and so the query) follows after a pause.
  const [qInput, setQInput] = useState(state.q);
  const debouncedQ = useDebounce(qInput, SEARCH_DEBOUNCE_MS);
  const written = useRef(state.q);
  useEffect(() => {
    if (debouncedQ === state.q) return;
    written.current = debouncedQ;
    write({ q: debouncedQ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedQ]);
  useEffect(() => {
    // A q we did not write (global search, back/forward, a pasted link) replaces the box.
    if (state.q !== written.current) {
      written.current = state.q;
      setQInput(state.q);
    }
  }, [state.q]);

  const { data: apData, refresh: refreshAps } = usePoll<AccessPointsResponse>(apiPath("aps", state), 5000);
  const { data: devData, refresh: refreshDevs } = usePoll<DevicesResponse>(apiPath("devices", state), 5000);
  const { data: mutedData, refresh: refreshMuted } = usePoll<{ muted_devices: string[] }>(
    "/api/muted-devices",
    15000,
  );

  const count = (n: number | undefined, capped: boolean | undefined) => `${n ?? 0}${capped ? "+" : ""}`;
  const apCount = count(apData?.access_points.length, apData?.capped);
  const devCount = count(devData?.devices.length, devData?.capped);
  const filtersActive = activeFilterCount(state) > 0;
  const coverage = (state.tab === "aps" ? apData?.coverage : devData?.coverage) ?? null;
  const otherTab: Tab = state.tab === "aps" ? "devices" : "aps";
  const reset = () => write({ sort: "recent", band: "all", trusted: false, muted: false });

  const setTab = (tab: Tab) => write({ tab });
  const controls = (summary: React.ReactNode) => (
    <>
      <InventoryControls state={state} set={write} q={qInput} onQ={setQInput} summary={summary} />
      {state.q && (
        // Reserves the line while a search is set, so the table does not jump when coverage arrives.
        <div className="min-h-5">
          <CoverageLine coverage={coverage} filtersActive={filtersActive} otherTab={otherTab} onOtherTab={() => setTab(otherTab)} />
        </div>
      )}
    </>
  );

  return (
    <Screen>
      <SectionHeader title="Inventory" sub="Airspace assets" />

      <div className="flex items-center gap-2 flex-wrap">
        <Seg active={state.tab === "aps"} onClick={() => setTab("aps")} label="Access points" count={apCount} />
        <Seg active={state.tab === "devices"} onClick={() => setTab("devices")} label="Devices" count={devCount} />
        <div className="ml-auto flex items-center gap-1">
          {SCOPES.map((s) => (
            <button
              key={s.id}
              onClick={() => write({ scope: s.id })}
              aria-pressed={state.scope === s.id}
              className={cn(
                "h-8 px-3 rounded-[var(--spectre-control-radius)] text-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                state.scope === s.id
                  ? "bg-primary-soft text-primary"
                  : "text-muted hover:text-text hover:bg-field",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {state.tab === "aps" ? (
        <APTable
          data={apData?.access_points ?? NONE}
          refresh={refreshAps}
          controls={controls}
          empty={<EmptyState filtersActive={filtersActive} searching={!!state.q} onReset={reset} kind="aps" />}
        />
      ) : (
        <DeviceTable
          data={devData?.devices ?? NONE}
          muted={mutedData?.muted_devices ?? NONE}
          refreshMuted={() => {
            refreshMuted();
            refreshDevs();
          }}
          controls={controls}
          empty={<EmptyState filtersActive={filtersActive} searching={!!state.q} onReset={reset} kind="devices" />}
        />
      )}
    </Screen>
  );
}

function EmptyState({ filtersActive, searching, onReset, kind }: { filtersActive: boolean; searching: boolean; onReset: () => void; kind: Tab }) {
  if (filtersActive) {
    return (
      <Empty>
        <span className="inline-flex flex-wrap items-center justify-center gap-3">
          Nothing matches these filters
          <button
            type="button"
            onClick={onReset}
            className="min-h-9 px-3 rounded-[var(--spectre-control-radius)] border border-line text-ui font-medium text-muted hover:text-text hover:bg-field"
          >
            Reset
          </button>
        </span>
      </Empty>
    );
  }
  if (searching) return <Empty>Nothing matches this search.</Empty>;
  return <Empty>{kind === "aps" ? "No access points in this scope." : "No client devices in this scope."}</Empty>;
}

function Seg({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: string;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex items-center gap-2 font-mono text-xs px-3 py-1.5 rounded-sm border transition-colors",
        active
          ? "border-phosphor-dim text-phosphor bg-phosphor/10"
          : "border-scope-line text-ink-dim hover:text-ink hover:border-ink-mute",
      )}
    >
      {label}
      <span className={active ? "text-phosphor" : "text-ink-mute"}>{count}</span>
    </button>
  );
}

/* ── access points (evil-twin allowlist) ── */
function APTable({
  data,
  refresh,
  controls,
  empty,
}: {
  data: AccessPoint[];
  refresh: () => void;
  controls: (summary: React.ReactNode) => React.ReactNode;
  empty: React.ReactNode;
}) {
  const [override, setOverride] = useState<Record<string, boolean>>({});
  // The sensor reads trust live; drop optimistic overrides once a poll agrees.
  useEffect(() => setOverride({}), [data]);
  const rows = data;

  const isTrusted = (a: AccessPoint) => override[a.bssid] ?? Boolean(a.is_known);

  async function toggleTrust(a: AccessPoint) {
    const trusted = isTrusted(a);
    setOverride((o) => ({ ...o, [a.bssid]: !trusted }));
    try {
      if (trusted) await api.del(`/api/known-networks/by-bssid/${encodeURIComponent(a.bssid)}`);
      else await api.post("/api/known-networks", { ssid: a.ssid || a.bssid, bssid: a.bssid, band: a.band });
      refresh();
    } catch {
      setOverride((o) => ({ ...o, [a.bssid]: trusted }));
    }
  }

  const known = rows.filter(isTrusted).length;

  return (
    <>
      {controls(
        <>
          <Pill>{rows.length} APs</Pill>
          <Pill color="var(--color-phosphor)">{known} trusted</Pill>
        </>,
      )}
      <Panel fade="bottom" className="xl:flex-1 xl:min-h-0" bodyClassName="p-0 md:p-0 max-h-[70dvh] xl:max-h-none overflow-auto">
        {rows.length === 0 ? (
          empty
        ) : (
          <>
          <ul className="md:hidden divide-y divide-line" aria-label="Access points">
            {rows.map((a) => {
              const trusted = isTrusted(a);
              return (
                <li key={a.bssid} className="group px-4 py-3 flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-text break-words">
                      <ApSsid a={a} />
                    </p>
                    <p className="font-mono text-xs text-ink-dim">{a.bssid}</p>
                    <p className="font-mono text-xs text-ink-mute flex flex-wrap gap-x-2">
                      <span style={{ color: bandColor(a.band) }}>{a.band.replace("GHz", "G")}</span>
                      <span>CH {a.channels || "—"}</span>
                      <span style={{ color: rssiColor(a.last_rssi) }}>{a.last_rssi ?? "—"} dBm</span>
                      <span>{timeAgo(a.last_seen)}</span>
                    </p>
                  </div>
                  {a.observed_via !== "data" && (
                    <TrustControl a={a} trusted={trusted} onToggle={() => toggleTrust(a)} always />
                  )}
                </li>
              );
            })}
          </ul>
          <table className="data-table max-md:hidden">
            <thead>
              <tr>
                <th>SSID</th><th>BSSID</th><th>Band</th><th>Channels</th>
                <th>RSSI</th><th>Beacons</th><th>Last</th><th>Trust</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const trusted = isTrusted(a);
                return (
                  <tr key={a.bssid} className="group">
                    <td className="text-ink"><ApSsid a={a} /></td>
                    <td className="text-ink-dim">{a.bssid}</td>
                    <td style={{ color: bandColor(a.band) }}>{a.band.replace("GHz", "G")}</td>
                    <td className="text-ink-mute">{a.channels || "—"}</td>
                    <td style={{ color: rssiColor(a.last_rssi) }}>{a.last_rssi ?? "—"}</td>
                    <td className="tabular-nums">{a.beacons.toLocaleString()}</td>
                    <td className="text-ink-mute">{timeAgo(a.last_seen)}</td>
                    <td>
                      {/* No Trust until a beacon confirms an inferred AP (#207). */}
                      {a.observed_via !== "data" && (
                        <TrustControl a={a} trusted={trusted} onToggle={() => toggleTrust(a)} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </Panel>
    </>
  );
}

/** The SSID cell: an AP heard only through client data has no SSID to show (#207). */
function ApSsid({ a }: { a: AccessPoint }) {
  if (a.observed_via === "data") return <span className="text-ink-mute">Inferred, no beacon heard</span>;
  return <>{a.ssid || <span className="text-ink-mute">‹hidden›</span>}</>;
}

/** Allowlist toggle: shown on row hover/focus (always on touch and in phone cards); trusted rows keep a shield. */
function TrustControl({ a, trusted, onToggle, always = false }: { a: AccessPoint; trusted: boolean; onToggle: () => void; always?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 min-h-7 shrink-0">
      {trusted && (
        <ShieldCheck size={15} className="text-primary shrink-0" aria-label="Trusted" role="img" />
      )}
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={trusted}
        aria-label={`${trusted ? "Remove" : "Add"} ${a.ssid || a.bssid} ${trusted ? "from" : "to"} the evil-twin allowlist`}
        title={trusted ? "Remove from evil-twin allowlist" : "Add to evil-twin allowlist"}
        className={cn(
          "inline-flex items-center gap-1.5 h-9 md:h-7 px-2 rounded-[var(--spectre-control-radius)] border border-line text-xs font-medium",
          "text-muted hover:text-text hover:bg-field focus-visible:outline-2 focus-visible:outline-primary",
          !always && "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity",
        )}
      >
        {trusted ? null : <ShieldPlus size={13} aria-hidden="true" />}
        {trusted ? "Untrust" : "Trust"}
      </button>
    </span>
  );
}

/* ── devices (anomaly muting) ── */
function DeviceTable({
  data,
  muted,
  refreshMuted,
  controls,
  empty,
}: {
  data: Device[];
  muted: string[];
  refreshMuted: () => void;
  controls: (summary: React.ReactNode) => React.ReactNode;
  empty: React.ReactNode;
}) {
  const [override, setOverride] = useState<Record<string, boolean>>({});

  const mutedSet = useMemo(() => new Set(muted.map((m) => m.toUpperCase())), [muted]);
  useEffect(() => setOverride({}), [muted]);
  const isMuted = (mac: string) => override[mac] ?? mutedSet.has(mac.toUpperCase());

  async function toggleMute(mac: string) {
    const m = isMuted(mac);
    setOverride((o) => ({ ...o, [mac]: !m }));
    try {
      if (m) await api.del(`/api/muted-devices/${encodeURIComponent(mac)}`);
      else await api.post("/api/muted-devices", { mac });
      refreshMuted();
    } catch {
      setOverride((o) => ({ ...o, [mac]: m }));
    }
  }

  const rows = data;

  return (
    <>
      {controls(
        <>
          <Pill>{rows.length} stations</Pill>
          {mutedSet.size > 0 && <Pill color="var(--color-ink-mute)">{mutedSet.size} muted</Pill>}
        </>,
      )}
      <Panel fade="bottom" className="xl:flex-1 xl:min-h-0" bodyClassName="p-0 md:p-0 max-h-[70dvh] xl:max-h-none overflow-auto">
        {rows.length === 0 ? (
          empty
        ) : (
          <>
          <ul className="md:hidden divide-y divide-line" aria-label="Client devices">
            {rows.map((d) => {
              const m = isMuted(d.mac);
              return (
                <li key={d.mac} className={cn("px-4 py-3 flex items-start gap-3", m && "opacity-60")}>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs text-ink">
                      {d.mac}
                      {d.is_random ? <span className="ml-2 text-rf-amber">RND</span> : null}
                      {d.role === "both" ? <span className="ml-2 text-primary" title="Also beacons as an access point">AP+C</span> : null}
                    </p>
                    <ConnectedTo d={d} phone />
                    <ProbingFor d={d} phone />
                    <p className="font-mono text-xs text-ink-mute flex flex-wrap gap-x-2">
                      {d.bands.split(",").filter(Boolean).map((b) => (
                        <span key={b} style={{ color: bandColor(b) }}>{b.replace("GHz", "G")}</span>
                      ))}
                      <span style={{ color: rssiColor(d.last_rssi) }}>{d.last_rssi ?? "—"} dBm</span>
                      <span className="tabular-nums">{d.frames.toLocaleString()} frames</span>
                      <span>{timeAgo(d.last_seen)}</span>
                    </p>
                  </div>
                  <MuteControl muted={m} onToggle={() => toggleMute(d.mac)} />
                </li>
              );
            })}
          </ul>
          <table className="data-table max-md:hidden">
            <thead>
              <tr>
                <th>MAC</th><th>Bands</th><th>Connected to</th><th>Probing for</th><th>RSSI</th>
                <th>Frames</th><th>First</th><th>Last</th><th>Alerts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => {
                const m = isMuted(d.mac);
                return (
                  <tr key={d.mac} className={m ? "opacity-60" : ""}>
                    <td className="text-ink">
                      {d.mac}
                      {d.is_random ? <span className="ml-2 text-xs text-rf-amber">RND</span> : null}
                      {d.role === "both" ? (
                        <span className="ml-2 text-xs text-primary" title="Also beacons as an access point">AP+C</span>
                      ) : null}
                    </td>
                    <td>
                      {d.bands.split(",").filter(Boolean).map((b) => (
                        <span key={b} style={{ color: bandColor(b) }} className="mr-1.5">
                          {b.replace("GHz", "G")}
                        </span>
                      ))}
                    </td>
                    <td><ConnectedTo d={d} /></td>
                    <td><ProbingFor d={d} /></td>
                    <td>
                      <span style={{ color: rssiColor(d.last_rssi) }}>{d.last_rssi ?? "—"}</span>
                      <span className="text-ink-mute text-xs"> ({d.min_rssi}/{d.max_rssi})</span>
                    </td>
                    <td className="tabular-nums">{d.frames.toLocaleString()}</td>
                    <td className="text-ink-mute">{timeAgo(d.first_seen)}</td>
                    <td className="text-ink-mute">{timeAgo(d.last_seen)}</td>
                    <td>
                      <MuteControl muted={m} onToggle={() => toggleMute(d.mac)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}
      </Panel>
    </>
  );
}

/** Per-device anomaly mute toggle. */
function MuteControl({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={muted}
      onClick={onToggle}
      title={muted ? "Un-mute anomaly alerts for this device" : "Mute anomaly alerts for this device"}
      className={cn(
        "inline-flex items-center gap-1.5 h-9 md:h-7 px-2 rounded-[var(--spectre-control-radius)] border text-xs font-medium shrink-0",
        muted
          ? "border-rf-amber/50 text-rf-amber bg-rf-amber/10"
          : "border-line text-muted hover:text-text hover:bg-field",
      )}
    >
      {muted ? <BellOff size={13} aria-hidden="true" /> : <Bell size={13} aria-hidden="true" />}
      {muted ? "Muted" : "Mute"}
    </button>
  );
}

/** The AP a device is connected to: SSID, then BSSID, linking to that AP's row (#206). */
function ConnectedTo({ d, phone = false }: { d: Device; phone?: boolean }) {
  const c = connectedLabel(d);
  if (!c) return phone ? null : <span className="text-ink-mute">—</span>;
  return (
    <Link
      href={apLinkHref(c.bssid)}
      className={cn("group inline-flex flex-wrap items-baseline gap-x-2 hover:underline", phone && "text-sm")}
      aria-label={connectedAriaLabel(c)}
    >
      {phone && <span className="text-ink-mute">Connected to</span>}
      <span className={c.ssid ? "text-phosphor-dim break-words" : "text-ink-mute"}>{connectedText(c)}</span>
      <span className="font-mono text-xs text-ink-mute">{c.bssid}</span>
    </Link>
  );
}

/**
 * What a device probes for. The table shows the newest SSID; with more, "+N" is a
 * native disclosure (a tab stop that Enter or a click opens) listing the others, with
 * the list in its title for hover. Phone cards list every SSID (at most 8): no hover
 * on touch.
 */
function ProbingFor({ d, phone = false }: { d: Device; phone?: boolean }) {
  const p = probingLabel(d);
  if (!p) return phone ? null : <span className="text-ink-mute">—</span>;
  if (phone) {
    return (
      <p className="text-sm text-phosphor-dim break-words">
        <span className="text-ink-mute mr-2">Probing for</span>
        {p.all.join(", ")}
      </p>
    );
  }
  if (p.more === 0) return <span className="text-phosphor-dim break-words">{p.first}</span>;
  return (
    <details className="group text-phosphor-dim">
      <summary title={p.all.join(", ")} className="cursor-pointer list-none rounded-sm break-words [&::-webkit-details-marker]:hidden">
        {p.first}
        <span className="ml-1.5 text-xs text-ink-mute group-open:hidden">+{p.more}</span>
      </summary>
      <ul className="mt-1 space-y-0.5 text-xs" aria-label="Probing for">
        {p.rest.map((ssid) => <li key={ssid} className="break-words">{ssid}</li>)}
      </ul>
    </details>
  );
}
