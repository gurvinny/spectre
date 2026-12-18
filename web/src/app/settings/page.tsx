/**
 * Settings — detection tuning, retention, Wazuh forwarding, the evil-twin
 * allowlist, and console access key. Author: gurvinny
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Trash2, Plus, Save, Check, ExternalLink, ChevronDown, Crosshair, BellRing, Wifi, Archive, Send, Palette, KeyRound, Info,
  type LucideIcon,
} from "lucide-react";
import { api } from "@/lib/api";
import { usePoll } from "@/hooks/usePoll";
import { Panel, Pill, Screen } from "@/components/ui";
import { useLive } from "@/components/LiveProvider";
import { WazuhStatusRow } from "@/components/WazuhStatus";
import { wazuhView } from "@/lib/wazuh";
import { PeakMark, SpectreLockup } from "@/components/SpectreMark";
import { useTheme } from "@/components/ThemeProvider";
import { THEMES } from "@/lib/theme";
import type { BoardsResponse, KnownNetwork } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  DEFAULT_SECTION, MENU, SECTIONS, dirtySections, sectionFromHash, type SettingsSection,
} from "@/lib/settingsSections";
import pkg from "../../../package.json";

type Settings = Record<string, string | number | boolean>;

const NUM = (v: unknown) => (typeof v === "number" ? v : Number(v));

export default function SettingsPage() {
  const { data, refresh } = usePoll<{ settings: Settings }>("/api/settings", 30000);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);
  const [section, setSection] = useState<string>(DEFAULT_SECTION);
  const { conn, overview, overviewStale } = useLive();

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
          type="button"
          onClick={save}
          disabled={!dirty && !saved}
          className={cn(
            "settings-input ml-auto shrink-0 inline-flex items-center gap-2 px-4 rounded-[var(--spectre-control-radius)] text-sm font-semibold transition-colors",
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
                  <Num label="AP client evidence" unit="frames" hint="data frames before an AP also counts as a client" k="client_evidence_min_frames" v={NUM(draft.client_evidence_min_frames)} set={set} />
                  <Num label="Association expiry" unit="s" hint='drop "connected to" after no data for' k="assoc_expiry_seconds" v={NUM(draft.assoc_expiry_seconds)} set={set} />
                  <Num label="Inferred AP minimum" unit="frames" k="inferred_ap_min_frames" v={NUM(draft.inferred_ap_min_frames)} set={set} />
                  <Num label="Inferred AP window" unit="s" k="inferred_ap_window_seconds" v={NUM(draft.inferred_ap_window_seconds)} set={set} />
                </Rows>
              </Panel>
            )}
            {current.id === "wazuh" && (
              <Panel
                title="Wazuh forwarding"
                sub="Detections and periodic summaries as RFC 5424 syslog."
                bodyClassName="settings-body"
              >
                <Rows single>
                  <WazuhStatusRow
                    view={wazuhView(overview?.wazuh, conn === "live" && !overviewStale)}
                    status={overview?.wazuh}
                    dirty={dirtyIds.has("wazuh")}
                  />
                </Rows>
                <Rows single>
                  <Toggle label="Forward to Wazuh" hint="send detections and summaries" k="wazuh_enabled" v={!!draft.wazuh_enabled} set={set} />
                </Rows>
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
const SECTION_ICON: Record<string, LucideIcon> = {
  detection: Crosshair, alerts: BellRing, allowlist: Wifi, retention: Archive,
  wazuh: Send, appearance: Palette, access: KeyRound, about: Info,
};

function SectionMenu({ current, dirty, onOpen }: { current: string; dirty: Set<string>; onOpen: (id: string) => void }) {
  const layout = MENU;
  const byId = (id: string) => SECTIONS.find((s) => s.id === id)!;
  const label = (s: SettingsSection) => layout.labels[s.id] ?? s.label;
  const ordered = [...layout.groups.flatMap((g) => g.ids), "about"].map(byId);
  const about = byId("about");
  return (
    <nav aria-label="Settings sections" className="min-w-0">
      <ul className="md:hidden flex gap-2 overflow-x-auto -mx-4 px-4 pb-1 [scrollbar-width:none]">
        {ordered.map((s) => (
          <li key={s.id} className="shrink-0">
            <MenuButton s={s} label={label(s)} active={s.id === current} dirty={dirty.has(s.id)} onOpen={onOpen} chip />
          </li>
        ))}
      </ul>
      <div className="hidden md:flex flex-col panel p-3">
        <div className="flex flex-col gap-4">
          {layout.groups.map((g) => (
            <div key={g.title}>
              <p className="eyebrow px-2 pb-1.5">{g.title}</p>
              <ul className="flex flex-col gap-0.5">
                {g.ids.map(byId).map((s) => (
                  <li key={s.id}>
                    <MenuButton s={s} label={label(s)} active={s.id === current} dirty={dirty.has(s.id)} onOpen={onOpen} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        {/* About is not a setting: it sits apart at the foot with the mark and version. */}
        <button
          type="button"
          onClick={() => onOpen(about.id)}
          aria-current={current === about.id ? "page" : undefined}
          className={cn(
            "mt-4 pt-3 border-t border-line flex items-center gap-2.5 px-2.5 py-2 rounded-[var(--spectre-control-radius)] text-left transition-colors",
            current === about.id ? "bg-primary-soft text-primary" : "text-muted hover:text-text hover:bg-field",
          )}
        >
          <PeakMark size={22} />
          <span className="flex-1 min-w-0">
            <span className="block text-sm">About SPECTRE</span>
            <span className="block font-mono text-micro text-muted">v{pkg.version}</span>
          </span>
        </button>
      </div>
    </nav>
  );
}

