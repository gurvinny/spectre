/** Shared API/WebSocket types. Author: gurvinny */

export interface Frame {
  ts: number;
  sensor: string;
  band: string;
  type: string;
  ch: number | null;
  rssi: number | null;
  src: string | null;
  dst: string | null;
  bssid: string | null;
  ssid: string | null;
}

export interface Threat {
  /** Stored row id (DET-%04d); absent only when the sensor could not store it. */
  id?: number;
  ts: number;
  rule: string;
  severity: string;
  rank: number;
  title: string;
  band: string;
  bssid: string | null;
  ssid: string | null;
  src: string | null;
  detail: Record<string, unknown>;
  wazuh_sent?: boolean;
}

export interface Sensor {
  sensor: string;
  band: string;
  frames: number;
  fps: number;
  online: boolean;
  last_seen: number;
}

export interface WazuhStatus {
  enabled: boolean;
  host: string;
  port: number;
  proto: string;
  sent: number;
  failures: number;
  last_error: string | null;
  /** Worked out on the sensor; the console only maps it to a look. */
  state: "ok" | "stale" | "error" | "off" | "waiting";
  reason: "disabled" | "not_configured" | null;
  /** Seconds since the last clean send, on the sensor's clock; null if none. */
  last_sent_age_s: number | null;
  window_s: number;
}

export interface Overview {
  armed: boolean;
  uptime_seconds: number;
  fps: number;
  total_frames: number;
  devices: number;
  access_points: number;
  known_aps: number;
  /** APs heard only through client data (#207); included in access_points. */
  inferred_aps: number;
  threats_last_hour: number;
  sensors: Sensor[];
  band_breakdown: Record<string, number>;
  frame_types: Record<string, number>;
  channels: Record<string, number>;
  top_talkers: { mac: string; frames: number }[];
  wazuh: WazuhStatus;
}

export interface Device {
  mac: string;
  first_seen: number;
  last_seen: number;
  bands: string;
  last_rssi: number | null;
  min_rssi: number | null;
  max_rssi: number | null;
  frames: number;
  is_random: number;
  /** Retired by the sensor (#206). Kept optional only for Battlespace (out of v1 scope). */
  last_ssid?: string | null;
  /** The AP this device is connected to, from data frames (#206); null once expired. */
  assoc_bssid: string | null;
  assoc_seen: number | null;
  /** That AP's SSID, resolved when read; null when unknown or hidden. */
  assoc_ssid: string | null;
  /** Networks it probes for, newest first (at most 8). */
  last_probed_ssid: string | null;
  probed_ssids: string[];
  /** Derived by the sensor (#205): "ap" rows appear only when asked for. */
  role: "client" | "ap" | "both";
  /** ToDS data frames this MAC sent: client evidence for an AP. */
  client_frames: number;
}

export interface AccessPoint {
  bssid: string;
  ssid: string | null;
  band: string;
  channels: string;
  first_seen: number;
  last_seen: number;
  last_rssi: number | null;
  beacons: number;
  is_known: number;
  /** "data": inferred from client data frames, no beacon heard yet (#207). */
  observed_via: "beacon" | "data";
}

export interface KnownNetwork {
  id: number;
  ssid: string;
  bssid: string | null;
  band: string | null;
  note: string;
  added_at: number;
}

/** Which MACs of a pasted list (2+) matched no row in this scope with these
 *  filters; `other_tab` are those the other inventory table holds. Normalized
 *  lowercase hex, no separators. */
export interface InventoryCoverage {
  asked: number;
  missing: string[];
  other_tab: string[];
  truncated: boolean;
}

export interface DevicesResponse {
  devices: Device[];
  capped: boolean;
  coverage: InventoryCoverage | null;
}

export interface AccessPointsResponse {
  access_points: AccessPoint[];
  capped: boolean;
  coverage: InventoryCoverage | null;
}

export interface SearchResponse {
  results: SearchResult[];
  macs: string[];
}

export interface SearchResult {
  kind: "device" | "ap" | "threat" | "known";
  ref: string;
  label: string;
  sub: string;
  band: string;
}

export type WsMessage =
  | { type: "snapshot"; overview: Overview }
  | { type: "batch"; frames: Frame[]; threats: Threat[]; fps: number };

/** Newest health and config of one sniffer board, from GET /api/boards. */
export interface BoardHealth {
  rx_total: number | null;
  emitted: number | null;
  lost: number | null;
  loss_pct: number | null;
  drops: Record<string, number | null>;
  uart_bps: number | null;
  /** Share of the UART line rate in use; null on a USB link, which has no line rate. */
  uart_load: number | null;
  /** The data link telemetry names (firmware 2.1.0 and later); null before that. */
  link?: "usb" | "uart" | null;
  usb_bps?: number | null;
  /** Lines the USB host did not take, since boot. */
  drop_usb?: number | null;
  queue_fill: number | null;
  heap: number | null;
  heap_min: number | null;
  temp_c: number | null;
  uptime_ms: number | null;
}

export interface BoardAck {
  cmd?: string;
  id?: string;
  ok?: boolean;
  err?: string;
  config?: Record<string, unknown>;
  received_at: number;
}

export interface Board {
  sensor_id: string;
  band: string | null;
  last_seen: number | null;
  controllable: boolean;
  firmware: {
    chip: string | null;
    fw: string | null;
    ver: string | null;
    elf_sha: string | null;
    reset: string | null;
    baud: number | null;
    link?: "usb" | "uart" | null;
    caps: string[] | null;
    booted_at: number | null;
    /** The board restarted while nothing read its port: the stored boot line is
     *  from an earlier boot. ver/elf_sha still come from telemetry. */
    boot_missed?: boolean;
  } | null;
  plan: {
    channels: string | null;
    dwell_ms: number | null;
    pin: number | null;
    filter: string[] | null;
    dedup: number | null;
    ap_info_s: number | null;
  };
  health: BoardHealth;
  last_cmd: { id: string; command: Record<string, unknown>; user: string; sent?: number;
              error?: string; received_at: number } | null;
  last_ack: BoardAck | null;
  /** Lines from this board that did not parse since the sensor started. */
  malformed_lines?: number;
  /** Its newest stored rx_total readings (telemetry, one per 10 s), oldest first. */
  rx_history?: RxSample[];
}

/** One reading of a board's cumulative received-frame counter. */
export interface RxSample { t: number; rx: number }

export interface BoardsResponse {
  control_enabled: boolean;
  boards: Board[];
}
