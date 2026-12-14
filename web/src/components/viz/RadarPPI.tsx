/**
 * Threat radar. Positions are measurements: the angle is the contact's channel
 * inside its band's half (2.4 GHz left, 5 GHz right, lowest channel at the top)
 * and the distance from the centre is RSSI on a linear dBm scale. At most
 * MAX_CONTACTS are drawn, flagged first, then the strongest; the rest are
 * counted. There is no sweep: contacts glide to each new reading (RSSI eased so
 * noise does not jitter them), fade in when first heard and out when dropped,
 * and a flagged contact carries a slow pulse ring. Reduced motion draws still.
 */
"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { usePresence } from "@/hooks/usePresence";
import { cn } from "@/lib/utils";
import { useElementSize } from "@/hooks/useElementSize";
import {
  INNER_RADIUS, LEGEND_LINE, MAX_CONTACTS, RSSI_EDGE, SIDE_KEY_W, keyLine, labelOrder, radarKeyLayout, easeRadius, RSSI_RINGS, lastChannelBySource, placeLabels, radarContacts, rssiRadius,
  type Box,
} from "@/lib/radar";
import type { AccessPoint, Device, Frame } from "@/lib/types";

const FONT = 11;
const CHAR_W = 6.7; // data mono (0.6em advance) at 11px
const BAND_LABEL_H = 18;
const EDGE_PAD = 8;
const LABEL_INSET = 4;
/** How long a dropped contact takes to fade out, in ms (matches .radar-blip opacity). */
const EXIT_MS = 450;

const COLOR = {
  "2.4": "var(--spectre-band-24)",
  "5": "var(--spectre-band-5)",
  flagged: "var(--spectre-high)",
};

