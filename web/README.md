# SPECTRE · web

[![Next.js](https://img.shields.io/badge/Next.js-16-C9D6DF.svg?style=flat-square&logo=nextdotjs&logoColor=white&labelColor=0a0e12)](.)
[![Tailwind](https://img.shields.io/badge/Tailwind-v4-9B8CFF.svg?style=flat-square&logo=tailwindcss&logoColor=white&labelColor=0a0e12)](.)
[![ECharts](https://img.shields.io/badge/ECharts-6.x-35E0C4.svg?style=flat-square&labelColor=0a0e12)](.)
[![three](https://img.shields.io/badge/three%20%2F%20r3f-WebGL-9B8CFF.svg?style=flat-square&labelColor=0a0e12)](.)

The SOC console — a spectrum-analyzer–styled dashboard over the sensor API.

## Design language

Two themes, **Light** and **Dark**. Dark keeps a pure black canvas, so idle pixels stay off on OLED
screens, and lifts panels and borders far enough above it to read on LCD too. Teal marks primary actions
and 2.4 GHz, violet 5 GHz; severity uses rose and amber, always written out beside the colour.
`Space Grotesk` sets titles, `Inter Tight` the interface and `IBM Plex Mono` every identifier,
timestamp and RF value. The palette lives in `src/app/tokens.css`; `globals.css` maps it onto
Tailwind's colour scale and keeps the older names as aliases for charts and the 3D view. Skins saved
by beta builds (Phosphor, Amber, Ice, Nightvision) load as Dark.

The logo is the **PEAK mark**: a spectrum trace with one channel peak and the threat as the red point on
top. The console draws the original lockup artwork from `public/brand/` (copied from `docs/assets/`), one
file per theme. The favicon set (`app/favicon.ico` with 16/32/48 px frames, `app/icon.svg`,
`app/apple-icon.png`, and `public/icon-192.png` / `icon-512.png` for `app/manifest.ts`) is unchanged.

Wide screens get a header with the full navigation. Narrower screens get a compact header, a bottom
tab bar (Overview, Spectrum, Threats, Menu) and a menu drawer for the rest.

## Pages

| Route | What it is |
|---|---|
| `/` | **Command Center** — headline counters, live feed, threat timeline |
| `/spectrum` | Channel-utilization analyzer + waterfall heatmap |
| `/live` | Raw live frame feed |
| `/inventory` | Devices and access points, with trust/mute and `active` / `archived` / `all` scopes |
| `/boards` | Per-board firmware, radio plan, loss, link load (UART load, or USB throughput and refused lines) and queue peak; retune / reset / reboot when the sensor runs with `SPECTRE_BOARD_CONTROL=true` |
| `/threats` | Detection log with a severity spine |
| `/battlespace` | 3D WebGL view of the RF environment. **Experimental**: only built when `NEXT_PUBLIC_EXPERIMENTAL=true` |
| `/settings` | Live config, Known Networks, appearance |

All behind a single-password gate with a first-run setup wizard.

One shared WebSocket (`LiveProvider`) feeds the whole app; REST polling backs the inventory tables.
`⌘K` opens a global search backed by SQLite FTS5.

## Charts and 3D

Charts go through a thin `components/viz/Chart.tsx` wrapper over ECharts core; `lib/echartsTheme.ts`
resolves CSS-variable tokens to hex so charts re-tint when the theme changes.

The `/battlespace` route is a `dynamic(..., { ssr: false })` import, so the `three` /
react-three-fiber dependencies stay isolated to that one route and never enter the shared bundle.
Its position layout is deterministic (azimuth clusters by SSID, radius and height from signal
strength) — **not** triangulation. It carries an adaptive quality engine with three user-facing
modes; on low-end or software WebGL it degrades to a fully static render rather than dropping
frames.

## Develop

```bash
npm install
NEXT_PUBLIC_API_BASE=http://localhost:8100 npm run dev   # http://localhost:4100
```

`NEXT_PUBLIC_API_BASE` points the browser at the sensor API; it is baked into the client bundle at
build time (Docker passes it as a build arg from `.env`).

## Build

```bash
npm run build     # Next standalone output, served by the Docker runner on :3000 (→ :4100)
```

## Test

```bash
npm run test          # esbuild-bundles each *.test.ts, runs under `node --test`, enforces a test floor
npm run lint          # tsc --noEmit
npm run test:mutate   # plants known bugs and fails if a test does not catch them
```

_Author: gurvinny · Project: SPECTRE_
