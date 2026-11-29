/**
 * Peak signal by channel, in dBm. One bar per channel heard, from the -90 dBm
 * floor up to the strongest reading: a dark band-tinted body with a bright cap.
 * SVG in pixel units, so type stays crisp at any panel size.
 */
"use client";

import { useElementSize } from "@/hooks/useElementSize";
import { is24 } from "@/lib/format";

const TOP = -30;
const FLOOR = -90;
const TICKS = [-30, -50, -70, -90];
const PAD = { top: 8, right: 4, bottom: 20, left: 30 };

function chLabel(ch: number): string {
  return ch < 10 ? `0${ch}` : String(ch);
}

export function ChannelSpectrum({ peaks, className }: { peaks: Map<number, number>; className?: string }) {
  const [ref, { width, height }] = useElementSize<HTMLDivElement>();
  const list = [...peaks].sort((a, b) => a[0] - b[0]);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = Math.max(0, height - PAD.top - PAD.bottom);
  const y = (dbm: number) =>
    PAD.top + ((TOP - Math.max(FLOOR, Math.min(TOP, dbm))) / (TOP - FLOOR)) * plotH;
  const slot = list.length ? plotW / list.length : 0;
  const bw = Math.max(3, Math.min(30, slot * 0.62));
  // Label every channel when they fit, else every k-th (the strongest stays readable via aria).
  const every = slot > 0 ? Math.max(1, Math.ceil(26 / slot)) : 1;
  const summary = list.length
    ? `Peak signal by channel: ${list.map(([c, d]) => `channel ${c} ${d} dBm`).join(", ")}`
    : "No channel readings yet";

  return (
    <div ref={ref} className={className ?? "h-full min-h-40 w-full"}>
      {width > 0 && height > 0 && (
        <svg width={width} height={height} role="img" aria-label={summary} className="block" style={{ fontFamily: "var(--spectre-font-data)" }}>
          {TICKS.map((t) => (
            <g key={t}>
              <line
                x1={PAD.left} x2={width - PAD.right} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5}
                stroke="var(--spectre-border)" strokeWidth={1} strokeDasharray={t === FLOOR ? undefined : "2 4"}
              />
              <text
                x={PAD.left - 6} y={y(t)} textAnchor="end" dominantBaseline="middle"
                fill="var(--spectre-text-muted)" fontSize={11}
              >
                {t}
              </text>
            </g>
          ))}
          {!list.length && (
            <text
              x={PAD.left + plotW / 2} y={PAD.top + plotH / 2} textAnchor="middle" dominantBaseline="middle"
              fill="var(--spectre-text-muted)" fontSize={12}
            >
              no channel readings yet
            </text>
          )}
          {list.map(([ch, dbm], i) => {
            const color = is24(ch) ? "var(--spectre-band-24)" : "var(--spectre-band-5)";
            const x = PAD.left + i * slot + (slot - bw) / 2;
            const top = y(dbm);
            const base = y(FLOOR);
            const h = Math.max(1, base - top);
            return (
              <g key={ch}>
                <title>{`CH ${ch}: ${dbm} dBm`}</title>
                <rect
                  x={x} y={base - h} width={bw} height={h} rx={2}
                  style={{ fill: `color-mix(in oklab, ${color} 24%, var(--spectre-surface))` }}
                />
                <rect x={x} y={base - h} width={bw} height={Math.min(3, h)} rx={1} fill={color} />
                {i % every === 0 && (
                  <text
                    x={x + bw / 2} y={height - 4} textAnchor="middle"
                    fill="var(--spectre-text-muted)" fontSize={11}
                  >
                    {chLabel(ch)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
