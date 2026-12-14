/**
 * Spectrogram waterfall: channel across, time down, one row per second folded
 * from the live frame stream, newest on top. 2.4 GHz channels 1-13 are always
 * drawn and 5 GHz channels join as they are heard, so the grid is complete from
 * the first paint. Cell brightness is frames per second on a log scale against
 * the busiest cell shown; colour is the band. Drawn on a canvas at device
 * resolution, with a hover readout per cell.
 */
"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useElementSize } from "@/hooks/useElementSize";
import { countByChannel, fmtClock } from "@/lib/format";
import { SLICE_SEC, intensity, rowsFor, timeTicks, waterfallColumns, MAX_ROWS, type Column } from "@/lib/waterfall";
import type { Frame } from "@/lib/types";

const GUTTER = 44; // time labels
const HEAD = 20; // band labels
const FOOT = 20; // channel labels
const BAND_GAP = 8;
const LEGEND_H = 22;

interface Slice {
  t: number;
  counts: Record<number, number>;
}

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

export function Waterfall({ frames, height = 340 }: { frames: Frame[]; height?: number }) {
  const framesRef = useRef(frames);
  useEffect(() => { framesRef.current = frames; }, [frames]);
  const [slices, setSlices] = useState<Slice[]>([]);
  const [seen, setSeen] = useState<number[]>([]);
  // Watermark of the newest frame already binned. Frames carry the sensor's
  // timestamps, so the waterfall is immune to clock skew with this browser.
  const lastTs = useRef(0);

  useEffect(() => {
    const tick = () => {
      const fr = framesRef.current;
      let newest = lastTs.current;
      for (const f of fr) if (f.ts > newest) newest = f.ts;
      // First tick: the last ~2 s of buffer; then only frames newer than the watermark.
      const since = lastTs.current > 0 ? lastTs.current + 1e-6 : newest - 2;
      const counts = countByChannel(fr, since);
      lastTs.current = newest;
      const chs = Object.keys(counts).map(Number);
      if (chs.length) {
        setSeen((prev) => {
          const add = chs.filter((c) => !prev.includes(c));
          return add.length ? [...prev, ...add] : prev;
        });
      }
      setSlices((prev) => [{ t: Date.now() / 1000, counts }, ...prev].slice(0, MAX_ROWS));
    };
    tick();
    const id = setInterval(tick, SLICE_SEC * 1000);
    return () => clearInterval(id);
  }, []);

  const cols = waterfallColumns(seen);
  const [box, size] = useElementSize<HTMLDivElement>();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; text: string } | null>(null);
  const [peak, setPeak] = useState(0);

  const w = size.width;
  const h = Math.max(0, (size.height || height - LEGEND_H));
  const plotW = Math.max(0, w - GUTTER - 4);
  const plotH = Math.max(0, h - HEAD - FOOT);
  const rows = rowsFor(plotH);
  const n24 = cols.filter((c) => c.band === "2.4").length;
  const has5 = cols.length > n24;
  const colW = cols.length ? (plotW - (has5 ? BAND_GAP : 0)) / cols.length : 0;
  const rowH = rows ? plotH / rows : 0;
  const colX = (i: number) => GUTTER + i * colW + (has5 && i >= n24 ? BAND_GAP : 0);

  useLayoutEffect(() => {
    const c = canvas.current;
    if (!c || w <= 0 || h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const mono = cssVar("--spectre-font-data", "monospace");
    const muted = cssVar("--spectre-text-muted", "#888");
    const field = cssVar("--spectre-field", "#111");
    const color = { "2.4": cssVar("--spectre-band-24", "#64debe"), "5": cssVar("--spectre-band-5", "#baa9ff") };

    const shown = slices.slice(0, rows);
    let max = 0;
    for (const s of shown) for (const v of Object.values(s.counts)) if (v > max) max = v;
    setPeak((p) => (p === max ? p : max));

    // empty grid, so the card reads as a full instrument from the first paint
    ctx.fillStyle = field;
    cols.forEach((_, i) => ctx.fillRect(colX(i) + 0.5, HEAD, Math.max(1, colW - 1), plotH));

    // lit cells
    shown.forEach((s, r) => {
      cols.forEach((col, i) => {
        const v = s.counts[col.ch] ?? 0;
        const a = intensity(v, max);
        if (!a) return;
        ctx.globalAlpha = a;
        ctx.fillStyle = color[col.band];
        ctx.fillRect(colX(i) + 0.5, HEAD + r * rowH, Math.max(1, colW - 1), Math.ceil(rowH));
      });
    });
    ctx.globalAlpha = 1;

    // band labels
    ctx.font = `11px ${mono}`;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.fillStyle = color["2.4"];
    ctx.fillText("2.4 GHz", colX(0) + (n24 * colW) / 2, HEAD / 2);
    if (has5) {
      ctx.fillStyle = color["5"];
      ctx.fillText("5 GHz", colX(n24) + ((cols.length - n24) * colW) / 2, HEAD / 2);
    }

    // channel labels: every column when there is room, else a regular subset
    ctx.fillStyle = muted;
    const every = Math.max(1, Math.ceil(22 / Math.max(colW, 1)));
    cols.forEach((col, i) => {
      const k5 = i - n24;
      const keep = col.band === "2.4" ? (col.ch - 1) % every === 0 : k5 % every === 0 || i === cols.length - 1;
      if (keep) ctx.fillText(String(col.ch), colX(i) + colW / 2, HEAD + plotH + FOOT / 2 + 1);
    });

    // time labels
    ctx.textAlign = "right";
    for (const t of timeTicks(rows)) {
      const y = HEAD + t.row * rowH + rowH / 2;
      if (y > HEAD + plotH - 4) continue;
      ctx.fillText(t.label, GUTTER - 8, Math.max(HEAD + 6, y));
    }

    if (max === 0) {
      ctx.textAlign = "center";
      ctx.font = `12px ${mono}`;
      ctx.fillText("waiting for frames", GUTTER + plotW / 2, HEAD + plotH / 2);
    }
  });

  function onMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const row = Math.floor((y - HEAD) / rowH);
    let i = -1;
    cols.forEach((_, k) => { if (x >= colX(k) && x < colX(k) + colW) i = k; });
    const s = slices[row];
    if (i < 0 || row < 0 || row >= rows || !s) return setHover(null);
    const col: Column = cols[i];
    const v = s.counts[col.ch] ?? 0;
    setHover({ x, y, text: `CH ${col.ch} · ${col.band} GHz · ${fmtClock(s.t)} · ${v} frame${v === 1 ? "" : "s"}` });
  }

  const summary = `Spectrogram: ${cols.length} channels over the last ${rows} seconds; busiest cell ${peak} frames per second`;

  return (
    <div className="flex flex-col w-full" style={{ height }}>
      <div ref={box} className="relative flex-1 min-h-0">
        <canvas
          ref={canvas}
          role="img"
          aria-label={summary}
          style={{ width: w, height: h }}
          className="block"
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
        />
        {hover && (
          <div
            className="pointer-events-none absolute z-10 px-2 py-1 rounded-md border border-line bg-surface font-mono text-xs text-text whitespace-nowrap shadow-sm"
            style={{ left: Math.min(hover.x + 12, Math.max(0, w - 240)), top: Math.max(0, hover.y - 30) }}
          >
            {hover.text}
          </div>
        )}
      </div>
      <div className="flex items-center justify-end gap-2 font-mono text-xs text-muted" style={{ height: LEGEND_H }}>
        <span>idle</span>
        <span
          aria-hidden="true"
          className="h-2 w-24 rounded-full"
          style={{ background: "linear-gradient(90deg, var(--spectre-field), var(--spectre-band-24))" }}
        />
        <span className="tabular-nums">{peak} frames/s</span>
      </div>
    </div>
  );
}
