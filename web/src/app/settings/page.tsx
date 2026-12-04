/**
 * Settings — detection tuning, retention, Wazuh forwarding, the evil-twin
 * allowlist, and console access key. Author: gurvinny
 */
"use client";

import { useEffect, useState } from "react";
import { Trash2, Plus, Save, Check } from "lucide-react";
import { api } from "@/lib/api";
import { usePoll } from "@/hooks/usePoll";
import { Panel, Pill, Screen } from "@/components/ui";
import { useTheme } from "@/components/ThemeProvider";
import { THEMES } from "@/lib/theme";
import type { KnownNetwork } from "@/lib/types";

type Settings = Record<string, string | number | boolean>;

const NUM = (v: unknown) => (typeof v === "number" ? v : Number(v));

export default function SettingsPage() {
  const { data, refresh } = usePoll<{ settings: Settings }>("/api/settings", 30000);
  const [draft, setDraft] = useState<Settings | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (data?.settings && !draft) setDraft(data.settings);
  }, [data, draft]);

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

  if (!draft) {
    return <p className="font-mono text-xs text-ink-mute">loading settings…</p>;
  }

  const dirty = !!data?.settings && JSON.stringify(data.settings) !== JSON.stringify(draft);

  return (
    <Screen>
      <div className="settings-bar flex items-center gap-3 shrink-0">
        <div className="min-w-0">
          <h1 className="font-display text-lg tracking-wide text-ink">Settings</h1>
          <p className="hidden sm:block font-mono text-[0.66rem] text-ink-mute">Sensor tuning applies on save. Theme applies at once.</p>
        </div>
        <button
          onClick={save}
          disabled={!dirty && !saved}
          className="ml-auto flex items-center gap-1.5 font-mono text-xs px-3 py-2 rounded-sm border border-phosphor-dim text-phosphor bg-phosphor/10 hover:bg-phosphor/20 disabled:opacity-50"
        >
          {saved && !dirty ? <Check size={13} /> : <Save size={13} />} {saved && !dirty ? "SAVED" : dirty ? "SAVE CHANGES" : "NO CHANGES"}
        </button>
      </div>

      <div className="settings-grid grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 xl:gap-[var(--cc-gap)] xl:flex-1 xl:min-h-0">
        <div className="settings-col">
          <Panel title="Detection thresholds" sub="Rule triggers, per BSSID" bodyClassName="settings-body">
            <Rows>
              <Num label="Deauth flood frames" hint="within the window" k="deauth_threshold" v={NUM(draft.deauth_threshold)} set={set} />
              <Num label="Deauth window" unit="s" k="deauth_window_seconds" v={NUM(draft.deauth_window_seconds)} set={set} />
              <Num label="Beacon flood BSSIDs" hint="distinct" k="beacon_flood_distinct_bssids" v={NUM(draft.beacon_flood_distinct_bssids)} set={set} />
              <Num label="Probe flood requests" k="probe_flood_threshold" v={NUM(draft.probe_flood_threshold)} set={set} />
              <Num label="Probe flood sources" hint="a few loud devices is not a flood" k="probe_flood_min_sources" v={NUM(draft.probe_flood_min_sources)} set={set} />
              <Num label="Flood window" unit="s" k="flood_window_seconds" v={NUM(draft.flood_window_seconds)} set={set} />
              <Num label="RSSI jump" unit="dB" k="rssi_jump_db" v={NUM(draft.rssi_jump_db)} set={set} />
              <Num label="Threat cooldown" unit="s" hint="mutes a repeating alert" k="threat_cooldown_seconds" v={NUM(draft.threat_cooldown_seconds)} set={set} />
            </Rows>
          </Panel>
          <Panel title="Alert rules" bodyClassName="settings-body">
            <Rows>
              <Toggle label="New devices" k="new_device_alerts" v={!!draft.new_device_alerts} set={set} />
              <Toggle label="Randomized-MAC devices" hint="noisy, off by default" k="alert_randomized_devices" v={!!draft.alert_randomized_devices} set={set} />
              <Toggle label="Evil-twin learn mode" hint="trust the first BSSID per SSID" k="evil_twin_learn" v={!!draft.evil_twin_learn} set={set} />
            </Rows>
          </Panel>
        </div>

        <div className="settings-col">
          <Panel
            title="Retention & lifecycle"
            sub="Active, then archived, then purged. Trusted APs and muted devices never expire."
            bodyClassName="settings-body"
          >
            <Rows>
              <Num label="Raw frames kept" unit="h" k="raw_retention_hours" v={NUM(draft.raw_retention_hours)} set={set} />
              <Num label="Disk guard" unit="%" hint="prune early above this" k="disk_guard_percent" v={NUM(draft.disk_guard_percent)} set={set} />
              <Num label="Device active window" unit="s" k="device_active_seconds" v={NUM(draft.device_active_seconds)} set={set} />
              <Num label="Device retention" unit="h" k="device_retention_hours" v={NUM(draft.device_retention_hours)} set={set} />
              <Num label="AP active window" unit="s" k="ap_active_seconds" v={NUM(draft.ap_active_seconds)} set={set} />
              <Num label="AP retention" unit="h" k="ap_retention_hours" v={NUM(draft.ap_retention_hours)} set={set} />
            </Rows>
          </Panel>
          <Panel
            title="Wazuh forwarding"
            sub="RFC 5424 syslog"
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
        </div>

        <div className="settings-col md:col-span-2 xl:col-span-1">
          <Appearance />
          <KnownNetworks />
          <PasswordCard />
        </div>
      </div>
    </Screen>
  );
}

