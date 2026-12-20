# Changelog

All notable changes to SPECTRE. Versions follow [Semantic Versioning](https://semver.org/). The sensor and
web console share one version; the firmware has its own (`firmware/spectre-sniffer/version.txt`), and each
release names the firmware it ships.

## [Unreleased]

## [1.0.0-beta.3] - 2026-12-19

Sensor and console `1.0.0-beta.3`, firmware `2.1.0` (unchanged).

### Console
- Inventory gets a Sort & filter control: sort by last seen, strongest or weakest signal, or most beacons
  (access points), and filter by band and by Trusted only (access points) or Muted only (devices). On a
  phone it opens as a bottom sheet. Each active choice shows as a removable chip.
- Inventory search takes a pasted list of MACs (commas, spaces or one per line, colon or dash form, and
  MACs quoted, bracketed or labelled as in JSON, CSV or `src=` log lines) and
  shows one row per MAC, with "N of M matched" and the MACs it did not find. A MAC that belongs on the
  other tab gets a link there.
- The whole Inventory view (tab, scope, search, sort, filters) lives in the URL, so a link reproduces it
  and a reload keeps it.
- Global search takes a MAC list too, and offers "Open all in Inventory".
- The header search box grows into the free space, so its full label shows instead of being cut off.
- Inventory Devices gets a Show filter (Clients, Clients only, APs only, AP + client, All) and an AP+C
  badge on a device that also beacons as an access point. Settings > Retention adds "AP client
  evidence" (#205).
- Inventory: Connected to and Probing for replace Last SSID. "Connected to" shows the AP's SSID and
  BSSID and links to its row on the Access points tab; "Probing for" shows the newest probed SSID and
  "+N", with the full list on hover and focus. Phone cards show the same two lines. Settings >
  Retention adds "Association expiry" (#206).
- Inventory Access points: an AP heard only through its clients' data shows "Inferred, no beacon
  heard" in place of its SSID, has no Trust control until a beacon confirms it, and the Sort & filter
  control adds "Hide inferred". Settings > Retention adds "Inferred AP minimum" and "Inferred AP
  window" (#207).

### Sensor
- `/api/devices` and `/api/access-points` take `q`, `band`, `sort` and `muted`/`trusted`, applied in SQL
  before the row limit, so unrelated rows no longer crowd matches out. Responses add `capped` (the limit
  was hit) and, for a list of 2+ MACs, `coverage`. A MAC list is read up to its first 64 MACs.
- `/api/search` returns the MACs it parsed (`macs`) alongside `results`.
- Access points are no longer listed or counted as client devices. A device's role (client, ap or
  both) is derived when the inventory is read: an AP is a MAC that beacons or that Known Networks
  names, and it also counts as a client only after `client_evidence_min_frames` (default 5) ToDS data
  frames. Probe requests, AUTH and ASSOC never count. `/api/devices?role=clients|client|ap|both|all`
  (default `clients`); the `devices` count in the overview and the Wazuh summary follows the same
  rule (#205).
- Association from data frames: a device's `assoc_bssid` comes from ToDS (sender) or FromDS
  (receiver, which gets a device row if it has not transmitted yet) data frames only, expires after
  `assoc_expiry_seconds` (default 300) without data, and is never cleared by deauth, disassoc, auth or
  assoc frames. `/api/devices` rows carry `assoc_bssid`, `assoc_seen` and `assoc_ssid` (the AP's SSID,
  read at request time). Probed SSIDs are kept separately (`last_probed_ssid`, `probed_ssids`, newest
  first, at most 8) and device search covers them. `last_ssid` is no longer returned (#206).
- APs heard only through client data frames are listed as inferred: a BSSID named by at least
  `inferred_ap_min_frames` (default 5) ToDS or FromDS data frames within `inferred_ap_window_seconds`
  (default 60) becomes an AP row with `observed_via: "data"` and no SSID; management frames never
  count, and the candidate list is capped at 4096 BSSIDs. A later beacon confirms it in place. They
  cannot be trusted until a beacon confirms them: a Known Networks entry for one is accepted but
  applies only once a beacon arrives. `/api/access-points?inferred=show|hide` (default `show`); the
  overview adds `inferred_aps`, and `known_aps` counts only beacon-confirmed APs. A stored AP is never
  downgraded to inferred or loses its SSID when it is re-seen only through data (#207).
- The session cookie is marked `Secure` when the console is reached over HTTPS, directly or through a
  trusted proxy's `X-Forwarded-Proto`. `SPECTRE_SECURE_COOKIE=true|false` forces it either way; plain
  HTTP setups keep working unchanged (#198).

### Deployment
- New optional `docker-compose.tls.yml`: one HTTPS origin through nginx (pinned by version and
  digest), with 4100/8100 unpublished, all capabilities dropped on the sensor and web app, and only
  the four nginx needs kept on the proxy. A smoke test (`deploy/tls/smoke/smoke.sh`) checks it in CI.
  See [docs/deployment.md](docs/deployment.md#https-optional) (#199).

### Fixed
- Global search for one MAC no longer also matches devices that hold the same octets in another order,
  and a list of MACs no longer returns nothing.
- An access point trusted or untrusted while it was quiet now shows its real trust state, and an AP
  trusted after it went quiet is no longer purged with the stale ones.

## [1.0.0-beta.2] - 2026-12-14

Sensor and console `1.0.0-beta.2`, firmware `2.1.0` (unchanged).

### Console
- New Light and Dark themes replace the four dark skins. A skin saved by a beta build loads as Dark.
  Dark keeps a pure black canvas for OLED screens.
- New shell. Wide screens get a header with the full navigation. Narrower screens get a compact header,
  bottom tabs and a menu drawer, so the sidebar no longer squeezes content at phone width.
- New SPECTRE logo: an octagon with two signal arcs over a diamond, and an angular wordmark. It replaces
  the peak mark in the console header, the favicon set, the README banner and the social preview.
- New typefaces: Geist for the interface and titles, Geist Mono for data.
- One-screen layout on every view from 1280x720 up, a channel-based threat radar on the Command Center,
  and a Settings menu with an About section.
- Rebuilt spectrogram waterfall over the full channel grid, per-board rate sparklines, a live frame
  ticker, and card lists on phones.
- Inventory shows each row's trust control on hover or keyboard focus, and groups its counts.
- Border colour utilities now apply.
- Closing search or the menu returns focus to the control that opened it.
- The starfield background is gone.

### Sensor
- `/health` and `/api/status` no longer report the version; the new `GET /api/version` does, behind login.
- `GET /api/threats/{id}` returns one threat, and the live feed carries threat ids.

### Fixed
- Wazuh decoder in `docs/wazuh-integration.md` now matches on a real manager. It keyed on
  `program_name`, which the Wazuh pre-decoder never extracts from an RFC 5424 line, so no event decoded.
  The parent decoder now matches the 5424 header itself (tested with `wazuh-logtest` on 4.14.8), and the
  doc warns that a literal `<` in a pattern stops the manager. `test_wazuh_docs.py` now models that
  pre-decoder behaviour and fails on the old decoder (#172). Verified end to end on a Wazuh 4.14.8 manager:
  a threat from a live sensor raised its deauth-flood rule in `alerts.json`.

### Security
- Threat tooltips escape their HTML, and the console serves a Content Security Policy and hardening headers.
- The theme bootstrap script escapes the JSON embedded in it (CodeQL `js/bad-code-sanitization`, #191).

## [1.0.0-beta.1] - 2026-11-18

First tagged release. Sensor and console `1.0.0-beta.1`, firmware `2.1.0`.

### Firmware (2.1.0)
- Open ESP-IDF sniffer for the ESP32-C5, one image for both bands. The band, channel plan and dwell are set
  by command and kept in NVS.
- Each frame carries its radio and 802.11 detail, a sequence number and the board's uptime. Periodic
  telemetry reports receive and drop counters, queue use, heap, stack, temperature and link throughput.
- Streams over the chip's native USB port (USB-Serial-JTAG) when a host is attached, with a bounded write
  timeout and a `drop_usb` counter. The UART stays available at 921600 baud.
- A 64 KiB receive ring, with ring accounting that no longer overshoots.
- Console logs are kept off the data lines.
- `firmware/flash.py` flashes a CI or local image, verifies it against its app descriptor and `SHA256SUMS`,
  and soaks the result.

### Sensor
- Ingests the v2 line contract, and stores board lifecycle events (boots, bad lines with their raw bytes)
  and telemetry.
- Board health panel, with board control behind a setting.
- Native USB serial ports, with a reader that reopens a port that goes away.
- Detection:
  - Deauth floods skip retransmissions and protected frames.
  - Beacon and probe floods are counted per band, and probe floods name their loudest sources.
  - Probe floods need a floor of distinct sources (`probe_flood_min_sources`, default 40).
  - Evil-twin bands are pinned per BSSID.
  - An RSSI anomaly must hold for the next reading, compared per channel.
  - Stored AP info is restored into detection at startup.
- API reads and store writes stay off the event loop. A slow WebSocket client drops its oldest batch.
- Cross-origin access is restricted, password attempts are throttled and row limits are bounded.
- Every detection is mapped to ATT&CK, and Wazuh severities are corrected.
- The simulator and replay emit v2 firmware lines.

### Console
- The firmware card follows the running image.
- The 3D battlespace view is behind an experimental flag.
- A setting for the probe-flood source floor.
- The live threat window loads the stored recent threats on every connect, so the active count, the
  Active threats panel and the radar include threats from before the page opened.
- The Boards page follows each board's data link: UART load on a UART, throughput and refused lines
  on native USB.
- A brand mark, favicon set and web manifest. The header mark follows the active skin.

### Documentation
- Refreshed screenshots from the simulator, a four-skin showcase, and example addresses in the
  documentation ranges (RFC 5737).

### Quality
- Floored unit suites with curated mutation catalogues for the sensor, console, firmware and flash tool.
- Browser QA against a simulated sensor, CodeQL, and Trivy repository and image scans in CI.

### Flashing
See [docs/flashing.md](docs/flashing.md). The release assets are the application image (the same for both bands),
its ELF, the bootloader, the partition table, `flasher_args.json` and `SHA256SUMS`. Check the sums before flashing; `flash.py` checks them again.
