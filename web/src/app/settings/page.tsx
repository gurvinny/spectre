/**
 * Settings — detection tuning, retention, Wazuh forwarding, the evil-twin
 * allowlist, and console access key. Author: gurvinny
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { Trash2, Plus, Save, Check, ExternalLink } from "lucide-react";
import { api } from "@/lib/api";
import { usePoll } from "@/hooks/usePoll";
import { Panel, Pill, Screen } from "@/components/ui";
import { useTheme } from "@/components/ThemeProvider";
import { THEMES } from "@/lib/theme";
import type { KnownNetwork } from "@/lib/types";
import { cn } from "@/lib/utils";
import { DEFAULT_SECTION, SECTIONS, dirtySections, sectionFromHash, type SettingsSection } from "@/lib/settingsSections";
import pkg from "../../../package.json";

type Settings = Record<string, string | number | boolean>;

const NUM = (v: unknown) => (typeof v === "number" ? v : Number(v));

export default function SettingsPage() {
  const { data, refresh } = usePoll<{ settings: Settings }>("/api/settings", 30000);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const [section, setSection] = useState<string>(DEFAULT_SECTION);

  useEffect(() => {
    if (data?.settings && !draft) setDraft(data.settings);
  }, [data, draft]);

  // The URL hash names the open section, so a section can be linked to.
  useEffect(() => {
    const read = () => setSection(sectionFromHash(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  function open(id: string) {
    setSection(id);
    history.replaceState(null, "", `#${id}`);
  }

  function set(key: string, value: string | number | boolean) {
    setDraft((d) => (d ? { ...d, [key]: value } : d));
    setSaved(false);
  }

  async function save() {
    if (!draft) return;
    await api.put("/api/settings", draft);
    setSaved(true);
    refresh();
  }

  const dirtyIds = useMemo(() => dirtySections(data?.settings, draft), [data, draft]);

  if (!draft) {
    return <p className="text-sm text-muted">Loading settings…</p>;
  }

  const dirty = dirtyIds.size > 0;
  const current = SECTIONS.find((x) => x.id === section) ?? SECTIONS[0];

  return (
    <Screen>
      <div className="settings-wrap w-full max-w-[75rem] mx-auto flex flex-col gap-4 xl:gap-[var(--cc-gap)] xl:flex-1 xl:min-h-0">
      <div className="settings-bar flex items-center gap-3 shrink-0">
        <div className="min-w-0">
          <h1 className="font-display text-2xl md:text-title font-semibold tracking-[-0.01em] text-text leading-tight">Settings</h1>
          <p className="hidden sm:block text-sm text-muted mt-1">
            {dirty ? `Unsaved changes in ${dirtyIds.size} section${dirtyIds.size > 1 ? "s" : ""}.` : "Sensor tuning applies on save. Theme applies at once."}
          </p>
        </div>
        <button
          onClick={save}
          disabled={!dirty && !saved}
          className={cn(
            "ml-auto shrink-0 inline-flex items-center gap-2 h-10 px-4 rounded-[var(--spectre-control-radius)] text-sm font-semibold transition-colors",
            "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default",
            dirty ? "bg-primary text-on-primary hover:brightness-110" : "border border-line text-muted",
          )}
        >
          {saved && !dirty ? <Check size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}
          {saved && !dirty ? "Saved" : dirty ? "Save changes" : "No changes"}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[13rem_minmax(0,1fr)] gap-4 xl:gap-[var(--cc-gap)] xl:flex-1 xl:min-h-0">
        <SectionMenu current={current.id} dirty={dirtyIds} onOpen={open} />
        <div key={current.id} className="settings-pane min-w-0 xl:min-h-0 xl:overflow-y-auto">
          <div className="flex flex-col gap-4 xl:gap-[var(--cc-gap)]">
            {current.id === "detection" && (
              <Panel title="Detection thresholds" sub="When each rule fires. Counts are per BSSID within the window." bodyClassName="settings-body">
                <Rows>
                  <Num label="Deauth flood frames" hint="within the deauth window" k="deauth_threshold" v={NUM(draft.deauth_threshold)} set={set} />
                  <Num label="Deauth window" unit="s" k="deauth_window_seconds" v={NUM(draft.deauth_window_seconds)} set={set} />
                  <Num label="Beacon flood BSSIDs" hint="distinct BSSIDs within the flood window" k="beacon_flood_distinct_bssids" v={NUM(draft.beacon_flood_distinct_bssids)} set={set} />
                  <Num label="Probe flood requests" k="probe_flood_threshold" v={NUM(draft.probe_flood_threshold)} set={set} />
                  <Num label="Probe flood sources" hint="a few loud devices is not a flood" k="probe_flood_min_sources" v={NUM(draft.probe_flood_min_sources)} set={set} />
                  <Num label="Flood window" unit="s" k="flood_window_seconds" v={NUM(draft.flood_window_seconds)} set={set} />
                  <Num label="RSSI jump" unit="dB" hint="signal change that flags a possible spoof" k="rssi_jump_db" v={NUM(draft.rssi_jump_db)} set={set} />
                  <Num label="Threat cooldown" unit="s" hint="mutes a repeating alert" k="threat_cooldown_seconds" v={NUM(draft.threat_cooldown_seconds)} set={set} />
                </Rows>
              </Panel>
            )}
            {current.id === "alerts" && (
              <Panel title="Alert rules" sub="Optional detections. Each one adds alerts, so turn on what you will act on." bodyClassName="settings-body">
                <Rows>
                  <Toggle label="New devices" hint="alert when a device is seen for the first time" k="new_device_alerts" v={!!draft.new_device_alerts} set={set} />
                  <Toggle label="Randomized-MAC devices" hint="noisy, off by default" k="alert_randomized_devices" v={!!draft.alert_randomized_devices} set={set} />
                  <Toggle label="Evil-twin learn mode" hint="trust the first BSSID per SSID when it has no allowlist entry" k="evil_twin_learn" v={!!draft.evil_twin_learn} set={set} />
                </Rows>
              </Panel>
            )}
            {current.id === "retention" && (
              <Panel
                title="Retention & lifecycle"
                sub="Devices and APs are active, then archived (still searchable), then purged. Trusted APs and muted devices never expire."
                bodyClassName="settings-body"
              >
                <Rows>
                  <Num label="Raw frames kept" unit="h" k="raw_retention_hours" v={NUM(draft.raw_retention_hours)} set={set} />
                  <Num label="Disk guard" unit="%" hint="prune early above this disk use" k="disk_guard_percent" v={NUM(draft.disk_guard_percent)} set={set} />
                  <Num label="Device active window" unit="s" hint="listed as active this long after last seen" k="device_active_seconds" v={NUM(draft.device_active_seconds)} set={set} />
                  <Num label="Device retention" unit="h" hint="purge stale clients after" k="device_retention_hours" v={NUM(draft.device_retention_hours)} set={set} />
                  <Num label="AP active window" unit="s" k="ap_active_seconds" v={NUM(draft.ap_active_seconds)} set={set} />
                  <Num label="AP retention" unit="h" k="ap_retention_hours" v={NUM(draft.ap_retention_hours)} set={set} />
                </Rows>
              </Panel>
            )}
            {current.id === "wazuh" && (
              <Panel
                title="Wazuh forwarding"
                sub="Detections and periodic summaries as RFC 5424 syslog."
                right={<Switch label="Forward to Wazuh" on={!!draft.wazuh_enabled} flip={() => set("wazuh_enabled", !draft.wazuh_enabled)} />}
                bodyClassName="settings-body"
              >
                <Rows dim={!draft.wazuh_enabled}>
                  <Text label="Host" k="wazuh_host" v={String(draft.wazuh_host)} set={set} />
                  <Num label="Port" k="wazuh_port" v={NUM(draft.wazuh_port)} set={set} />
                  <Select label="Protocol" k="wazuh_proto" v={String(draft.wazuh_proto)} options={["udp", "tcp"]} set={set} />
                  <Text label="App name" k="wazuh_app_name" v={String(draft.wazuh_app_name)} set={set} />
                  <Num label="Summary interval" unit="s" k="summary_interval_seconds" v={NUM(draft.summary_interval_seconds)} set={set} />
                </Rows>
              </Panel>
            )}
            {current.id === "allowlist" && <KnownNetworks />}
            {current.id === "appearance" && <Appearance />}
            {current.id === "access" && <PasswordCard />}
            {current.id === "about" && <About />}
          </div>
        </div>
      </div>
      </div>
    </Screen>
  );
}

/* ── section menu: a grouped list on desktop, a scrolling chip row on phone ── */
function SectionMenu({ current, dirty, onOpen }: { current: string; dirty: Set<string>; onOpen: (id: string) => void }) {
  const groups = Array.from(new Set(SECTIONS.map((s) => s.group)));
  return (
    <nav aria-label="Settings sections" className="min-w-0">
      <ul className="md:hidden flex gap-2 overflow-x-auto -mx-4 px-4 pb-1 [scrollbar-width:none]">
        {SECTIONS.map((s) => (
          <li key={s.id} className="shrink-0">
            <MenuButton s={s} active={s.id === current} dirty={dirty.has(s.id)} onOpen={onOpen} chip />
          </li>
        ))}
      </ul>
      <div className="hidden md:flex flex-col gap-4 panel p-3">
        {groups.map((g) => (
          <div key={g}>
            <p className="eyebrow px-2 pb-1.5">{g}</p>
            <ul className="flex flex-col gap-0.5">
              {SECTIONS.filter((s) => s.group === g).map((s) => (
                <li key={s.id}>
                  <MenuButton s={s} active={s.id === current} dirty={dirty.has(s.id)} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

function MenuButton({ s, active, dirty, onOpen, chip }: {
  s: SettingsSection; active: boolean; dirty: boolean; onOpen: (id: string) => void; chip?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(s.id)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2 text-sm transition-colors",
        chip
          ? "h-10 px-3.5 rounded-full border whitespace-nowrap"
          : "w-full h-9 px-2.5 rounded-[var(--spectre-control-radius)] text-left",
        active
          ? chip ? "bg-primary-soft text-primary border-transparent" : "bg-primary-soft text-primary"
          : chip ? "border-line text-muted hover:text-text" : "text-muted hover:text-text hover:bg-field",
      )}
    >
      <span className="flex-1">{s.label}</span>
      {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[var(--spectre-warning)]" aria-label="unsaved changes" />}
    </button>
  );
}

/* ── about ── */
const REPO_URL = "https://github.com/gurvinny/spectre";
const AUTHOR_URL = "https://github.com/gurvinny";

function About() {
  const { data } = usePoll<{ version?: string }>("/api/status", 60000);
  return (
    <Panel title="About SPECTRE" sub="Passive Wi-Fi threat sensor and console." bodyClassName="settings-body">
      <Rows>
        <KV label="Console version"><span className="font-mono text-sm text-text">v{pkg.version}</span></KV>
        <KV label="Sensor version"><span className="font-mono text-sm text-text">{data?.version ? `v${data.version}` : "—"}</span></KV>
        <KV label="Source code">
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-mono text-sm text-primary hover:underline">
            gurvinny/spectre <ExternalLink size={13} aria-hidden="true" />
          </a>
        </KV>
        <KV label="Author">
          <a href={AUTHOR_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-mono text-sm text-primary hover:underline">
            @gurvinny <ExternalLink size={13} aria-hidden="true" />
          </a>
        </KV>
        <KV label="License"><span className="font-mono text-sm text-text">AGPL-3.0</span></KV>
      </Rows>
    </Panel>
  );
}

function KV({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
      <span className="text-sm text-muted">{label}</span>
      {children}
    </div>
  );
}

/* ── appearance / theme ── */
function Appearance() {
  const { theme, setTheme } = useTheme();
  return (
    <Panel title="Appearance" sub="Theme for this browser. Motion follows your system reduce-motion setting." bodyClassName="settings-body">
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-2 gap-3 max-w-md">
        {THEMES.map((t) => {
          const active = t.id === theme;
          return (
            <button
              key={t.id}
              role="radio"
              aria-checked={active}
              onClick={() => setTheme(t.id)}
              className={cn(
                "flex flex-col gap-2 p-2 rounded-[var(--spectre-control-radius)] border text-left transition-colors",
                active ? "border-primary bg-primary-soft" : "border-line hover:border-line-strong",
              )}
            >
              <span
                aria-hidden="true"
                className="h-16 rounded-sm border border-line-strong flex flex-col gap-1 p-2"
                style={{ background: t.id === "light" ? "#eef2f4" : "#000000" }}
              >
                <span className="h-1.5 w-1/2 rounded-full" style={{ background: t.id === "light" ? "#1b2a33" : "#e6edf1" }} />
                <span className="h-1.5 w-3/4 rounded-full opacity-50" style={{ background: t.id === "light" ? "#1b2a33" : "#e6edf1" }} />
                <span className="mt-auto h-1.5 w-1/3 rounded-full" style={{ background: "var(--spectre-primary)" }} />
              </span>
              <span className="flex items-center gap-2 px-1 text-sm font-medium text-text">
                {t.label}
                {active && <Check size={15} className="ml-auto text-primary" aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

/* ── field controls: one compact row each, label left and control right ── */
function Rows({ dim, children }: { dim?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("grid grid-cols-1 lg:grid-cols-2 lg:gap-x-10 [&>*]:border-t [&>*]:border-line", dim && "opacity-55")}>
      {children}
    </div>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3" title={hint}>
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-text">{label}</span>
        {hint && <span className="settings-hint text-xs text-muted leading-snug">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
const inputCls =
  "settings-input font-mono text-sm bg-field border border-line rounded-[var(--spectre-control-radius)] px-2.5 text-text outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 min-w-0";

function Num({ label, hint, unit, k, v, set }: { label: string; hint?: string; unit?: string; k: string; v: number; set: (k: string, v: number) => void }) {
  return (
    <Row label={label} hint={hint}>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="numeric"
          value={Number.isFinite(v) ? v : 0}
          onChange={(e) => set(k, Number(e.target.value))}
          className={`${inputCls} w-[5.5rem] text-right tabular-nums`}
        />
        <span className="w-6 font-mono text-xs text-muted">{unit ?? ""}</span>
      </span>
    </Row>
  );
}
function Text({ label, hint, k, v, set }: { label: string; hint?: string; k: string; v: string; set: (k: string, v: string) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input value={v} onChange={(e) => set(k, e.target.value)} className={`${inputCls} w-[10.25rem]`} />
    </Row>
  );
}
function Select({ label, k, v, options, set }: { label: string; k: string; v: string; options: string[]; set: (k: string, v: string) => void }) {
  return (
    <Row label={label}>
      <select value={v} onChange={(e) => set(k, e.target.value)} className={`${inputCls} w-[10.25rem]`}>
        {options.map((o) => <option key={o} value={o}>{o.toUpperCase()}</option>)}
      </select>
    </Row>
  );
}
function Switch({ label, on, flip }: { label: string; on: boolean; flip: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={flip}
      className={cn(
        "settings-switch w-11 h-6 rounded-full transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        on ? "bg-primary" : "bg-[color-mix(in_oklab,var(--spectre-text-muted)_55%,transparent)]",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-0.5 size-5 rounded-full bg-surface shadow-sm transition-[left] duration-150",
          on ? "left-[1.375rem]" : "left-0.5",
        )}
      />
    </button>
  );
}
function Toggle({ label, hint, k, v, set }: { label: string; hint?: string; k: string; v: boolean; set: (k: string, v: boolean) => void }) {
  return (
    <div className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3" title={hint}>
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-text">{label}</span>
        {hint && <span className="settings-hint text-xs text-muted leading-snug">{hint}</span>}
      </span>
      <Switch label={label} on={v} flip={() => set(k, !v)} />
    </div>
  );
}

/* ── known networks (evil-twin allowlist) ── */
function KnownNetworks() {
  const { data, refresh } = usePoll<{ known_networks: KnownNetwork[] }>("/api/known-networks", 30000);
  const [ssid, setSsid] = useState("");
  const [bssid, setBssid] = useState("");
  const [band, setBand] = useState("2.4GHz");

  async function add() {
    if (!ssid) return;
    await api.post("/api/known-networks", { ssid, bssid: bssid || null, band });
    setSsid(""); setBssid("");
    refresh();
  }
  async function remove(id: number) {
    await api.del(`/api/known-networks/${id}`);
    refresh();
  }

  return (
    <Panel
      title="Known networks"
      sub="Evil-twin allowlist: a trusted SSID from an unlisted BSSID raises an alert."
      right={<Pill>{data?.known_networks.length ?? 0}</Pill>}
      bodyClassName="settings-body flex flex-col min-h-0"
    >
      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] gap-2 mb-2 shrink-0">
        <input value={ssid} onChange={(e) => setSsid(e.target.value)} placeholder="SSID" aria-label="SSID" className={inputCls} />
        <input value={bssid} onChange={(e) => setBssid(e.target.value)} placeholder="BSSID (optional)" aria-label="BSSID" className={inputCls} />
        <select value={band} onChange={(e) => setBand(e.target.value)} aria-label="Band" className={inputCls}>
          <option>2.4GHz</option><option>5GHz</option>
        </select>
        <button onClick={add} disabled={!ssid} className="settings-input flex items-center justify-center gap-1.5 text-sm font-semibold px-3.5 rounded-[var(--spectre-control-radius)] bg-primary text-on-primary hover:brightness-110 disabled:opacity-40">
          <Plus size={15} aria-hidden="true" /> Add
        </button>
      </div>
      <div className="flex flex-col divide-y divide-line min-h-0 overflow-y-auto">
        {data?.known_networks.map((n) => (
          <div key={n.id} className="flex items-center gap-3 py-2.5 font-mono text-sm min-w-0">
            <span className="text-text flex-1 truncate">{n.ssid}</span>
            <span className="text-muted truncate">{n.bssid ?? "any BSSID"}</span>
            <span className="text-muted">{n.band ?? "any"}</span>
            <button onClick={() => remove(n.id)} aria-label={`Remove ${n.ssid}`} className="p-1 rounded-sm text-muted hover:text-high focus-visible:outline-2 focus-visible:outline-primary">
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        ))}
        {(data?.known_networks.length ?? 0) === 0 && (
          <p className="text-sm text-muted py-3">No trusted networks yet. Trust an access point from Inventory, or add one above.</p>
        )}
      </div>
    </Panel>
  );
}

/* ── change password ── */
function PasswordCard() {
  const [cur, setCur] = useState("");
  const [nw, setNw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  async function change() {
    setMsg(null);
    try {
      await api.post("/api/password", { current: cur, new: nw });
      setMsg("Access key updated.");
      setCur(""); setNw("");
    } catch {
      setMsg("Could not update. Check the current key.");
    }
  }

  return (
    <Panel title="Console access key" sub="At least 12 characters." bodyClassName="settings-body">
      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
        <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="Current key" aria-label="Current key" autoComplete="current-password" className={inputCls} />
        <input type="password" value={nw} onChange={(e) => setNw(e.target.value)} placeholder="New key" aria-label="New key" autoComplete="new-password" className={inputCls} />
        <button onClick={change} disabled={!cur || nw.length < 12} className="settings-input col-span-2 sm:col-span-1 px-3.5 text-sm font-semibold rounded-[var(--spectre-control-radius)] border border-line text-text hover:bg-field disabled:opacity-40">
          Update key
        </button>
      </div>
      {msg && <p role="status" className="text-sm text-muted mt-2">{msg}</p>}
    </Panel>
  );
}
