/**
 * The Settings menu: its sections, which settings keys each one edits, and
 * the section a URL hash points at.
 */

export interface SettingsSection {
  id: string;
  label: string;
  group: string;
  /** Settings keys this section edits; drives its unsaved-changes dot. */
  keys: readonly string[];
}

export const SECTIONS: readonly SettingsSection[] = [
  {
    id: "detection", label: "Detection", group: "Sensor tuning",
    keys: ["deauth_threshold", "deauth_window_seconds", "beacon_flood_distinct_bssids", "probe_flood_threshold",
      "probe_flood_min_sources", "flood_window_seconds", "rssi_jump_db", "threat_cooldown_seconds"],
  },
  { id: "alerts", label: "Alert rules", group: "Sensor tuning", keys: ["new_device_alerts", "alert_randomized_devices", "evil_twin_learn"] },
  {
    id: "retention", label: "Retention", group: "Sensor tuning",
    keys: ["raw_retention_hours", "disk_guard_percent", "device_active_seconds", "device_retention_hours",
      "ap_active_seconds", "ap_retention_hours", "client_evidence_min_frames", "assoc_expiry_seconds",
      "inferred_ap_min_frames", "inferred_ap_window_seconds"],
  },
  {
    id: "wazuh", label: "Wazuh forwarding", group: "Sensor tuning",
    keys: ["wazuh_enabled", "wazuh_host", "wazuh_port", "wazuh_proto", "wazuh_app_name", "summary_interval_seconds"],
  },
  { id: "allowlist", label: "Known networks", group: "Sensor tuning", keys: [] },
  { id: "appearance", label: "Appearance", group: "Console", keys: [] },
  { id: "access", label: "Access key", group: "Console", keys: [] },
  { id: "about", label: "About", group: "Console", keys: [] },
];

export const DEFAULT_SECTION = SECTIONS[0].id;

/**
 * The menu: settings grouped by job (Grv 12-14). Every section but About is
 * listed once; About is not a setting and sits apart at the foot.
 */
export interface MenuLayout {
  groups: { title: string; ids: string[] }[];
  labels: Record<string, string>;
}
export const MENU: MenuLayout = {
  groups: [
    { title: "Detection", ids: ["detection", "alerts", "allowlist"] },
    { title: "Data", ids: ["retention", "wazuh"] },
    { title: "Console", ids: ["appearance", "access"] },
  ],
  labels: { detection: "Thresholds" },
};

/** The section a location hash names ("#wazuh"), or the default. */
export function sectionFromHash(hash: string | null | undefined): string {
  const id = (hash ?? "").replace(/^#/, "").trim().toLowerCase();
  return SECTIONS.some((s) => s.id === id) ? id : DEFAULT_SECTION;
}

/** Ids of the sections whose keys differ between the saved and draft settings. */
export function dirtySections(
  saved: Record<string, unknown> | null | undefined,
  draft: Record<string, unknown> | null | undefined,
): Set<string> {
  const out = new Set<string>();
  if (!saved || !draft) return out;
  for (const s of SECTIONS) {
    if (s.keys.some((k) => saved[k] !== draft[k])) out.add(s.id);
  }
  return out;
}