/* ── appearance / theme ── */
function Appearance() {
  const { theme, setTheme } = useTheme();
  return (
    <Panel
      title="Appearance"
      sub="This browser only. Motion follows reduce-motion."
      right={
        <div role="group" aria-label="Theme" className="flex rounded-sm border border-scope-line overflow-hidden">
          {THEMES.map((t) => {
            const active = t.id === theme;
            return (
              <button
                key={t.id}
                onClick={() => setTheme(t.id)}
                aria-pressed={active}
                className={`flex items-center gap-1.5 px-3 h-11 xl:h-auto xl:py-1.5 font-mono text-xs transition-colors ${
                  active ? "bg-phosphor/15 text-phosphor" : "text-ink-mute hover:text-ink"
                }`}
              >
                <span
                  className="w-3 h-3 rounded-full border border-line-strong"
                  style={{ background: t.id === "light" ? "#ffffff" : "#000000" }}
                />
                {t.label}
              </button>
            );
          })}
        </div>
      }
      className="pb-4 md:pb-5"
      bodyClassName="hidden"
    >
      {null}
    </Panel>
  );
}

/* ── field controls: one compact row each, label left and control right ── */
function Rows({ dim, children }: { dim?: boolean; children: React.ReactNode }) {
  return <div className={`flex flex-col divide-y divide-scope-line/60 ${dim ? "opacity-55" : ""}`}>{children}</div>;
}
function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3" title={hint}>
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-ink xl:truncate">{label}</span>
        {hint && <span className="settings-hint font-mono text-[0.6rem] text-ink-mute xl:truncate">{hint}</span>}
      </span>
      {children}
    </label>
  );
}
const inputCls =
  "settings-input font-mono text-sm bg-scope-bg border border-scope-line rounded-sm px-2.5 text-ink focus:border-phosphor min-w-0";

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
        <span className="w-5 font-mono text-[0.66rem] text-ink-mute">{unit ?? ""}</span>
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
      className={`settings-switch w-9 h-5 rounded-full border transition-colors shrink-0 ${on ? "bg-phosphor/20 border-phosphor-dim" : "bg-scope-bg border-scope-line"}`}
    >
      <span className={`absolute top-0.5 w-3.5 h-3.5 rounded-full transition-all ${on ? "left-4 bg-phosphor" : "left-0.5 bg-ink-mute"}`} />
    </button>
  );
}
function Toggle({ label, hint, k, v, set }: { label: string; hint?: string; k: string; v: boolean; set: (k: string, v: boolean) => void }) {
  return (
    <div className="settings-row grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3" title={hint}>
      <span className="flex flex-col min-w-0">
        <span className="text-sm text-ink xl:truncate">{label}</span>
        {hint && <span className="settings-hint font-mono text-[0.6rem] text-ink-mute xl:truncate">{hint}</span>}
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
      className="xl:flex-1 xl:min-h-0"
      bodyClassName="settings-body flex flex-col min-h-0"
    >
      <div className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] xl:grid-cols-[minmax(0,1fr)_auto] gap-2 mb-2 shrink-0">
        <input value={ssid} onChange={(e) => setSsid(e.target.value)} placeholder="SSID" aria-label="SSID" className={inputCls} />
        <input value={bssid} onChange={(e) => setBssid(e.target.value)} placeholder="BSSID (optional)" aria-label="BSSID" className={inputCls} />
        <select value={band} onChange={(e) => setBand(e.target.value)} aria-label="Band" className={inputCls}>
          <option>2.4GHz</option><option>5GHz</option>
        </select>
        <button onClick={add} disabled={!ssid} className="settings-input flex items-center justify-center gap-1 font-mono text-xs px-3 border border-phosphor-dim text-phosphor rounded-sm hover:bg-phosphor/10 disabled:opacity-40">
          <Plus size={13} /> Add
        </button>
      </div>
      <div className="flex flex-col divide-y divide-scope-line/60 min-h-0 overflow-y-auto">
        {data?.known_networks.map((n) => (
          <div key={n.id} className="flex items-center gap-3 py-2 font-mono text-xs min-w-0">
            <span className="text-ink flex-1 truncate">{n.ssid}</span>
            <span className="text-ink-dim truncate">{n.bssid ?? "any BSSID"}</span>
            <span className="text-ink-mute">{n.band ?? "any"}</span>
            <button onClick={() => remove(n.id)} aria-label={`Remove ${n.ssid}`} className="text-ink-mute hover:text-alert">
              <Trash2 size={13} />
            </button>
          </div>
        ))}
        {(data?.known_networks.length ?? 0) === 0 && (
          <p className="font-mono text-xs text-ink-mute py-2">No trusted networks yet.</p>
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
      setMsg("Could not update — check current key.");
    }
  }

  return (
    <Panel title="Console access key" sub="At least 12 characters." bodyClassName="settings-body">
      <div className="grid grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 items-center">
        <input type="password" value={cur} onChange={(e) => setCur(e.target.value)} placeholder="Current key" aria-label="Current key" autoComplete="current-password" className={inputCls} />
        <input type="password" value={nw} onChange={(e) => setNw(e.target.value)} placeholder="New key" aria-label="New key" autoComplete="new-password" className={inputCls} />
        <button onClick={change} disabled={!cur || nw.length < 12} className="settings-input col-span-2 xl:col-span-1 px-3 font-mono text-xs border border-scope-line text-ink rounded-sm hover:border-phosphor-dim disabled:opacity-40">
          Update key
        </button>
      </div>
      {msg && <p className="font-mono text-[0.66rem] text-phosphor-dim mt-2">{msg}</p>}
    </Panel>
  );
}