export function RadarPPI({
  aps = [],
  devices = [],
  frames = [],
  threatIds,
  height,
  cap = MAX_CONTACTS,
}: {
  aps?: AccessPoint[];
  devices?: Device[];
  /** Newest-first frames: where flagged devices were last heard. */
  frames?: Frame[];
  threatIds?: Set<string>;
  /** Fixed height in px; omit to fill the parent. */
  height?: number;
  cap?: number;
}) {
  const [ref, box] = useElementSize<HTMLDivElement>();
  const deviceChannels = useMemo(() => lastChannelBySource(frames), [frames]);
  // Who was drawn last update keeps a head start, so RSSI noise does not swap the set.
  const shown = useRef<Set<string>>(new Set());
  const { contacts, hidden } = useMemo(() => {
    const out = radarContacts(aps, devices, threatIds, deviceChannels, cap, shown.current);
    shown.current = new Set(out.contacts.map((c) => c.id));
    return out;
  }, [aps, devices, threatIds, deviceChannels, cap]);
  // Each update moves a contact part way to its new reading; the CSS transition
  // carries it the rest of the way smoothly.
  const drawn = useRef<Map<string, number>>(new Map());
  const eased = useMemo(() => {
    const next = new Map<string, number>();
    const out = contacts.map((c) => {
      const r = easeRadius(drawn.current.get(c.id), c.radius);
      next.set(c.id, r);
      return r === c.radius ? c : { ...c, radius: r };
    });
    drawn.current = next;
    return out;
  }, [contacts]);
  const [motion, setMotion] = useState(true);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setMotion(!m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  const present = usePresence(eased, EXIT_MS, motion);
  const gid = `radar-depth-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const w = box.width;
  const h = height ?? box.height;
  const { side, legendH } = radarKeyLayout(w, h, hidden);
  const oneLine = legendH === LEGEND_LINE + 4;
  const discH = side ? h : h - BAND_LABEL_H - legendH;
  const size = Math.max(0, side ? Math.min(h, w - SIDE_KEY_W) : Math.min(w, discH));
  const R = Math.max(0, size / 2 - EDGE_PAD);
  const cx = side ? size / 2 : w / 2;
  const cy = side ? h / 2 : BAND_LABEL_H + discH / 2;
  // Labels stay a few px inside the svg: their width is an estimate of the font.
  const discBox = side
    ? { x: LABEL_INSET, y: 0, w: size - 2 * LABEL_INSET, h }
    : { x: LABEL_INSET, y: BAND_LABEL_H, w: w - 2 * LABEL_INSET, h: discH };
  const pos = (angle: number, radius: number) => ({
    x: cx + Math.cos(angle) * R * radius,
    y: cy + Math.sin(angle) * R * radius,
  });

  // Ring labels sit on the lower half of the divider, so the band halves stay clear.
  // The -90 edge is labelled in the key, so its ring stays unlabelled; a label
  // is dropped when it would crowd the one inside it.
  const rings = [...RSSI_RINGS, RSSI_EDGE].map((db) => ({ db, r: rssiRadius(db) * R }));
  const ringLabels: { db: number; r: number; text: string; box: Box }[] = [];
  for (const { db, r } of rings) {
    if (db === RSSI_EDGE) continue;
    const text = db === RSSI_RINGS[RSSI_RINGS.length - 1] ? `${db} dBm` : String(db);
    const prev = ringLabels[ringLabels.length - 1];
    if (prev && r - prev.r < FONT + 2) continue; // boxes are FONT + 2 tall: never overlap
    ringLabels.push({ db, r, text, box: { x: cx + 3, y: cy + r - FONT - 1, w: text.length * CHAR_W, h: FONT + 2 } });
  }

  const points = present.map((c) => ({ c, ...pos(c.angle, c.radius) }));
  const stable = [...points].sort((a, b) =>
    Number(a.c.flagged) - Number(b.c.flagged) || (a.c.id < b.c.id ? -1 : a.c.id > b.c.id ? 1 : 0));
  const active = points.filter((p) => !p.c.leaving);
  const dotBoxes: Box[] = active.map((p) => {
    const r = p.c.flagged ? 7 : 3.75;
    return { x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r };
  });
  const bandBoxes: Box[] = [
    { x: side ? 0 : cx - 8 - 7 * CHAR_W, y: 0, w: 7 * CHAR_W, h: 16 },
    { x: side ? size - 5 * CHAR_W : cx + 8, y: 0, w: 5 * CHAR_W, h: 16 },
  ];
  const candidates: Box[] = active.map((p) => {
    const tw = Math.min(p.c.label.length, 16) * CHAR_W;
    const left = p.x < cx;
    return { x: left ? p.x - 11 - tw : p.x + 7, y: p.y - FONT / 2 - 3, w: tw + 4, h: FONT + 6 };
  });
  // Last update's labels keep theirs unless a flagged contact needs the room.
  const lastLabels = useRef<Set<string>>(new Set());
  const order = labelOrder(active.map((p) => ({ id: p.c.id, flagged: p.c.flagged })), lastLabels.current);
  const ordered = order.map((i) => candidates[i]);
  const heldAt = new Set(order.flatMap((i, k) => (lastLabels.current.has(active[i].c.id) ? [k] : [])));
  const labelled = new Set(
    R > 40
      ? placeLabels(
          ordered,
          // ring and band labels always block; dots block only labels not held
          [...ringLabels.map((l) => l.box), ...bandBoxes],
          discBox,
          undefined,
          dotBoxes,
          heldAt,
        ).map((k) => order[k])
      : [],
  );

  const labelAt = new Map<string, Box>();
  active.forEach((p, i) => { if (labelled.has(i)) labelAt.set(p.c.id, candidates[i]); });
  lastLabels.current = new Set(labelAt.keys());

  const flaggedCount = contacts.filter((c) => c.flagged).length;
  const summary = `Threat radar: ${contacts.length} contacts shown${hidden ? `, ${hidden} more not shown` : ""}, ${flaggedCount} flagged`;

  return (
    <div ref={ref} className="w-full h-full min-h-0" style={height ? { height } : undefined}>
      {w > 0 && h > 0 && (
        <svg
          width={w} height={h} role="img" aria-label={summary} className="block"
          shapeRendering="geometricPrecision" textRendering="geometricPrecision"
          style={{ fontFamily: "var(--spectre-font-data)" }}
        >
          <defs>
            <radialGradient id={gid}>
              <stop offset="0" style={{ stopColor: "var(--spectre-text)", stopOpacity: 0.06 }} />
              <stop offset="1" style={{ stopColor: "var(--spectre-text)", stopOpacity: 0 }} />
            </radialGradient>
          </defs>
          {/* disc: each band half faintly tinted, a soft depth toward the centre */}
          {R > 0 && (
            <>
              <path d={`M ${cx} ${cy - R} A ${R} ${R} 0 0 0 ${cx} ${cy + R} Z`} fill={COLOR["2.4"]} fillOpacity={0.05} />
              <path d={`M ${cx} ${cy - R} A ${R} ${R} 0 0 1 ${cx} ${cy + R} Z`} fill={COLOR["5"]} fillOpacity={0.05} />
              <circle cx={cx} cy={cy} r={R} fill={`url(#${gid})`} />
            </>
          )}
          {/* band labels */}
          <text x={side ? 0 : cx - 8} y={12} textAnchor={side ? "start" : "end"} fontSize={FONT} fill={COLOR["2.4"]}>
            2.4 GHz
          </text>
          <text x={side ? size : cx + 8} y={12} textAnchor={side ? "end" : "start"} fontSize={FONT} fill={COLOR["5"]}>
            5 GHz
          </text>

          {/* rings: dashed at -50/-65/-80, solid edge at -90 */}
          {rings.map((l) => (
            <circle
              key={l.db} cx={cx} cy={cy} r={l.r} fill="none" stroke="var(--spectre-border)"
              strokeWidth={1} strokeDasharray={l.db === RSSI_EDGE ? undefined : "2 4"}
            />
          ))}
          {/* inner ring: -30 dBm and stronger sit on it at their channel angle */}
          <circle cx={cx} cy={cy} r={INNER_RADIUS * R} fill="none" stroke="var(--spectre-border-strong)" strokeWidth={1} />
          {/* 30-degree ticks outside the edge */}
          {Array.from({ length: 12 }, (_, i) => {
            const a = (i * 30 * Math.PI) / 180;
            return (
              <line
                key={i}
                x1={cx + Math.cos(a) * R} y1={cy + Math.sin(a) * R}
                x2={cx + Math.cos(a) * (R + 5)} y2={cy + Math.sin(a) * (R + 5)}
                stroke="var(--spectre-border-strong)" strokeWidth={1}
              />
            );
          })}
          {/* band divider */}
          <line x1={cx} y1={cy - R - 5} x2={cx} y2={cy + R + 5} stroke="var(--spectre-border-strong)" strokeWidth={1} />

          {/* contacts: unflagged under flagged; each glides between readings. Drawn in
              a fixed order (by id): moving a node in the DOM restarts its fade-in. */}
          {stable.map(({ c, x, y }) => (
            <g
              key={c.id}
              data-id={c.id}
              className={cn("radar-blip", c.leaving && "is-leaving")}
              style={{ transform: `translate(${x}px, ${y}px)` }}
            >
              <title>{`${c.label} · ${c.band} GHz${c.ch != null ? ` CH ${c.ch}` : ""} · ${c.rssi ?? "?"} dBm${c.flagged ? " · flagged" : ""}`}</title>
              <g className="radar-blip-in">
                {c.flagged ? (
                  <>
                    <circle r={6} fill="none" stroke={COLOR.flagged} strokeWidth={1.25} className="radar-pulse" />
                    <circle r={6} fill="var(--spectre-surface)" fillOpacity={0.6} stroke={COLOR.flagged} strokeWidth={1.25} />
                    <circle r={3.25} fill={COLOR.flagged} />
                  </>
                ) : (
                  <circle r={2.75} fill={COLOR[c.band]} stroke="var(--spectre-surface)" strokeWidth={1} />
                )}
              </g>
            </g>
          ))}
          {/* ring labels over the dots, haloed so a dot under one never hides it */}
          {ringLabels.map((l) => (
            <text
              key={`t${l.db}`} x={l.box.x} y={l.box.y + FONT - 1} fontSize={FONT}
              fill="var(--spectre-text-muted)" stroke="var(--spectre-surface)" strokeWidth={3}
              paintOrder="stroke" strokeLinejoin="round"
            >
              {l.text}
            </text>
          ))}
          {/* labels ride with their contact */}
          {stable.map(({ c, x, y }) => {
            const box = labelAt.get(c.id);
            if (!box) return null;
            return (
              <g key={`l${c.id}`} data-label-for={c.id} className="radar-blip" style={{ transform: `translate(${x}px, ${y}px)` }}>
                <text
                  x={box.x - x + 2} y={box.y - y + FONT + 2} fontSize={FONT} className="radar-label"
                  fill={c.flagged ? COLOR.flagged : "var(--spectre-text)"}
                  stroke="var(--spectre-surface)" strokeWidth={3} paintOrder="stroke" strokeLinejoin="round"
                >
                  {c.label.length > 16 ? `${c.label.slice(0, 15)}…` : c.label}
                </text>
              </g>
            );
          })}

          {side ? (
            <g transform={`translate(${size + 16}, ${Math.max(14, h / 2 - 34)})`} fontSize={FONT}>
              {[
                [COLOR["2.4"], "2.4 GHz AP"],
                [COLOR["5"], "5 GHz AP"],
                [COLOR.flagged, "flagged"],
              ].map(([c, t], i) => (
                <g key={t} transform={`translate(0, ${i * 17})`}>
                  <circle cx={4} cy={-4} r={3.5} fill={c} />
                  <text x={14} fill="var(--spectre-text-muted)">{t}</text>
                </g>
              ))}
              <text y={3 * 17} fill="var(--spectre-text-muted)">edge -90 dBm</text>
              {hidden > 0 && <text y={4 * 17} fill="var(--spectre-text-muted)">{`+${hidden} not shown`}</text>}
            </g>
          ) : (
            <g
              transform={`translate(${cx}, ${h - legendH + LEGEND_LINE - 2})`}
              fontSize={FONT} textAnchor="middle" fill="var(--spectre-text-muted)"
            >
              <text>
                <tspan fill={COLOR["2.4"]}>●</tspan> 2.4 GHz{"  "}
                <tspan fill={COLOR["5"]}>●</tspan> 5 GHz{"  "}
                <tspan fill={COLOR.flagged}>●</tspan> flagged
                {oneLine && keyLine(hidden).slice(keyLine(0).indexOf(" · edge"))}
              </text>
              {!oneLine && <text y={LEGEND_LINE}>{`edge -90 dBm${hidden > 0 ? ` · +${hidden} not shown` : ""}`}</text>}
            </g>
          )}
          {!contacts.length && (
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="middle" fontSize={12}
              fill="var(--spectre-text-muted)">
              no contacts yet
            </text>
          )}
        </svg>
      )}
    </div>
  );
}
