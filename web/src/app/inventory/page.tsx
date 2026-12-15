/**
 * Inventory — access points and client devices in one place. Access points carry
 * one-click evil-twin allowlisting (Trust); devices carry per-device anomaly muting
 * (Mute). A segmented control switches views; a scope control shows Active (recently
 * seen), Archived (aged out but retained) or All. Deep-linkable via ?tab/?scope/?q
 * so the global search can jump straight to a result. Author: gurvinny
 */
"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Search, ShieldCheck, ShieldPlus, Bell, BellOff } from "lucide-react";
import { usePoll } from "@/hooks/usePoll";
import { api } from "@/lib/api";
import { Panel, Pill, Empty, Screen, SectionHeader } from "@/components/ui";
import { rssiColor, timeAgo, bandColor } from "@/lib/format";
import type { AccessPoint, Device } from "@/lib/types";
import { cn } from "@/lib/utils";

type Tab = "aps" | "devices";
type Scope = "active" | "archived" | "all";

const SCOPES: { id: Scope; label: string }[] = [
  { id: "active", label: "Active" },
  { id: "archived", label: "Archived" },
  { id: "all", label: "All" },
];

export default function InventoryPage() {
  return (
    <Suspense fallback={null}>
      <Inventory />
    </Suspense>
  );
}

