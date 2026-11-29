<br/>

<div align="center">

<img src="docs/assets/spectre-banner.svg" alt="SPECTRE" width="100%"/>

<br/>

**A wireless intrusion-detection sensor. Two radios watch the air. Nothing gets on quietly.**

<br/>

[![WIDS](https://img.shields.io/badge/▁▂▃-WIRELESS%20IDS-35E0C4.svg?style=for-the-badge&labelColor=0a0e12)](#-what-it-does)

<br/>

[![CI](https://img.shields.io/github/actions/workflow/status/gurvinny/spectre/ci.yml?branch=main&style=flat-square&label=CI&labelColor=0a0e12&color=35E0C4)](../../actions/workflows/ci.yml)
[![CodeQL](https://img.shields.io/github/actions/workflow/status/gurvinny/spectre/codeql.yml?branch=main&style=flat-square&label=CodeQL&labelColor=0a0e12&color=35E0C4)](../../actions/workflows/codeql.yml)
[![Browser QA](https://img.shields.io/github/actions/workflow/status/gurvinny/spectre/browser-qa.yml?branch=main&style=flat-square&label=Browser%20QA&labelColor=0a0e12&color=35E0C4)](../../actions/workflows/browser-qa.yml)
[![Version](https://img.shields.io/badge/Version-1.0.0--beta.1-35E0C4.svg?style=flat-square&labelColor=0a0e12)](#)
[![License](https://img.shields.io/badge/License-AGPL--3.0-35E0C4.svg?style=flat-square&logo=gnu&logoColor=white&labelColor=0a0e12)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.14-35E0C4.svg?style=flat-square&logo=python&logoColor=white&labelColor=0a0e12)](sensor/)
[![FastAPI](https://img.shields.io/badge/FastAPI-async-35E0C4.svg?style=flat-square&logo=fastapi&logoColor=white&labelColor=0a0e12)](sensor/)
[![Next.js](https://img.shields.io/badge/Next.js-16-C9D6DF.svg?style=flat-square&logo=nextdotjs&logoColor=white&labelColor=0a0e12)](web/)
[![Tailwind](https://img.shields.io/badge/Tailwind-v4-9B8CFF.svg?style=flat-square&logo=tailwindcss&logoColor=white&labelColor=0a0e12)](web/)
[![SQLite](https://img.shields.io/badge/SQLite-WAL-F5A623.svg?style=flat-square&logo=sqlite&logoColor=white&labelColor=0a0e12)](sensor/spectre/store.py)
[![Wazuh](https://img.shields.io/badge/Wazuh-RFC%205424-FF4D5E.svg?style=flat-square&logo=wazuh&logoColor=white&labelColor=0a0e12)](docs/wazuh-integration.md)
[![Self-Hosted](https://img.shields.io/badge/Self--Hosted-Docker-35E0C4.svg?style=flat-square&logo=docker&logoColor=white&labelColor=0a0e12)](docker-compose.yml)
[![Single Maintainer](https://img.shields.io/badge/Maintainer-Single--Author-9B8CFF.svg?style=flat-square&logo=github&logoColor=white&labelColor=0a0e12)](CONTRIBUTING.md)

<br/>

<p>
  <a href="#-what-it-does"><b>What It Does</b></a> &nbsp;·&nbsp;
  <a href="#-the-console"><b>The Console</b></a> &nbsp;·&nbsp;
  <a href="#-features"><b>Features</b></a> &nbsp;·&nbsp;
  <a href="#-architecture"><b>Architecture</b></a> &nbsp;·&nbsp;
  <a href="#-hardware--firmware"><b>Hardware &amp; Firmware</b></a> &nbsp;·&nbsp;
  <a href="#-data-contract"><b>Data Contract</b></a> &nbsp;·&nbsp;
  <a href="#-detection-rules"><b>Detection</b></a> &nbsp;·&nbsp;
  <a href="#-quick-start"><b>Quick Start</b></a> &nbsp;·&nbsp;
  <a href="#-testing"><b>Testing</b></a> &nbsp;·&nbsp;
  <a href="#-deployment"><b>Deployment</b></a> &nbsp;·&nbsp;
  <a href="docs/README.md"><b>Docs</b></a> &nbsp;·&nbsp;
  <a href="#-author"><b>Author</b></a>
</p>

</div>

---

## ✦ What It Does

**SPECTRE** turns two **ESP32-C5** WiFi boards — one sniffing 2.4GHz, one on 5GHz — into a live, dual-band **wireless intrusion-detection system**. Each board runs SPECTRE's own open, receive-only firmware ([`firmware/`](firmware/README.md)), which streams every management and data frame it hears as JSON over the chip's native USB port (or a UART bridge), with drop counters so loss on the board is counted rather than silent.

SPECTRE ingests both streams simultaneously, running attack-detection rules in real-time, rendering the threats in a beautiful, spectrum-analyzer–styled **SOC console**, and forwarding confirmed alerts to **Wazuh** as RFC 5424 syslog.

Built for seamless transitions, it can be developed and fully tested on a dev machine with the boards attached, then moved **unchanged** to a production LXC container on Proxmox.

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'primaryColor': '#0a0e12',
    'primaryTextColor': '#fff',
    'primaryBorderColor': '#35E0C4',
    'lineColor': '#35E0C4',
    'secondaryColor': '#0a0e12',
    'tertiaryColor': '#0a0e12',
    'fontFamily': 'monospace'
  }
}}%%
flowchart LR
    A((("📡 The Air\n(2.4GHz + 5GHz)"))) -->|"802.11 frames"| B["ESP32-C5 ×2\n(Promiscuous)"]
    B -->|"JSON Stream"| C(["🔌 UART"])
    C -->|"Ingest"| D{"SPECTRE Sensor"}
    D -->|"WebSocket"| E["SOC Console"]
    D -->|"RFC 5424"| F["Wazuh SIEM"]

    style A fill:#0a0e12,stroke:#9B8CFF,stroke-dasharray: 5 5,stroke-width:2px
    style B fill:#0a0e12,stroke:#35E0C4,stroke-width:2px
    style C fill:#0a0e12,stroke:#35E0C4,stroke-width:2px
    style D fill:#0a0e12,stroke:#35E0C4,stroke-width:3px
    style E fill:#0a0e12,stroke:#C9D6DF,stroke-width:2px
    style F fill:#0a0e12,stroke:#FF4D5E,stroke-width:2px
```

> 💡 **Why it matters:** A single passive board hears tens of frames per second in an ordinary home, and far more in a busy one. SPECTRE keeps a rolling raw window for forensics, distills the rest into a complete device and AP inventory, and sends *only threats and periodic summaries* upstream. Your SIEM stays sharp instead of drowning in millions of frames per day.

---

## ✦ The Console

<div align="center">

<img src="docs/screenshots/02-command-center.png" alt="SPECTRE Command Center — live frame feed, channel spectrum, threat radar and headline counters" width="100%"/>

<sub><b>Command Center</b> — dual-band sensor health, rolling counters, channel spectrum, threat radar, and the raw frame feed streaming over a WebSocket.</sub>

</div>

<br/>

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/03-spectrum.png" alt="Spectrum analyzer and waterfall"/>
<br/><sub><b>Spectrum</b> — channel-utilization analyzer with peak-hold, over a waterfall that adds one row per second.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/05-threats.png" alt="Threat log with severity spine"/>
<br/><sub><b>Threats</b> — every detection with its rule, severity and evidence. Deauth flood, probe flood and RSSI anomaly firing here.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/04-inventory.png" alt="Device and access point inventory"/>
<br/><sub><b>Inventory</b> — the six simulated APs at the top, then the <code>FreeWiFi_*</code> BSSIDs a beacon flood created in about a second. A beacon flood, seen from the asset side.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/07-boards.png" alt="Board health for both sensor boards"/>
<br/><sub><b>Boards</b> — each board's firmware, channel plan, uptime, receive and loss counters, queue peak, heap and temperature. Retune, reset or reboot from here when board control is enabled.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/08-command-palette.png" alt="Command palette global search"/>
<br/><sub><b>⌘K</b> — global search across devices, APs and threats, backed by SQLite FTS5.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/06-settings.png" alt="Settings including known networks"/>
<br/><sub><b>Settings</b> — live detection tuning, Wazuh forwarding, and the Known Networks allowlist that evil-twin detection depends on.</sub>
</td>
</tr>
</table>

<br/>

<div align="center">

<img src="docs/screenshots/skins.png" alt="The Command Center in the four console skins: Phosphor, Amber, Ice and Nightvision" width="100%"/>

<sub><b>Four skins</b> — Phosphor, Amber, Ice and Nightvision, switched from the top bar. Status colours (threat red, 5 GHz violet, severities) stay fixed so an alert reads the same in every skin.</sub>

</div>

A 3D <b>Battlespace</b> view of the RF environment is also available as an experimental build option
(<code>NEXT_PUBLIC_EXPERIMENTAL=true</code>): a deterministic layout from frame metadata, <b>not</b> triangulation.

> These screenshots are the **built-in simulator** (`SPECTRE_SOURCE=sim`), not a capture of a real
> network — the SSIDs and MAC addresses in them are documentation-range placeholders. Set that in
> your `.env` and run `docker compose up -d --build`, and you get exactly this. See
> [Running without hardware](#-testing).

---

## ✦ Features

- 🎯 **Dual-band sensing** — 2.4GHz + 5GHz boards, each **auto-identified from its boot event** (USB re-enumeration can't mix them up).
- 📟 **Open firmware** — One ESP-IDF image for both boards, band and channel plan set by command and kept in NVS. Per-frame radio and 802.11 detail, per-AP security summaries, and receive/drop counters. A flash tool verifies every board against the image it was given.
- 🩺 **Board health and control** — The **Boards** page shows each board's firmware, channel plan, loss and link load (UART load, or USB throughput). Retune, reset or reboot a board from the console when `SPECTRE_BOARD_CONTROL=true`; every command is audited.
- ⚡ **Real-time detection** — Detects deauth/disassoc floods, rogue APs, evil twins, beacon & probe floods, new devices, and RSSI anomalies. All server-side, tunable in Settings without reflashing.
- 🎛️ **SOC threat console** — Live frame feed, complete device & AP inventory, threat log with a severity spine, channel-utilization spectrum sweeps, and throughput trends. Crafted with a dark RF-instrument aesthetic.
- 🛡️ **Wazuh forwarding** — Native RFC 5424 over UDP/TCP. Syslog severity intelligently mapped from threat severity. Sends only threats and summaries to preserve SIEM efficiency. Editable at runtime.
- 💾 **Smart retention** — Rolling raw-frame window (default 48h) + long-term aggregates. A proactive disk-usage guard prunes early before the partition fills.
- 🔐 **Secure & Local** — Single-password console with a first-run setup wizard. Config & session state stored safely in SQLite.
- 🧪 **Hardware-free testing** — A built-in simulator generates realistic traffic and injectable attack scenarios. A replay mode re-feeds a captured UART text file (one raw firmware line per line), paced by each frame's `uptime_ms`.

---

## ✦ Architecture

Two services configured elegantly via a single `docker-compose.yml`:

| Service | Stack | Port | Role |
|---|---|---|---|
| `sensor` | Python 3.14 · FastAPI · SQLite (stdlib core) | `8100` | UART ingest, detection, storage, Wazuh forwarding, API + WebSocket |
| `web` | Next.js 16 · Tailwind v4 · ECharts · three / react-three-fiber | `4100` | The SOC console |

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'primaryColor': '#0a0e12',
    'primaryTextColor': '#fff',
    'primaryBorderColor': '#35E0C4',
    'lineColor': '#35E0C4',
    'secondaryColor': '#0a0e12',
    'tertiaryColor': '#0a0e12',
    'fontFamily': 'monospace'
  }
}}%%
flowchart LR
    subgraph ESP["Hardware Sensors"]
        E1["ESP32-C5 · 2.4G<br/>fw v2 · 921600"]
        E2["ESP32-C5 · 5G<br/>fw v2 · 921600"]
    end

    subgraph Sensor["SPECTRE Sensor (Port 8100)"]
        R["Reader<br/>(async, DTR/RTS low)"]
        I["Parser<br/>(strip PRI, latch band, parse JSON)"]
        D{"Detection Engine"}
        S[("SQLite WAL<br/>frames · board_events · ap_info<br/>devices · aps · threats")]
        B["Boards API<br/>(health + gated commands)"]
        W["WebSocket Server"]
        T["Summary Ticker"]
    end

    subgraph Output["SOC & SIEM"]
        N["Next.js Console"]
        Z["Wazuh (RFC 5424)"]
    end

    E1 -- "ttyUSB0" --> R
    E2 -- "ttyUSB1" --> R
    B -. "JSON command" .-> R
    R -. "set / reboot" .-> E1
    R -. "set / reboot" .-> E2

    R --> I
    I -- "Stamp" --> D
    I --> S
    I --> W
    I --> T
    S --> B

    D -- "Threat Alerts" --> Z
    T -- "Tick Summaries" --> Z
    W -- "Live Stream" --> N
    B -- "REST" --> N

    style ESP fill:transparent,stroke:#9B8CFF,stroke-width:1px,stroke-dasharray: 5 5,color:#fff
    style Sensor fill:transparent,stroke:#35E0C4,stroke-width:1px,stroke-dasharray: 5 5,color:#fff
    style Output fill:transparent,stroke:#FF4D5E,stroke-width:1px,stroke-dasharray: 5 5,color:#fff

    style E1 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style E2 fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style R fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style I fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style D fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style S fill:#0a0e12,stroke:#F5A623,stroke-width:2px,color:#fff
    style B fill:#0a0e12,stroke:#9B8CFF,stroke-width:2px,color:#fff
    style W fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style T fill:#0a0e12,stroke:#35E0C4,stroke-width:2px,color:#fff
    style N fill:#0a0e12,stroke:#C9D6DF,stroke-width:2px,color:#fff
    style Z fill:#0a0e12,stroke:#FF4D5E,stroke-width:2px,color:#fff
```

> **Deep Dive:** Full component walk-through in **[docs/architecture.md](docs/architecture.md)**.

---

## ✦ Hardware & Firmware

Two ESP32-C5 development boards, two USB data cables, and a Linux host with Docker. That is the whole
bill of materials; nothing transmits. From firmware 2.1.0 a board streams over its native USB port when a
host is attached there (no baud rate, loss counted on the board), and over its UART bridge otherwise:
[docs/hardware.md](docs/hardware.md#native-usb-firmware-210).

| Step | Guide |
|---|---|
| Pick and connect the boards, get the ports into the container | [docs/hardware.md](docs/hardware.md) |
| Flash both boards (CI image or your own build), verify, update, roll back | [docs/flashing.md](docs/flashing.md) |
| Build the firmware, its line format, commands and counters | [firmware/README.md](firmware/README.md) |

```bash
docker compose stop sensor
python3 firmware/flash.py --port /dev/ttyUSB0 --band 2.4GHz --build fw-image
python3 firmware/flash.py --port /dev/ttyUSB1 --band 5GHz   --build fw-image
# .env: SERIAL_BAUD=921600
docker compose up -d sensor
```

Back up each board's flash before the first flash over its original firmware: it is the only way back.
[docs/flashing.md](docs/flashing.md#3-back-up-each-board-once-before-the-first-flash) has the commands.

---

## ✦ Data Contract

Each UART line is a syslog-tagged JSON object:

```json
<190>ESP32C5 wifi_sniffer: {"seq":47,"uptime_ms":2728,"ch":6,"rssi":-55,"type":"BEACON",
                            "src":"..","dst":"..","bssid":"..","ssid":"ExampleNet","nf":-95,"phy":"g"}
```

- `<190>` is a firmware-prepended syslog PRI (which SPECTRE strips).
- The board sends no wall clock; **SPECTRE stamps arrival times**, and `clock_sync` lines map the radio's
  microsecond timestamps onto them.
- `seq` counts frame lines since boot and resets on reboot; a gap is a line lost on the way to the host.
- Band identification comes from the `{"event":"boot","band":"2.4GHz"}` line.
- The v2 firmware (921600 baud; 460800 up to 2.0.4) keeps every key of the original sniffer firmware (115200 baud) and only adds
  new ones, so both are ingested.

> **Deep Dive:** Full schema and volume notes in **[docs/data-contract.md](docs/data-contract.md)**.

---

## ✦ Detection Rules

**Four rules ship today**, each a module under [`sensor/spectre/detect/`](sensor/spectre/detect/):

| Rule ID | Signature Logic | Default Severity |
|:---|:---|:---:|
| `deauth_flood` | Spike in `DEAUTH` + `DISASSOC` frame rate per BSSID over a rolling window. | <kbd style="background:#FF4D5E;color:#000;">&nbsp;HIGH&nbsp;</kbd> |
| `evil_twin` | An **allowlisted** SSID broadcast from an un-allowlisted BSSID or the wrong band. Requires a Known Networks entry — without one it has no baseline and never fires. | <kbd style="background:#b91c1c;color:#fff;">&nbsp;CRITICAL&nbsp;</kbd> |
| `beacon_probe_flood` | Abnormal count of distinct beaconing BSSIDs, or heavy probe bursts. | <kbd style="background:#F5A623;color:#000;">&nbsp;MEDIUM&nbsp;</kbd> |
| `anomaly` | First-seen client MACs, or sharp RSSI delta jumps. Randomized-MAC alerts are **muted by default** — modern phones rotate MACs constantly and the signal is mostly noise. | <kbd style="background:#35E0C4;color:#000;">&nbsp;LOW&nbsp;</kbd> |

**All rules are fully tunable.** Windows, thresholds, and severities can be edited via the UI in **Settings**. Details and tuning guidance are in **[docs/detection-rules.md](docs/detection-rules.md)**.

---

## ✦ Authorized Use

SPECTRE operates a WiFi interface in promiscuous mode and captures 802.11 frame metadata from
every network in radio range, including networks you do not own. In many jurisdictions that is
lawful only on infrastructure you own or have written permission to test.

Run it on your own network, on hardware you own, or under an explicit engagement scope. You are
responsible for your own compliance. The project ships no capability for decrypting traffic or
recovering credentials, and forwards threat summaries rather than raw frames by design.

## ✦ Quick Start

```bash
git clone https://github.com/gurvinny/spectre.git && cd spectre
bash init.sh                 # Generates .env + SPECTRE_SECRET, prompts for host IP
docker compose up -d --build
# Open http://<host>:4100  → Finish the setup wizard
```

<div align="center">
<img src="docs/screenshots/01-setup-wizard.png" alt="SPECTRE first-run setup wizard" width="85%"/>
<br/><sub>First run: set the console password and point it at your SIEM.</sub>
</div>

### 🧪 No boards attached?
Run the integrated simulator instead. Set `SPECTRE_SOURCE=sim` in your `.env`, comment out the `devices:` block in `docker-compose.yml`, then run `docker compose up -d --build`. The console fills with synthetic traffic on both bands and rotating attack scenarios. Details in [Running without hardware](#running-without-hardware).

### 📡 Boards attached?
Flash them first: [docs/flashing.md](docs/flashing.md). Then set `SERIAL_BAUD=921600` in `.env` before `docker compose up`.

---

## ✦ Configuration

Everything has a sensible default in `.env` (see `.env.example`) and can be changed at runtime from **Settings** (persisted in SQLite).

> ⚠️ **The `.env` values seed the database on first run only.** `Config._seed()` skips any key already present in the `config` table, so editing `.env` after the first boot has **no effect** on an existing install — the SQLite value wins. Change it in **Settings** (or `PUT /api/settings`), and check the live value with `GET /api/settings` rather than reading the file.

| Key | Default Value | Description |
|---|---|---|
| `SERIAL_PORTS` | `/dev/ttyUSB0,/dev/ttyUSB1` | Target boards (band is auto-detected). Native USB boards: `/dev/espc5/<MAC>` nodes with `docker-compose.usb.yml` ([hardware.md](docs/hardware.md#native-usb-firmware-210)). A port that goes away is reopened when it is back. |
| `SERIAL_BAUD` | `115200` | Must match the firmware: `921600` for the v2 firmware (`460800` up to 2.0.4), `115200` for the original. Any other value stops the sensor at startup. Read on every start, not seeded. |
| `SPECTRE_SOURCE` | `serial` | Run mode: `serial` · `sim` · `replay`. |
| `WAZUH_HOST` / `WAZUH_PORT` | `192.0.2.20` / `514` | Target SIEM syslog destination. |
| `RAW_RETENTION_HOURS` | `48` | Window for rolling raw-frame retention. |
| `DISK_GUARD_PERCENT` | `85` | Early-prune threshold to prevent full disk. |
| `SPECTRE_BOARD_CONTROL` | `false` | Allow board commands (retune, reset, reboot) from the **Boards** page. Read on every start, not seeded. Every command is audited in `board_events`. |
| `NEXT_PUBLIC_EXPERIMENTAL` | `false` | Build-time: `true` adds the experimental 3D battlespace to the console. |
| `SPECTRE_WEB_ORIGINS` | `http://HOST_IP:WEB_PORT` | Browser origin(s) allowed to call the API with the session cookie, comma separated. Read on every start, not seeded. Set it when the console is served from another address, for example behind the reverse-proxy overlay. |

---

## ✦ Wazuh Integration

Threats and summaries are natively sent as **RFC 5424** (`app-name=spectre`). Syslog severity is automatically mapped from the threat severity level:
- `critical` → `crit`
- `high` → `err`
- `medium` → `warning`
- `low` → `notice`
- `summary` → `info`

A sample decoder and ruleset to drop these perfectly into Wazuh live in **[docs/wazuh-integration.md](docs/wazuh-integration.md)**.

---

## ✦ Testing

Three suites, none of which needs hardware. Each enforces a floor on its test and assertion counts, so a
suite cannot quietly shrink, and each has a mutation runner that plants known bugs and fails if a test
does not catch them.

```bash
cd sensor && pip install -r requirements-dev.txt && python scripts/run_tests.py   # three shuffled orders
cd web    && npm run test && npm run lint && npm run build                         # lint = tsc --noEmit
make -C firmware/test samples                  # firmware core under ASan + UBSan, line contract vs the parser

python sensor/scripts/mutate.py                # mutation runs
cd web && npm run test:mutate
python3 firmware/scripts/mutate.py
```

CI runs the suites, the firmware image build, the mutation runners, CodeQL, Trivy on the built images and
a Playwright pass over the console on every pull request.

### Running without hardware

Set `SPECTRE_SOURCE=sim` **in your `.env`** and bring the stack up:

```bash
docker compose up -d --build
```

> A shell prefix (`SPECTRE_SOURCE=sim docker compose up`) will **not** work — values from
> `env_file` are what reach the container, so the `.env` setting wins. Edit the file.
>
> `docker-compose.yml` also hard-declares both serial devices, and Docker errors on a missing
> device. With no boards attached, comment out the `devices:` block.

The simulator drives **both bands** and injects a rotating attack scenario every 45 seconds
(`deauth_flood` → `reconnect` → `evil_twin` → `beacon_flood` → `probe_flood`), so every detection
rule fires on its own (`reconnect` is a benign auth + four-way handshake). It emits the v2 firmware's
lines, so telemetry, `ap_info` and the board commands can be exercised without hardware. It uses
SSIDs `ExampleNet` / `Neighbor-24` / `GuestWiFi` / `IoT-5G` and MAC addresses from the RFC 7042
documentation range `00:00:5E:00:53:xx`.

> Note: `evil_twin` only fires once the impersonated SSID is on the **Known Networks** allowlist —
> add `ExampleNet` in Settings, otherwise the rule has no baseline to compare against.

You can also drive the generator standalone:

```bash
python -m spectre.sim.generate --band 2.4GHz --scenario deauth_flood --duration 20
```

---

## ✦ API

All routes are under `/api` and require an authenticated session cookie, except `/health`,
`/api/status`, `/api/setup` and `/api/login`.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/health` | Liveness + version (unauthenticated) |
| `GET` | `/api/status` | Whether first-run setup is complete |
| `POST` | `/api/setup` · `/api/login` · `/api/logout` · `/api/password` | Session lifecycle |
| `GET` | `/api/overview` | Sensor liveness, counters, headline stats |
| `GET` | `/api/frames` | Rolling raw-frame window |
| `GET` | `/api/devices` · `/api/access-points` | Inventory (`?scope=active\|archived\|all`) |
| `GET` | `/api/threats` · `/api/threats/{id}` · `/api/summaries` · `/api/channels` | Detections (one by id), periodic rollups, channel use |
| `GET` | `/api/search?q=` | Global FTS5 search across devices, APs and threats |
| `GET` `PUT` | `/api/settings` | Live configuration |
| `GET` `POST` `DELETE` | `/api/known-networks` | Evil-twin allowlist |
| `GET` `POST` `DELETE` | `/api/muted-devices` | Per-MAC anomaly muting |
| `GET` | `/api/boards` | Per-board firmware, radio plan, loss, link load (UART or USB), lines that did not parse and last command |
| `POST` | `/api/boards/{id}/cmd` | Send a firmware command; `403` unless `SPECTRE_BOARD_CONTROL=true`, answered with the board's `cmd_ack` when it arrives within 3 s |
| `WS` | `/ws` | Live frame / threat / summary push |

---

## ✦ Deployment

Develop and test your configuration locally, then move the exact same compose configuration to your Proxmox LXC; **only `.env` needs to change.**

Unprivileged LXCs require the USB adapters to be passed through via `lxc.cgroup2.devices.allow` + `lxc.mount.entry`. The exact steps, alongside the host-reader fallback strategy, are documented in **[docs/deployment.md](docs/deployment.md)**; port naming and the empty-file trap are in **[docs/hardware.md](docs/hardware.md#getting-the-ports-to-the-sensor)**.

---

## ✦ Troubleshooting

**No frames, and the console banner shows the sensor offline.** A board only counts as "detected"
once a reader has opened its port *and* a frame has arrived in the last 15 seconds — there is no
persisted device registry, so sensors disappear from the list after a restart until traffic
resumes. Check `docker compose logs sensor` for a failed open.

**Permission denied on `/dev/ttyUSB*`.** The container joins `dialout` via `group_add`; on the host
the invoking user needs to be in that group too, or the device node needs mode `0660` with a
`dialout` group.

**The board resets every time SPECTRE connects.** That is DTR/RTS asserting on open, which strap-
boots the ESP32. `reader.py` opens the port with both lines held low using a `termios` `TIOCMBIC`
ioctl — if you replace the reader, keep that behaviour.

**Unprivileged LXC: the device passes through as an empty file.** If `lxc.mount.entry` uses
`create=file` and the real device is absent when the container starts, you get a **regular
zero-byte file** at `/dev/ttyUSB1` instead of a character device. It is silent — Docker accepts the
path, the reader just fails to open it. Verify with `stat -c '%F' /dev/ttyUSB1`, which must print
`character special file`, not `regular empty file`.

**Wrong band on a sensor.** Band is latched from the `{"event":"boot","band":…}` line. On a
reconnect without a board reset that line is never seen, so the parser falls back to the channel
number (`ch >= 32` → 5GHz). Reset the board with the sensor running to re-emit its boot event. On the
v2 firmware a board's band is a setting: change it with `{"cmd":"set","band":"5GHz"}`.

**The sensor exits right after starting.** `SERIAL_BAUD` is not a supported rate. Use `921600` for
the v2 firmware (`460800` up to 2.0.4) or `115200` for the original.

**Flashing problems.** See the troubleshooting table in [docs/flashing.md](docs/flashing.md#troubleshooting).

---

## ✦ Author

Built by **[gurvinny](https://github.com/gurvinny)**.

Licensed under the **GNU AGPL-3.0-or-later** — see [LICENSE](LICENSE). Copyright © 2026 gurvinny.
If you host a modified version, the AGPL requires you to publish your changes under the same open license.

SPECTRE is written and maintained by one author, so pull requests are not merged. Bug reports,
detection ideas and questions are very welcome in [Issues](../../issues); see
[CONTRIBUTING.md](CONTRIBUTING.md) for how to make them count.

<br/>

<div align="center">
  <sub>SPECTRE · Signal Processing &amp; Electromagnetic Threat Reconnaissance Engine</sub>
  <br/><br/>
  <sub>Part of a security portfolio — see
  <a href="https://github.com/gurvinny/security-analyst-portfolio">security-analyst-portfolio</a>
  for the investigations, detection logic and incident-response playbooks alongside this project.</sub>
</div>
