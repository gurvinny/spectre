/**
 * Threat radar. Positions are measurements: the angle is the contact's channel
 * inside its band's half (2.4 GHz left, 5 GHz right, lowest channel at the top)
 * and the distance from the centre is RSSI on a linear dBm scale. At most
 * MAX_CONTACTS are drawn, flagged first, then the strongest; the rest are
 * counted. Redrawn when the data changes, with no animation.
 */
"use client";

import { useMemo } from "react";
import { useElementSize } from "@/hooks/useElementSize";
import {
  MAX_CONTACTS, RSSI_EDGE, RSSI_RINGS, lastChannelBySource, placeLabels, radarContacts, rssiRadius,
  type Box,
} from "@/lib/radar";
import type { AccessPoint, Device, Frame } from "@/lib/types";

const FONT = 11;
const CHAR_W = 6.7; // data mono (0.6em advance) at 11px
const BAND_LABEL_H = 18;
const LEGEND_H = 34; // two lines
const EDGE_PAD = 8;
const SIDE_KEY_W = 128;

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
  const { contacts, hidden } = useMemo(
    () => radarContacts(aps, devices, threatIds, deviceChannels, cap),
    [aps, devices, threatIds, deviceChannels, cap],
  );

  const w = box.width;
  const h = height ?? box.height;
  // Wide, short panels (the Command Center row) put the key beside the disc;
  // otherwise it sits above (bands) and below (legend).
  const side = w - h >= SIDE_KEY_W;
  const discH = side ? h : h - BAND_LABEL_H - LEGEND_H;
  const size = Math.max(0, side ? Math.min(h, w - SIDE_KEY_W) : Math.min(w, discH));
  const R = Math.max(0, size / 2 - EDGE_PAD);
  const cx = side ? size / 2 : w / 2;
  const cy = side ? h / 2 : BAND_LABEL_H + discH / 2;
  const discBox = side ? { x: 0, y: 0, w: size, h } : { x: 0, y: BAND_LABEL_H, w, h: discH };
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
    if (prev && r - prev.r < FONT + 3) continue;
    ringLabels.push({ db, r, text, box: { x: cx + 3, y: cy + r - FONT - 1, w: text.length * CHAR_W, h: FONT + 2 } });
  }

  const points = contacts.map((c) => ({ c, ...pos(c.angle, c.radius) }));
  const dotBoxes: Box[] = points.map((p) => {
    const r = p.c.flagged ? 6.5 : 3;
    return { x: p.x - r, y: p.y - r, w: 2 * r, h: 2 * r };
  });
  const bandBoxes: Box[] = [
    { x: side ? 0 : cx - 8 - 7 * CHAR_W, y: 0, w: 7 * CHAR_W, h: 16 },
    { x: side ? size - 5 * CHAR_W : cx + 8, y: 0, w: 5 * CHAR_W, h: 16 },
  ];
  const candidates: Box[] = points.map((p) => {
    const tw = Math.min(p.c.label.length, 16) * CHAR_W;
    const left = p.x < cx;
    return { x: left ? p.x - 11 - tw : p.x + 7, y: p.y - FONT / 2 - 3, w: tw + 4, h: FONT + 6 };
  });
  const labelled = new Set(
    R > 40
      ? placeLabels(
          candidates,
          // every dot (a label sits beside its own dot, clear of it), the ring and band labels
          [...dotBoxes, ...ringLabels.map((l) => l.box), ...bandBoxes],
          discBox,
        )
      : [],
  );

  const flaggedCount = contacts.filter((c) => c.flagged).length;
  const summary = `Threat radar: ${contacts.length} contacts shown${hidden ? `, ${hidden} more not shown` : ""}, ${flaggedCount} flagged`;

  return (
    <div ref={ref} className="w-full h-full min-h-0" style={height ? { height } : undefined}>
      {w > 0 && h > 0 && (
        <svg width={w} height={h} role="img" aria-label={summary} className="block" style={{ fontFamily: "var(--spectre-font-data)" }}>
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

          {/* contacts: unflagged under flagged */}
          {[...points].reverse().map(({ c, x, y }) => (
            <g key={c.id}>
              <title>{`${c.label} · ${c.band} GHz${c.ch != null ? ` CH ${c.ch}` : ""} · ${c.rssi ?? "?"} dBm${c.flagged ? " · flagged" : ""}`}</title>
              {c.flagged ? (
                <>
                  <circle cx={x} cy={y} r={5.5} fill="none" stroke={COLOR.flagged} strokeWidth={1} />
                  <circle cx={x} cy={y} r={3} fill={COLOR.flagged} />
                </>
              ) : (
                <circle cx={x} cy={y} r={2} fill={COLOR[c.band]} />
              )}
            </g>
          ))}
          {/* ring labels over the dots, haloed so a dot under one never hides it */}
          {ringLabels.map((l) => (
            <text
              key={`t${l.db}`} x={l.box.x} y={l.box.y + FONT - 1} fontSize={FONT - 1}
              fill="var(--spectre-text-muted)" stroke="var(--spectre-surface)" strokeWidth={3}
              paintOrder="stroke" strokeLinejoin="round"
            >
              {l.text}
            </text>
          ))}
          {points.map(({ c }, i) =>
            labelled.has(i) ? (
              <text
                key={`l${c.id}`} x={candidates[i].x + 2} y={candidates[i].y + FONT + 2}
                fontSize={FONT}
                fill={c.flagged ? COLOR.flagged : "var(--spectre-text)"}
              >
                {c.label.length > 16 ? `${c.label.slice(0, 15)}…` : c.label}
              </text>
            ) : null,
          )}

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
            <g transform={`translate(${cx}, ${h - 21})`} fontSize={FONT} textAnchor="middle" fill="var(--spectre-text-muted)">
              <text>
                <tspan fill={COLOR["2.4"]}>●</tspan> 2.4 GHz{"  "}
                <tspan fill={COLOR["5"]}>●</tspan> 5 GHz{"  "}
                <tspan fill={COLOR.flagged}>●</tspan> flagged
              </text>
              <text y={15}>{`edge -90 dBm${hidden > 0 ? ` · +${hidden} not shown` : ""}`}</text>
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