function MenuButton({ s, label, active, dirty, onOpen, chip }: {
  s: SettingsSection; label: string; active: boolean; dirty: boolean; onOpen: (id: string) => void; chip?: boolean;
}) {
  const Icon = SECTION_ICON[s.id];
  return (
    <button
      type="button"
      onClick={() => onOpen(s.id)}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 text-sm transition-colors",
        chip
          ? "h-10 px-3.5 rounded-full border whitespace-nowrap"
          : "w-full h-9 px-2.5 rounded-[var(--spectre-control-radius)] text-left",
        active
          ? chip ? "bg-primary-soft text-primary border-transparent" : "bg-primary-soft text-primary"
          : chip ? "border-line text-muted hover:text-text" : "text-muted hover:text-text hover:bg-field",
      )}
    >
      {Icon && <Icon size={16} aria-hidden="true" className="shrink-0" />}
      <span className="flex-1">{label}</span>
      {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[var(--spectre-warning)]" aria-label="unsaved changes" />}
    </button>
  );
}

/* ── about ── */
const REPO_URL = "https://github.com/gurvinny/spectre";
const AUTHOR_URL = "https://github.com/gurvinny";

function About() {
  const { data } = usePoll<{ version?: string }>("/api/version", 60000);
  const { data: boardData } = usePoll<BoardsResponse>("/api/boards", 30000);
  // 2.4 GHz board first, matching the rest of the console.
  const boards = [...(boardData?.boards ?? [])].sort((a, b) => (a.band ?? "").localeCompare(b.band ?? ""));
  return (
    <section className="panel overflow-hidden" aria-labelledby="about-title">
      {/* Hero: the lockup on a faint radar grid, the author right under it. */}
      <div className="about-hero relative px-5 py-7 md:px-8 md:py-9 border-b border-line">
        <h2 id="about-title" className="sr-only">About SPECTRE</h2>
        <SpectreLockup height={44} />
        <p className="mt-4 max-w-xl text-sm text-muted leading-relaxed">
          Passive Wi-Fi threat sensor and SOC console. Two sniffer boards watch 2.4 and 5 GHz, the sensor
          detects attacks, and the console shows it live.
        </p>
        <p className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="font-mono text-micro uppercase tracking-label text-muted">Built by</span>
          <a href={AUTHOR_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-title font-semibold text-text hover:text-primary transition-colors">
            @gurvinny <ExternalLink size={16} aria-hidden="true" className="text-muted" />
          </a>
        </p>
      </div>

      {/* Versions: console, sensor, then each board's firmware. */}
      <div className="px-5 py-5 md:px-8">
        <p className="font-mono text-micro uppercase tracking-label text-muted mb-3">Versions</p>
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
          <VersionTile label="Console" value={`v${pkg.version}`} sub="web app" />
          <VersionTile label="Sensor" value={data?.version ? `v${data.version}` : "—"} sub="detection engine + API" />
          {boards.map((b) => (
            <VersionTile
              key={b.sensor_id}
              label={`Firmware · ${fmtBoardBand(b.band)}`}
              value={b.firmware?.ver ? `v${b.firmware.ver.replace(/^v/i, "")}` : b.firmware ? "original" : "—"}
              sub={[b.firmware?.chip, b.firmware?.elf_sha?.slice(0, 8)].filter(Boolean).join(" · ") || b.sensor_id}
            />
          ))}
          {boards.length === 0 && <VersionTile label="Firmware" value="—" sub="no board has reported" />}
        </div>
      </div>

      <div className="px-5 pb-6 md:px-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <a href={REPO_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-mono text-primary hover:underline">
          gurvinny/spectre <ExternalLink size={13} aria-hidden="true" />
        </a>
        <span className="font-mono text-muted">AGPL-3.0</span>
      </div>
    </section>
  );
}

function fmtBoardBand(band: string | null): string {
  if (!band) return "board";
  return band.replace(/^(\d(?:\.\d)?)\s*GHz$/i, "$1 GHz");
}

function VersionTile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-[var(--spectre-control-radius)] border border-line bg-field px-3 sm:px-4 py-3 min-w-0">
      <p className="text-ui text-muted leading-snug">{label}</p>
      <p className="mt-1 font-mono text-sm sm:text-lg font-semibold text-text tabular-nums break-all">{value}</p>
      <p className="font-mono text-micro text-muted truncate">{sub}</p>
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
              type="button"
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
function Rows({ dim, single, children }: { dim?: boolean; single?: boolean; children: React.ReactNode }) {
  return (
    <div className={cn("grid grid-cols-1 lg:gap-x-10 [&>*]:border-t [&>*]:border-line", !single && "lg:grid-cols-2", dim && "opacity-55")}>
      {children}
    </div>
  );
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3" title={hint}>
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-text">{label}</span>
        {hint && <span className="settings-hint text-xs text-muted leading-snug line-clamp-2 md:line-clamp-none md:truncate">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
/** One look for every settings control: height from .settings-input, focus ring from .field-ring. */
const fieldCls =
  "settings-input field-ring font-mono text-sm bg-field border border-line rounded-[var(--spectre-control-radius)] px-2.5 text-text min-w-0";
/** Width of the control at the right of a row, the same for number, text and select. */
const ROW_CONTROL_W = "w-[9rem]";
/** Form button: filled for the form's action, the same in every form; full width on a phone. */
const formButtonCls =
  "settings-input inline-flex items-center justify-center gap-1.5 w-full sm:w-auto px-4 text-sm font-semibold rounded-[var(--spectre-control-radius)] bg-primary text-on-primary hover:brightness-110 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

function Num({ label, hint, unit, k, v, set }: { label: string; hint?: string; unit?: string; k: string; v: number; set: (k: string, v: number) => void }) {
  return (
    <Row label={label} hint={hint}>
      {/* The unit lives inside the box as a suffix, so every control is one width
          and sits flush with the row edge whether or not it has a unit. */}
      <span className={cn(fieldCls, ROW_CONTROL_W, "inline-flex items-center px-0 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30")}>
        <input
          type="number"
          inputMode="numeric"
          value={Number.isFinite(v) ? v : 0}
          onChange={(e) => set(k, Number(e.target.value))}
          className={cn("num-bare h-full min-w-0 flex-1 bg-transparent font-mono text-sm text-right tabular-nums text-text outline-none", unit ? "pl-2.5 pr-1" : "px-2.5")}
        />
        {/* min-w keeps short units (h, s, %) at one width; a word such as "frames" grows the suffix. */}
        {unit && <span className="min-w-8 shrink-0 pr-2.5 font-mono text-xs text-muted">{unit}</span>}
      </span>
    </Row>
  );
}
function Text({ label, hint, k, v, set }: { label: string; hint?: string; k: string; v: string; set: (k: string, v: string) => void }) {
  return (
    <Row label={label} hint={hint}>
      <input value={v} onChange={(e) => set(k, e.target.value)} className={cn(fieldCls, ROW_CONTROL_W, "text-right")} />
    </Row>
  );
}
function Select({ label, k, v, options, set }: { label: string; k: string; v: string; options: string[]; set: (k: string, v: string) => void }) {
  return (
    <Row label={label}>
      <SelectBox value={v} onChange={(x) => set(k, x)} className={ROW_CONTROL_W}>
        {options.map((o) => <option key={o} value={o}>{o.toUpperCase()}</option>)}
      </SelectBox>
    </Row>
  );
}
/** Native select drawn like the other fields, with its own chevron. */
function SelectBox({ value, onChange, className, label, children }: {
  value: string; onChange: (v: string) => void; className?: string; label?: string; children: React.ReactNode;
}) {
  return (
    <span className={cn("relative inline-flex min-w-0", className)}>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}
        className={cn(fieldCls, "w-full appearance-none pr-8 cursor-pointer")}>
        {children}
      </select>
      <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  );
}
/** A labelled field in a form (known networks, access key): small label above the control. */
function FormField({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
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
        {hint && <span className="settings-hint text-xs text-muted leading-snug line-clamp-2 md:line-clamp-none md:truncate">{hint}</span>}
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
      <form
        onSubmit={(e) => { e.preventDefault(); add(); }}
        className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem_auto] gap-x-3 gap-y-3 items-end pt-2 pb-4 shrink-0"
      >
        <FormField label="SSID" className="col-span-2 sm:col-span-1">
          <input value={ssid} onChange={(e) => setSsid(e.target.value)} placeholder="Network name" className={fieldCls} />
        </FormField>
        <FormField label="BSSID" className="col-span-2 sm:col-span-1">
          <input value={bssid} onChange={(e) => setBssid(e.target.value)} placeholder="Any (optional)" className={fieldCls} />
        </FormField>
        <FormField label="Band" className="col-span-2 sm:col-span-1">
          <SelectBox value={band} onChange={setBand}>
            <option value="2.4GHz">2.4 GHz</option><option value="5GHz">5 GHz</option>
          </SelectBox>
        </FormField>
        <button type="submit" disabled={!ssid} className={cn(formButtonCls, "col-span-2 sm:col-span-1")}>
          <Plus size={15} aria-hidden="true" /> Add network
        </button>
      </form>
      <div className="flex flex-col min-h-0 overflow-y-auto [&>*]:border-t [&>*]:border-line">
        {data?.known_networks.map((n) => (
          <div key={n.id} className="settings-row flex items-center gap-3 font-mono text-sm min-w-0">
            <span className="text-text flex-1 truncate">{n.ssid}</span>
            <span className="text-muted truncate">{n.bssid ?? "any BSSID"}</span>
            <span className="text-muted w-16 shrink-0">{n.band ?? "any"}</span>
            <button type="button" onClick={() => remove(n.id)} aria-label={`Remove ${n.ssid}`} title="Remove"
              className="settings-input aspect-square inline-flex items-center justify-center rounded-[var(--spectre-control-radius)] text-muted hover:text-high hover:bg-field focus-visible:outline-2 focus-visible:outline-primary">
              <Trash2 size={15} aria-hidden="true" />
            </button>
          </div>
        ))}
        {(data?.known_networks.length ?? 0) === 0 && (
          <p className="settings-row flex items-center text-sm text-muted">No trusted networks yet. Trust an access point from Inventory, or add one above.</p>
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
      <form
        onSubmit={(e) => { e.preventDefault(); if (cur && nw.length >= 12) change(); }}
        className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-x-3 gap-y-3 items-end pt-2"
      >
        <FormField label="Current key" className="col-span-2 sm:col-span-1">
          <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" className={fieldCls} />
        </FormField>
        <FormField label="New key" className="col-span-2 sm:col-span-1">
          <input type="password" value={nw} onChange={(e) => setNw(e.target.value)} autoComplete="new-password" className={fieldCls} />
        </FormField>
        <button type="submit" disabled={!cur || nw.length < 12} className={cn(formButtonCls, "col-span-2 sm:col-span-1")}>
          <KeyRound size={15} aria-hidden="true" /> Update key
        </button>
      </form>
      {msg && <p role="status" className="text-sm text-muted mt-3">{msg}</p>}
    </Panel>
  );
}
