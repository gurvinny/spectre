/**
 * One sniffer board: the received-frame rate chart on the left, a rail of
 * grouped figures on the right, and the board commands under them. Healthy
 * figures stay quiet; a section with a problem says so by its title.
 * Author: gurvinny
 */
"use client";

import { Fragment } from "react";
import { Check } from "lucide-react";
import { Panel } from "@/components/ui";
import { BoardControls } from "@/components/boards/BoardControls";
import { bandColor, compact, fmtUptime, timeAgo } from "@/lib/format";
import {
  bandInName, boardLink, chartEmptyText, chartSpanS, chartStats, firmwareHead, fmtFrac, fmtPct, fmtRate,
  historyRates, levelColor, liveness, loadLevel, lossLevel, malformedLevel, notCapturing, radioLine,
  resetNote, sectionLevels, smoothPath, type Level,
} from "@/lib/boards";
import type { Board } from "@/lib/types";

type Quiet = { level: "stale" | "silent"; ago: string };
type Row = { k: string; v: React.ReactNode };
type Section = { name: string; level: Level; rows: Row[] };

const MUTED = "var(--spectre-text-muted)";

export function BoardCard({ board, now, control, onChange }: {
  board: Board; now: number; control: boolean; onChange: () => void;
}) {
  const live = liveness(board.last_seen, now);
  const rates = historyRates(board.rx_history);
  const quiet: Quiet | undefined = live === "live" ? undefined
    : { level: live, ago: board.last_seen != null ? timeAgo(board.last_seen, now) : "never" };
  const accent = quiet ? MUTED : board.band ? bandColor(board.band) : "var(--spectre-primary)";
  const head = firmwareHead(board);

  return (
    <div data-testid="board-card" data-board={board.sensor_id}>
      <Panel bodyClassName="pt-4 md:pt-5">
        <header className="flex items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h2 className="panel-head flex items-center gap-2 min-w-0" title={board.band ?? undefined}>
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: accent }} />
              <span className="truncate">{board.sensor_id}</span>
              {board.band && !bandInName(board.sensor_id, board.band) && (
                <span className="text-sm font-normal text-muted">{board.band}</span>
              )}
            </h2>
            <p className="mt-1 pl-[18px] font-mono text-xs text-muted" title={head.title || undefined}
              data-testid="board-firmware">
              {/* The separator sits outside the unbreakable parts, so a phone wraps between them. */}
              {head.parts.map((part, i) => (
                <Fragment key={i}>{i > 0 && " · "}<span className="whitespace-nowrap">{part}</span></Fragment>
              ))}
            </p>
          </div>
          <StatusChip live={live} quiet={quiet} stuck={!quiet && notCapturing(rates)} />
        </header>

        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_16rem] gap-5 items-stretch">
            <div className="flex flex-col min-w-0 gap-3">
              <HeroChart board={board} rates={rates} quiet={quiet} spanS={chartSpanS(board.rx_history)}
                emptyText={chartEmptyText(board)} />
              <section className="pt-3 border-t border-line">
                <SectionTitle accent={accent}>Radio</SectionTitle>
                <p className="font-mono text-[13px] text-text">{radioLine(board.plan)}</p>
              </section>
            </div>
            <div className="flex flex-col divide-y divide-line border-l border-line pl-5 max-sm:border-l-0 max-sm:pl-0 max-sm:border-t max-sm:pt-3">
              {sections(board).map((s) => (
                <section key={s.name} className={`py-3 first:pt-0 last:pb-0 ${quiet ? "opacity-60" : ""}`}>
                  <SectionTitle accent={accent} name={s.name} level={quiet ? undefined : s.level}>{s.name}</SectionTitle>
                  <dl className="flex flex-col gap-1">
                    {s.rows.map((r) => (
                      <div key={r.k} className="flex items-baseline justify-between gap-3 text-[13px] min-w-0">
                        <dt className="text-muted shrink-0">{r.k}</dt>
                        <dd className="font-mono tabular-nums text-text text-right truncate">{r.v}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </div>
          {quiet && (
            <p className="text-xs" style={{ color: levelColor(quiet.level) }}>
              {quiet.level === "silent"
                ? "This board has stopped reporting. Figures are its last known values. Check its USB cable and power."
                : "This board is reporting late. Figures may be out of date."}
            </p>
          )}
          {board.firmware?.boot_missed && (
            <p data-testid="boot-missed" className="text-xs" style={{ color: levelColor("warn") }}>
              Boot line missed: this board restarted while nothing was reading its port.
              Version is from telemetry; reset reason, baud and plan may be from an earlier boot.
              Reboot the board with the sensor running to refresh them.
            </p>
          )}
        </div>
        {control && <BoardControls board={board} onChange={onChange} silent={live === "silent"} />}
      </Panel>
    </div>
  );
}

function StatusChip({ live, quiet, stuck }: { live: ReturnType<typeof liveness>; quiet?: Quiet; stuck: boolean }) {
  const color = stuck ? levelColor("warn") : levelColor(live);
  const text = quiet ? (quiet.ago === "never" ? live : `${live} · ${quiet.ago}`)
    : stuck ? "not capturing" : "live";
  return (
    <span data-testid="board-status"
      className="shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap"
      style={{ color, borderColor: `color-mix(in oklab, ${color} 45%, transparent)` }}>
      <span aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full bg-current ${live === "live" && !stuck ? "armed-dot" : ""}`} />
      {text}
    </span>
  );
}

function SectionTitle({ children, accent, name, level }: {
  children: React.ReactNode; accent: string; name?: string; level?: Level;
}) {
  const bad = level === "warn" || level === "crit";
  return (
    <h3 className="flex items-center gap-2 mb-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-text">
      <span aria-hidden="true" className="h-3 w-[3px] rounded-full" style={{ background: accent }} />
      {children}
      {bad && (
        <span data-testid="board-section-level" data-section={name}
          className="ml-auto inline-flex items-center gap-1 normal-case tracking-normal font-medium text-[11px]"
          style={{ color: levelColor(level) }}>
          <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: levelColor(level) }} />
          {level === "crit" ? "problem" : "check"}
        </span>
      )}
    </h3>
  );
}

/** A figure that is healthy at zero: a quiet green "none", else the figure in its level colour. */
function QuietZero({ n, color, testId, children }: {
  n: number | null | undefined; color: string; testId: string; children: React.ReactNode;
}) {
  if (n == null) return <span data-testid={testId}>—</span>;
  if (n === 0) {
    return (
      <span data-testid={testId} className="inline-flex items-center gap-1" style={{ color: "var(--color-phosphor)" }}>
        <Check size={13} aria-hidden="true" strokeWidth={2.5} />none
      </span>
    );
  }
  return <span data-testid={testId} style={{ color }}>{children}</span>;
}

function QueueMeter({ frac }: { frac: number | null }) {
  const lvl = loadLevel(frac);
  const pct = frac == null ? 0 : Math.max(0, Math.min(1, frac)) * 100;
  const alarm = lvl === "warn" || lvl === "crit";
  return (
    <span className="inline-flex items-center gap-2 min-w-0">
      <span className="relative h-1.5 w-16 shrink-0 rounded-full bg-field overflow-hidden border border-line"
        role="meter" aria-label="Queue peak" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <span className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${pct}%`, background: levelColor(alarm ? lvl : "ok") }} />
      </span>
      <span style={{ color: alarm ? levelColor(lvl) : undefined }}>{fmtFrac(frac)}</span>
    </span>
  );
}

function sections(b: Board): Section[] {
  const h = b.health;
  const lv = sectionLevels(b);
  const loss = lossLevel(h.loss_pct);
  const usb = boardLink(b) === "usb";
  const load = loadLevel(h.uart_load);
  const restart = resetNote(b.firmware?.reset, h.uptime_ms);
  const malformed = b.malformed_lines ?? null;
  return [
    {
      name: "Throughput", level: lv.throughput, rows: [
        { k: "Received", v: h.rx_total != null ? compact(h.rx_total) : "—" },
        { k: "Emitted", v: h.emitted != null ? compact(h.emitted) : "—" },
        { k: "Lost", v: (
          <QuietZero n={h.lost} color={levelColor(loss)} testId="board-loss">
            {fmtPct(h.loss_pct, 2)} · {h.lost != null ? compact(h.lost) : "—"}
          </QuietZero>
        ) },
      ],
    },
    {
      name: "Link", level: lv.link, rows: [
        usb
          ? { k: "USB", v: <span data-testid="board-link">{fmtRate(h.usb_bps)}</span> }
          : { k: "UART", v: (
            <span data-testid="board-link"
              style={{ color: load === "warn" || load === "crit" ? levelColor(load) : undefined }}>
              {fmtFrac(h.uart_load)} load
            </span>
          ) },
        { k: "Queue peak", v: <QueueMeter frac={h.queue_fill} /> },
        ...(usb ? [{ k: "Refused", v: h.drop_usb != null ? `${compact(h.drop_usb)} since boot` : "—" }] : []),
      ],
    },
    {
      name: "Health", level: lv.health, rows: [
        { k: "Uptime", v: h.uptime_ms != null ? fmtUptime(h.uptime_ms / 1000) : "—" },
        ...(restart ? [{ k: "Last restart", v: <span style={{ color: levelColor("warn") }}>{restart}</span> }] : []),
        { k: "Temp", v: h.temp_c != null ? `${h.temp_c.toFixed(1)}°C` : "—" },
        { k: "Heap min", v: h.heap_min != null ? `${compact(h.heap_min)}B` : "—" },
        { k: "Bad lines", v: (
          <QuietZero n={malformed} color={levelColor(malformedLevel(malformed))} testId="board-malformed">
            {compact(malformed ?? 0)}
          </QuietZero>
        ) },
      ],
    },
  ];
}

/** The rate chart: a soft line through every reading, the window average and the latest point. */
function HeroChart({ board, rates, quiet, spanS, emptyText }: {
  board: Board; rates: number[]; quiet?: Quiet; spanS: number | null; emptyText: string;
}) {
  const stats = chartStats(rates);
  const drawn = rates.length >= 2;
  const color = quiet ? MUTED : board.band ? bandColor(board.band) : "var(--spectre-primary)";
  const cur = quiet ? null : stats.current;
  const peak = Math.max(1, stats.peak ?? 0);
  const top = peak * 1.12; // headroom so the peak never touches the frame
  const W = 100, H = 40;
  const y = (v: number) => H - (v / top) * H;
  const pts = rates.map((v, i): [number, number] => [drawn ? (i / (rates.length - 1)) * W : 0, y(v)]);
  const line = smoothPath(pts);
  const id = `rate-${board.sensor_id.replace(/\W/g, "")}`;
  const last = pts[pts.length - 1];
  const mins = spanS != null ? Math.max(1, Math.round(spanS / 60)) : null;
  const vs = !quiet && drawn ? stats.vsAvgPct : null;
  const label = mins != null
    ? `${board.sensor_id} received frames per second over the last ${mins} minutes`
    : `${board.sensor_id} received frames per second: ${emptyText}`;

  return (
    <div className="flex flex-col gap-1 min-w-0 flex-1" data-testid="board-chart" data-points={rates.length}>
      <div className="flex items-baseline justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-2xl font-semibold tabular-nums text-text">
            {cur != null ? Math.round(cur).toLocaleString() : "—"}
          </span>
          <span className="eyebrow">frames / s</span>
        </div>
        {vs != null && (
          <span className="font-mono text-xs tabular-nums text-muted">
            {vs === 0 ? "at average" : `${vs > 0 ? "+" : ""}${vs}% vs avg`}
          </span>
        )}
      </div>
      <div className="relative flex-1 min-h-32" role="img" aria-label={label}>
        {drawn ? (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"
              className={`absolute inset-0 w-full h-full overflow-visible ${quiet ? "opacity-35" : ""}`}>
              <defs>
                <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={color} stopOpacity="0.42" />
                  <stop offset="0.7" stopColor={color} stopOpacity="0.08" />
                  <stop offset="1" stopColor={color} stopOpacity="0" />
                </linearGradient>
              </defs>
              <line x1="0" x2={W} y1={y(peak)} y2={y(peak)} stroke={MUTED} strokeOpacity="0.25"
                strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="0" x2={W} y1={H} y2={H} stroke={MUTED} strokeOpacity="0.35"
                strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <path d={`${line}L${W},${H}L0,${H}Z`} fill={`url(#${id})`} />
              {stats.avg != null && (
                <line x1="0" x2={W} y1={y(stats.avg)} y2={y(stats.avg)} stroke="var(--spectre-text)"
                  strokeOpacity="0.55" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
              )}
              <path d={line} fill="none" stroke={color} strokeWidth="2.25"
                vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            </svg>
            {/* Labels and the latest-point dot are HTML, so the stretched SVG does not distort them. */}
            <span className="absolute right-0 font-mono text-[10px] text-muted tabular-nums -translate-y-full pb-0.5"
              style={{ top: `${(y(peak) / H) * 100}%` }}>peak {Math.round(peak).toLocaleString()}</span>
            {last && !quiet && (
              <span aria-hidden="true"
                className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-[var(--spectre-surface)]"
                style={{ left: `${last[0]}%`, top: `${(last[1] / H) * 100}%`, background: color }} />
            )}
          </>
        ) : (
          <div className="absolute inset-0 grid place-items-center rounded-[var(--spectre-control-radius)] border border-dashed border-line">
            {/* A quiet board's badge says it all; the two would overlap in the same spot. */}
            {!quiet && <span className="font-mono text-xs text-muted">{emptyText}</span>}
          </div>
        )}
        {quiet && (
          <div className="absolute inset-0 z-10 grid place-items-center">
            <span className="inline-flex flex-col items-center gap-0.5 rounded-[var(--spectre-control-radius)] border px-3 py-1.5 bg-[var(--spectre-surface)]"
              style={{ borderColor: levelColor(quiet.level), color: levelColor(quiet.level) }}>
              <span className="text-xs font-semibold uppercase tracking-[0.12em]">
                {quiet.level === "silent" ? "No data" : "Data late"}
              </span>
              <span className="font-mono text-[11px] text-muted">
                {quiet.ago === "never" ? "never heard" : `last heard ${quiet.ago} ago`}
              </span>
            </span>
          </div>
        )}
      </div>
      {drawn && (
        <div className="flex justify-between gap-3 font-mono text-[10px] text-muted tabular-nums">
          <span>{mins != null ? `${mins}m ago` : ""}</span>
          {stats.avg != null && (
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="w-4 border-t border-dashed border-current opacity-70" />
              avg {Math.round(stats.avg).toLocaleString()}
            </span>
          )}
          <span>{quiet ? `${quiet.ago} ago` : "now"}</span>
        </div>
      )}
    </div>
  );
}