function Inventory() {
  const params = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.get("tab") === "devices" ? "devices" : "aps");
  const [scope, setScope] = useState<Scope>((params.get("scope") as Scope) || "active");
  const initialQ = params.get("q") ?? "";

  const { data: apData, refresh: refreshAps } = usePoll<{ access_points: AccessPoint[] }>(
    `/api/access-points?scope=${scope}`,
    5000,
  );
  const { data: devData } = usePoll<{ devices: Device[] }>(`/api/devices?scope=${scope}`, 5000);
  const { data: mutedData, refresh: refreshMuted } = usePoll<{ muted_devices: string[] }>(
    "/api/muted-devices",
    15000,
  );

  const apCount = apData?.access_points.length ?? 0;
  const devCount = devData?.devices.length ?? 0;

  return (
    <Screen>
      <SectionHeader title="Inventory" sub="Airspace assets" />

      <div className="flex items-center gap-2 flex-wrap">
        <Seg active={tab === "aps"} onClick={() => setTab("aps")} label="Access points" count={apCount} />
        <Seg active={tab === "devices"} onClick={() => setTab("devices")} label="Devices" count={devCount} />
        <div className="ml-auto flex items-center gap-1">
          {SCOPES.map((s) => (
            <button
              key={s.id}
              onClick={() => setScope(s.id)}
              aria-pressed={scope === s.id}
              className={cn(
                "h-8 px-3 rounded-[var(--spectre-control-radius)] text-ui font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary",
                scope === s.id
                  ? "bg-primary-soft text-primary"
                  : "text-muted hover:text-text hover:bg-field",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {tab === "aps" ? (
        <APTable data={apData?.access_points ?? []} refresh={refreshAps} initialQ={initialQ} />
      ) : (
        <DeviceTable
          data={devData?.devices ?? []}
          muted={mutedData?.muted_devices ?? []}
          refreshMuted={refreshMuted}
          initialQ={initialQ}
        />
      )}
    </Screen>
  );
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
  count: number;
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

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="w-full sm:w-auto sm:ml-auto flex items-center gap-2 bg-scope-panel border border-scope-line rounded-sm px-2.5 py-1.5">
      <Search size={13} className="text-ink-mute" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="bg-transparent font-mono text-xs text-ink w-44 focus:outline-none"
      />
    </label>
  );
}

/* ── access points (evil-twin allowlist) ── */
function APTable({ data, refresh, initialQ }: { data: AccessPoint[]; refresh: () => void; initialQ: string }) {
  const [q, setQ] = useState(initialQ);
  const [override, setOverride] = useState<Record<string, boolean>>({});
  useEffect(() => setQ(initialQ), [initialQ]);

  const rows = useMemo(() => {
    if (!q) return data;
    const s = q.toLowerCase();
    return data.filter((a) => a.bssid.toLowerCase().includes(s) || (a.ssid ?? "").toLowerCase().includes(s));
  }, [data, q]);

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
      <div className="flex flex-wrap items-center gap-3">
        <Pill>{rows.length} APs</Pill>
        <Pill color="var(--color-phosphor)">{known} trusted</Pill>
        <SearchBox value={q} onChange={setQ} placeholder="filter bssid / ssid" />
      </div>
      <Panel fade="bottom" className="xl:flex-1 xl:min-h-0" bodyClassName="p-0 md:p-0 max-h-[70dvh] xl:max-h-none overflow-auto">
        {rows.length === 0 ? (
          <Empty>No access points in this scope.</Empty>
        ) : (
          <>
          <ul className="md:hidden divide-y divide-line" aria-label="Access points">
            {rows.map((a) => {
              const trusted = isTrusted(a);
              return (
                <li key={a.bssid} className="group px-4 py-3 flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-text break-words">
                      {a.ssid || <span className="text-ink-mute">‹hidden›</span>}
                    </p>
                    <p className="font-mono text-xs text-ink-dim">{a.bssid}</p>
                    <p className="font-mono text-xs text-ink-mute flex flex-wrap gap-x-2">
                      <span style={{ color: bandColor(a.band) }}>{a.band.replace("GHz", "G")}</span>
                      <span>CH {a.channels || "—"}</span>
                      <span style={{ color: rssiColor(a.last_rssi) }}>{a.last_rssi ?? "—"} dBm</span>
                      <span>{timeAgo(a.last_seen)}</span>
                    </p>
                  </div>
                  <TrustControl a={a} trusted={trusted} onToggle={() => toggleTrust(a)} always />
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
                    <td className="text-ink">{a.ssid || <span className="text-ink-mute">‹hidden›</span>}</td>
                    <td className="text-ink-dim">{a.bssid}</td>
                    <td style={{ color: bandColor(a.band) }}>{a.band.replace("GHz", "G")}</td>
                    <td className="text-ink-mute">{a.channels || "—"}</td>
                    <td style={{ color: rssiColor(a.last_rssi) }}>{a.last_rssi ?? "—"}</td>
                    <td className="tabular-nums">{a.beacons.toLocaleString()}</td>
                    <td className="text-ink-mute">{timeAgo(a.last_seen)}</td>
                    <td>
                      <TrustControl a={a} trusted={trusted} onToggle={() => toggleTrust(a)} />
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
  initialQ,
}: {
  data: Device[];
  muted: string[];
  refreshMuted: () => void;
  initialQ: string;
}) {
  const [q, setQ] = useState(initialQ);
  const [override, setOverride] = useState<Record<string, boolean>>({});
  useEffect(() => setQ(initialQ), [initialQ]);

  const mutedSet = useMemo(() => new Set(muted.map((m) => m.toUpperCase())), [muted]);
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

  const rows = useMemo(() => {
    if (!q) return data;
    const s = q.toLowerCase();
    return data.filter((d) => d.mac.toLowerCase().includes(s) || (d.last_ssid ?? "").toLowerCase().includes(s));
  }, [data, q]);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Pill>{rows.length} stations</Pill>
        {mutedSet.size > 0 && <Pill color="var(--color-ink-mute)">{mutedSet.size} muted</Pill>}
        <SearchBox value={q} onChange={setQ} placeholder="filter mac / ssid" />
      </div>
      <Panel fade="bottom" className="xl:flex-1 xl:min-h-0" bodyClassName="p-0 md:p-0 max-h-[70dvh] xl:max-h-none overflow-auto">
        {rows.length === 0 ? (
          <Empty>No client devices in this scope.</Empty>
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
                    </p>
                    {d.last_ssid && <p className="text-sm text-phosphor-dim break-words">{d.last_ssid}</p>}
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
                <th>MAC</th><th>Bands</th><th>Last SSID</th><th>RSSI</th>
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
                    </td>
                    <td>
                      {d.bands.split(",").filter(Boolean).map((b) => (
                        <span key={b} style={{ color: bandColor(b) }} className="mr-1.5">
                          {b.replace("GHz", "G")}
                        </span>
                      ))}
                    </td>
                    <td className="text-phosphor-dim">{d.last_ssid ?? "—"}</td>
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
