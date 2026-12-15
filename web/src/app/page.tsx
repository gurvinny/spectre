/**
 * Command Center: the one-screen console. Title block, a four-cell metric strip,
 * then the severity-first detection queue beside the selected detection, and
 * recent frames, channel spectrum and the threat radar below. At desktop width
 * it fills the viewport exactly and each list shows the rows that fit; below it
 * the panels stack in the mobile board's order and the page scrolls.
 */
"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { usePoll } from "@/hooks/usePoll";
import { useFit } from "@/hooks/useFit";
import { CcPanel } from "@/components/command/CcPanel";
import { RecentActivity } from "@/components/command/RecentActivity";
import { AllClearCard } from "@/components/command/AllClearCard";
import { airspaceStatus, ccMode, recentActivity } from "@/lib/ccActivity";
import { useLiveCount } from "@/hooks/useLiveCount";
import { useFrameTicker, type TickFrame, type Ticker } from "@/hooks/useFrameTicker";
import { slideMs } from "@/lib/frameTicker";
import { ChannelSpectrum } from "@/components/command/ChannelSpectrum";
import { RadarPPI } from "@/components/viz/RadarPPI";
import { Pill, SeverityBadge, MetaLine } from "@/components/ui";
import { cn } from "@/lib/utils";
import { fmtClock, frameColor, timeAgo } from "@/lib/format";
import {
  WINDOWS, bandChannel, detectionId, detectionQueue, fmtBand, fmtChannel, peakByChannel,
  resolveSelection, selectionKey, threatChannel, type SeverityFilter, type WindowValue,
} from "@/lib/commandCenter";
import type { AccessPoint, Device, Frame, Threat } from "@/lib/types";

const SEVERITIES: { value: SeverityFilter; label: string }[] = [
  { value: "all", label: "All severities" },
  { value: "critical", label: "Critical" },
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

function useMedia(query: string): boolean {
  const [hit, setHit] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(query);
    const on = () => setHit(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, [query]);
  return hit;
}

/** The viewport height at which the one-screen stage stops growing (1040px stage + header + margins). */
const STAGE_VH = 1040 + 72 + 60;

function useViewportHeight(): number {
  const [h, setH] = useState(900);
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    on();
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return h;
}

const clamp = (lo: number, v: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Native select dressed as a board control. */
function Select<T extends string>({
  value, onChange, options, label, className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: readonly { value: T; label: string }[];
  label: string;
  className?: string;
}) {
  return (
    <label className={cn("relative inline-flex items-center", className)}>
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="appearance-none w-full h-9 xl:h-[var(--cc-control)] pl-3 pr-9 rounded-[var(--spectre-control-radius)] border border-line bg-surface text-text text-ui font-medium cursor-pointer hover:bg-field focus-visible:outline-2 focus-visible:outline-primary"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <ChevronDown size={16} className="pointer-events-none absolute right-3 text-muted" aria-hidden="true" />
    </label>
  );
}

/** Panel shell sized for the Command Center grid. */
function Kpi({ label, value, sub, short, alert }: { label: string; value: number; sub: string; short: string; alert?: boolean }) {
  return (
    <div className="min-w-0 p-4 xl:px-[var(--cc-pad)] xl:py-0 flex flex-col justify-center gap-1.5">
      <span className="font-mono text-micro xl:text-xs text-muted truncate">{label}</span>
      <span className="flex items-baseline gap-2 min-w-0">
        <span
          className={cn(
            "font-display font-semibold tabular-nums leading-none text-title xl:text-kpi",
            alert ? "text-high" : "text-text",
          )}
        >
          {value.toLocaleString()}
        </span>
        <span className="text-xs xl:text-ui text-muted truncate">
          <span className="lg:hidden">{short}</span>
          <span className="max-lg:hidden">{sub}</span>
        </span>
      </span>
    </div>
  );
}

const th = "text-left text-xs font-medium text-muted px-2 first:pl-2.5 last:pr-0 pb-2 whitespace-nowrap";

function QueueTable({
  rows, selected, onSelect, rowH,
}: {
  rows: Threat[];
  selected: string | null;
  onSelect: (k: string) => void;
  rowH: number;
}) {
  return (
    <table className="w-full table-fixed border-collapse">
      <colgroup>
        <col className="w-[5.5rem]" />
        <col />
        <col className="w-[8.5rem]" />
        <col className="w-[6rem]" />
        <col className="w-[3.5rem]" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className={th}>Severity</th>
          <th scope="col" className={th}>Detection</th>
          <th scope="col" className={th}>Band / channel</th>
          <th scope="col" className={th}>Detected at</th>
          <th scope="col" className={cn(th, "text-right")}>Age</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t) => {
          const k = selectionKey(t);
          const on = k === selected;
          return (
            <tr
              key={k}
              style={{ height: rowH }}
              aria-selected={on}
              onClick={() => onSelect(k)}
              className={cn("cursor-pointer border-t border-line", on ? "bg-selection" : "hover:bg-field")}
            >
              <td className="pl-2 pr-2 rounded-l-md">
                <SeverityBadge severity={t.severity} />
              </td>
              <td className="px-2 min-w-0">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onSelect(k); }}
                  aria-pressed={on}
                  className="block w-full text-left truncate text-sm font-medium text-text focus-visible:outline-2 focus-visible:outline-primary rounded-sm"
                >
                  {t.title}
                </button>
              </td>
              <td className="px-2 font-mono text-xs text-muted truncate">{bandChannel(t)}</td>
              <td className="px-2 font-mono text-xs text-muted tabular-nums">{fmtClock(t.ts)}</td>
              <td className="pl-2 pr-2 font-mono text-xs text-muted text-right tabular-nums rounded-r-md">{timeAgo(t.ts)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function queueDetailParts(t: Threat): string[] {
  const ch = threatChannel(t);
  const parts = [t.ssid || t.bssid || t.src, fmtBand(t.band), ch != null ? `CH ${ch}` : null]
    .filter((p): p is string => Boolean(p));
  return parts.length ? parts : [t.rule];
}

function QueueList({ rows, selected, onSelect }: { rows: Threat[]; selected: string | null; onSelect: (k: string) => void }) {
  return (
    <ul className="flex flex-col">
      {rows.map((t) => {
        const k = selectionKey(t);
        const on = k === selected;
        return (
          <li key={k} className="border-t border-line first:border-t-0">
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(k)}
              className={cn(
                "w-full min-h-14 -mx-1.5 px-1.5 py-2.5 rounded-lg flex items-start gap-3 text-left",
                on ? "bg-selection" : "hover:bg-field",
              )}
            >
              <SeverityBadge severity={t.severity} className="mt-0.5 shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-text truncate">{t.title}</span>
                {/* Parts wrap whole on a phone instead of clipping a MAC mid-address. */}
                <MetaLine parts={queueDetailParts(t)} className="text-ui text-muted md:flex-nowrap md:truncate" />
              </span>
              <span className="font-mono text-micro text-muted shrink-0 mt-0.5 tabular-nums">{timeAgo(t.ts)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function SelectedDetection({ t, className }: { t: Threat | null; className?: string }) {
  const did = t ? detectionId(t.id) : null;
  return (
    <CcPanel
      title="Selected detection"
      labelledBy="cc-selected"
      sub={t ? <span className="font-mono">{did ?? "not stored yet"}</span> : undefined}
      right={t ? <SeverityBadge severity={t.severity} /> : undefined}
      className={cn("xl:col-span-4", className)}
    >
      {!t ? (
        <p className="text-sm text-muted my-auto">No detections match this severity.</p>
      ) : (
        <div className="flex flex-col flex-1 min-h-0">
          <h3
            title={t.title}
            className="font-display font-semibold text-text text-xl xl:[@media(max-height:800px)]:text-base leading-snug tracking-[-0.01em] line-clamp-2 xl:[@media(max-height:800px)]:line-clamp-1 [overflow-wrap:anywhere]"
          >
            {t.title}
          </h3>
          <p className="text-ui text-muted mt-1 truncate xl:[@media(max-height:800px)]:hidden">{t.ssid || t.rule}</p>
          <dl className="mt-3 xl:mt-[calc(var(--cc-pad)*0.4)] text-ui">
            {[
              ["Band / channel", bandChannel(t)],
              ["First observed", fmtClock(t.ts)],
              [t.bssid ? "Source BSSID" : "Source MAC", t.bssid ?? t.src ?? "—"],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-3 border-t border-line" style={{ minHeight: "var(--cc-kv, 2.5rem)" }}>
                <dt className="text-muted">{k}</dt>
                <dd className="font-mono text-xs text-text truncate">{v}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-auto pt-3 xl:pt-[calc(var(--cc-pad)*0.6)] xl:[@media(max-height:800px)]:pt-1">
            <Link
              href={t.id != null ? `/threats?id=${t.id}` : "/threats"}
              className="flex items-center justify-center gap-2 w-full h-11 xl:h-[var(--cc-button)] rounded-[var(--spectre-control-radius)] bg-primary text-on-primary text-sm font-semibold hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              Open detection
              <ArrowUpRight size={16} aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}
    </CcPanel>
  );
}

/**
 * When new frames land on top, slide the rows already shown down by the height
 * of what arrived. The slide is short and the list then holds still until the
 * next row, so it can be read. A slide still running is carried into the next.
 */
function useSlideIn<T extends HTMLElement>(t: Ticker, animate: boolean) {
  const ref = useRef<T>(null);
  const first = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const rows = t.rows;
    const prev = first.current;
    first.current = rows[0]?.seq ?? null;
    if (!el || !animate || prev == null) return;
    const k = rows.findIndex((r) => r.seq === prev);
    if (k <= 0) return;
    const kids = Array.from(el.children) as HTMLElement[];
    const shift = kids.slice(0, k).reduce((h, c) => h + c.getBoundingClientRect().height, 0);
    if (!shift) return;
    // Pick up wherever a slide still in flight has got to.
    let carry = 0;
    const running = el.getAnimations();
    if (running.length) {
      carry = -new DOMMatrixReadOnly(getComputedStyle(el).transform).m42 || 0;
      running.forEach((a) => a.cancel());
    }
    el.animate([{ transform: `translateY(-${shift + Math.max(0, carry)}px)` }, { transform: "translateY(0)" }], {
      duration: slideMs(t.step),
      easing: "cubic-bezier(.2,.7,.3,1)",
    });
  }, [t, animate]);
  return ref;
}

/** Row-entry colour: deauth/disassoc read as alerts, the rest take their band. */
function entryTint(f: Frame): string {
  if (f.type === "DEAUTH" || f.type === "DISASSOC") return "var(--spectre-high)";
  return f.band.startsWith("5") ? "var(--spectre-band-5)" : "var(--spectre-band-24)";
}

function FramesTable({ ticker, visible, rowH, animate }: { ticker: Ticker; visible: number; rowH: number; animate: boolean }) {
  const body = useSlideIn<HTMLTableSectionElement>(ticker, animate);
  const head = useRef<HTMLTableSectionElement>(null);
  const [headH, setHeadH] = useState(26);
  useLayoutEffect(() => {
    const h = head.current?.getBoundingClientRect().height;
    if (h && Math.abs(h - headH) > 0.5) setHeadH(h);
  });
  // One row more than fits is rendered under the clip, so the bottom never
  // opens a gap while the list slides down.
  const rows = ticker.rows.slice(0, visible + 1);
  return (
    <div className="overflow-hidden" style={{ height: headH + visible * rowH }}>
    <table className="w-full table-fixed border-separate border-spacing-0 font-mono text-xs">
      <colgroup>
        <col className="w-[4.75rem]" />
        <col className="w-[4.25rem]" />
        <col className="w-[2.5rem]" />
        <col className="w-[6.5rem]" />
        <col className="w-[2.75rem]" />
        <col />
      </colgroup>
      <thead ref={head} className="relative z-10 bg-[var(--spectre-surface)]">
        <tr>
          <th scope="col" className={th}>Time</th>
          <th scope="col" className={th}>Band</th>
          <th scope="col" className={th}>CH</th>
          <th scope="col" className={th}>Frame</th>
          <th scope="col" className={cn(th, "text-right")}>dBm</th>
          <th scope="col" className={th}>Network / device</th>
        </tr>
      </thead>
      <tbody ref={body}>
        {rows.map((f) => {
          const five = f.band.startsWith("5");
          return (
            <tr
              key={f.seq}
              style={{ height: rowH, ["--frame-tint" as string]: entryTint(f) }}
              className={cn("[&>td]:border-t [&>td]:border-line", animate && "frame-in")}
            >
              <td className="pl-2.5 pr-2 text-muted tabular-nums whitespace-nowrap">{fmtClock(f.ts)}</td>
              <td className={cn("px-2 whitespace-nowrap", five ? "text-band5" : "text-band24")}>{fmtBand(f.band) ?? "—"}</td>
              <td className="px-2 text-muted tabular-nums">{f.ch != null ? fmtChannel(f.ch) : "—"}</td>
              <td className="px-2 truncate font-medium" style={{ color: f.type === "PROBE_REQ" ? "var(--spectre-warning)" : frameColorText(f.type) }}>
                {f.type}
              </td>
              <td className="px-2 text-right text-text tabular-nums">{f.rssi ?? "—"}</td>
              <td className="pl-2 text-text truncate">{f.ssid || f.src || "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
    </div>
  );
}

/** Frame types read in text colour except the ones that carry meaning. */
function frameColorText(type: string): string {
  if (type === "DEAUTH" || type === "DISASSOC") return frameColor(type);
  return "var(--spectre-text)";
}

function FramesList({ ticker, visible, animate }: { ticker: Ticker; visible: number; animate: boolean }) {
  const list = useSlideIn<HTMLUListElement>(ticker, animate);
  const rows = ticker.rows.slice(0, visible);
  return (
    <ul ref={list} className="flex flex-col">
      {rows.map((f) => (
        <li
          key={f.seq}
          style={{ ["--frame-tint" as string]: entryTint(f) }}
          className={cn("border-t border-line first:border-t-0 py-2.5 px-2.5 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5", animate && "frame-in")}
        >
          <span className="text-ui font-semibold text-text truncate">{f.ssid || f.src || "—"}</span>
          <span className="text-xs text-muted">{f.type.charAt(0) + f.type.slice(1).toLowerCase().replace("_", " ")}</span>
          <span className="font-mono text-micro text-muted truncate">
            {fmtClock(f.ts)}  {fmtBand(f.band) ?? "—"}{f.ch != null ? ` · CH ${fmtChannel(f.ch)}` : ""}
          </span>
          <span className="font-mono text-micro text-primary text-right tabular-nums">{f.rssi != null ? `${f.rssi} dBm` : "—"}</span>
        </li>
      ))}
    </ul>
  );
}

/** Fills its flex parent and reports how many fixed-height rows fit under a header. */
/**
 * The queue's rows. Its own component so it measures its panel when it mounts:
 * the queue is not rendered while the window is clear, and a size hook in the
 * page would have missed the element that appears later.
 */
function QueueRows({
  queue, selected, onSelect, rowH, desktop, tablet,
}: {
  queue: Threat[];
  selected: string | null;
  onSelect: (k: string) => void;
  rowH: number;
  desktop: boolean;
  tablet: boolean;
}) {
  const [ref, fit] = useFit(rowH, 28, desktop, tablet ? 6 : 3);
  const rows = queue.slice(0, Math.max(1, fit));
  return (
    <div ref={ref} className="xl:flex-1 xl:min-h-0 overflow-hidden">
      {!queue.length ? (
        <p className="text-sm text-muted py-6">No detections match this severity.</p>
      ) : desktop || tablet ? (
        <QueueTable rows={rows} selected={selected} onSelect={onSelect} rowH={desktop ? rowH : 44} />
      ) : (
        <QueueList rows={rows} selected={selected} onSelect={onSelect} />
      )}
    </div>
  );
}

export default function CommandCenterPage() {
  const { overview, threats, frames } = useLive();
  const desktop = useMedia("(min-width: 1280px)");
  const tablet = useMedia("(min-width: 768px)");
  // Row heights scale with the screen up to the stage height (see --stage-h).
  const vh = Math.min(useViewportHeight(), STAGE_VH);

  const [windowSec, setWindowSec] = useState<WindowValue>("3600");
  const [severity, setSeverity] = useState<SeverityFilter>("all");
  const [chosen, setChosen] = useState<string | null>(null);

  // Reference time for the window, refreshed with the stream so ages stay honest.
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 5000);
    return () => clearInterval(id);
  }, []);

  const { data: apData } = usePoll<{ access_points: AccessPoint[] }>("/api/access-points", 6000);
  const { data: devData } = usePoll<{ devices: Device[] }>("/api/devices", 8000);
  const aps = useMemo(() => apData?.access_points ?? [], [apData]);
  const devices = useMemo(() => devData?.devices ?? [], [devData]);

  const queue = useMemo(
    () => detectionQueue(threats, now - Number(windowSec), severity),
    [threats, now, windowSec, severity],
  );
  const selected = resolveSelection(queue, chosen);
  const selectedKey = selected ? selectionKey(selected) : null;

  const peaks = useMemo(() => peakByChannel(frames, aps), [frames, aps]);
  const threatIds = useMemo(() => {
    const s = new Set<string>();
    for (const t of queue) {
      if (t.bssid) s.add(t.bssid.toUpperCase());
      if (t.src) s.add(t.src.toUpperCase());
    }
    return s;
  }, [queue]);

  // Row heights scale with the viewport so the screen fits at every desktop size.
  const queueRowH = Math.round(clamp(30, vh * 0.046, 52));
  const frameRowH = Math.round(clamp(22, vh * 0.03, 34));
  const [framesRef, framesFit, framesRowH] = useFit(frameRowH, 26, desktop, tablet ? 8 : 4);
  const motion = !useMedia("(prefers-reduced-motion: reduce)");
  const ticker = useFrameTicker(frames, framesFit + 1, motion);

  // Nothing in the window at all (severity aside): row A shows recent activity.
  const since = now - Number(windowSec);
  const mode = ccMode(threats, since);
  const activity = useMemo(
    () => (mode === "clear" ? recentActivity({ threats, aps, devices, since, now }) : []),
    [mode, threats, aps, devices, since, now],
  );
  const status = useMemo(() => airspaceStatus({ threats, aps, devices, now }), [threats, aps, devices, now]);

  const fps = overview?.fps ?? 0;
  const framesShown = useLiveCount(overview?.total_frames ?? 0, fps);

  return (
    <div
      className="cc flex flex-col gap-4 xl:grid xl:h-[min(calc(100dvh-var(--spectre-desktop-header-height)-2*var(--cc-margin)),var(--stage-h))] xl:grid-cols-12 xl:grid-rows-[auto_auto_minmax(0,1.4fr)_minmax(15.5rem,1fr)] xl:gap-[var(--cc-gap)] w-full"
    >
      {/* title block */}
      <div className="xl:col-span-12 flex flex-col gap-3.5 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <h1 className="font-display text-2xl md:text-title font-semibold tracking-[-0.01em] text-text leading-tight">
            Command Center
          </h1>
          <p className="text-sm text-muted mt-1.5 xl:[@media(max-height:800px)]:hidden">Review and prioritize recent wireless detections</p>
        </div>
        <Select
          label="Time window"
          value={windowSec}
          onChange={setWindowSec}
          options={WINDOWS}
          className="w-[10.5rem] shrink-0"
        />
      </div>

      {/* metric strip */}
      <section
        aria-label="Key metrics"
        className="panel xl:col-span-12 grid grid-cols-2 md:grid-cols-4 xl:h-[var(--cc-kpi-h)] [&>*]:border-line max-md:[&>*:nth-child(odd)]:border-r max-md:[&>*:nth-child(-n+2)]:border-b md:[&>*:not(:last-child)]:border-r"
      >
        <Kpi label="Frames captured" value={framesShown} sub={`${fps.toFixed(0)} fps`} short={`${fps.toFixed(0)} fps`} />
        <Kpi label="Devices seen" value={overview?.devices ?? 0} sub={`${overview?.top_talkers.length ?? 0} active talkers`} short={`${overview?.top_talkers.length ?? 0} active`} />
        <Kpi label="Access points" value={overview?.access_points ?? 0} sub={`${overview?.known_aps ?? 0} trusted`} short={`${overview?.known_aps ?? 0} trusted`} />
        <Kpi
          label="Threats / hour"
          value={overview?.threats_last_hour ?? 0}
          sub="Rolling 60 minutes"
          short="60 min"
          alert={mode === "queue" && (overview?.threats_last_hour ?? 0) > 0}
        />
      </section>

      {/* row A: the queue and the selected detection, or recent activity and all clear */}
      {mode === "clear" ? (
        <>
          {/* first in the DOM so it stacks above the list below desktop */}
          <AllClearCard
            key="clear-card"
            status={status}
            knownAps={overview?.known_aps ?? 0}
            className="cc-swap xl:col-span-4 xl:col-start-9 xl:row-start-3"
          />
          <RecentActivity
            key="clear-list"
            rows={activity}
            rowH={queueRowH}
            desktop={desktop}
            tablet={tablet}
            className="cc-swap xl:col-span-8 xl:col-start-1 xl:row-start-3"
          />
        </>
      ) : (
        <>
      <CcPanel
        key="queue"
        title="Detection queue"
        labelledBy="cc-queue"
        sub={`${queue.length} recent detection${queue.length === 1 ? "" : "s"}`}
        right={
          <>
            {/* desktop: the link rides in the head so the rows get its height */}
            <Link
              href="/threats"
              className="max-xl:hidden inline-flex items-center gap-1.5 h-[var(--cc-control)] px-2 rounded-[var(--spectre-control-radius)] text-ui font-medium text-primary hover:bg-field focus-visible:outline-2 focus-visible:outline-primary"
            >
              View all
              <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
            <Select label="Severity" value={severity} onChange={setSeverity} options={SEVERITIES} className="w-[8.75rem]" />
          </>
        }
        className="cc-swap xl:col-span-8"
      >
        <QueueRows
          queue={queue}
          selected={selectedKey}
          onSelect={setChosen}
          rowH={queueRowH}
          desktop={desktop}
          tablet={tablet}
        />
        <div className="pt-3 xl:hidden">
          <Link
            href="/threats"
            className="inline-flex items-center gap-2 h-10 px-3.5 rounded-[var(--spectre-control-radius)] border border-line text-sm xl:text-ui font-medium text-primary hover:bg-field focus-visible:outline-2 focus-visible:outline-primary"
          >
            View all detections
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </div>
      </CcPanel>

      <SelectedDetection key="selected" t={selected} className="cc-swap" />
        </>
      )}

      {/* row B: on mobile the spectrum comes before the frames */}
      <CcPanel
        title="Recent frames"
        labelledBy="cc-frames"
        sub="Live capture"
        right={<Pill color="var(--spectre-primary)" filled><span className="armed-dot">●</span> LIVE</Pill>}
        className="order-last xl:order-none xl:col-span-5"
      >
        <div ref={framesRef} className="xl:flex-1 xl:min-h-0 overflow-hidden">
          {!frames.length ? (
            <p className="font-mono text-xs text-muted py-6">awaiting frames…</p>
          ) : desktop || tablet ? (
            <FramesTable ticker={ticker} visible={framesFit} rowH={desktop ? framesRowH : 32} animate={motion} />
          ) : (
            <FramesList ticker={ticker} visible={framesFit} animate={motion} />
          )}
        </div>
      </CcPanel>

      <CcPanel
        title="Channel spectrum"
        labelledBy="cc-spectrum"
        sub="Peak signal by channel · dBm"
        className="xl:col-span-3"
      >
        <span className="flex justify-end items-center gap-3 font-mono text-micro text-muted -mt-1 mb-1">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-band24" aria-hidden="true" />2.4 GHz</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-band5" aria-hidden="true" />5 GHz</span>
        </span>
        <ChannelSpectrum peaks={peaks} className="h-40 xl:h-auto xl:flex-1 xl:min-h-0 w-full" />
      </CcPanel>

      <CcPanel
        title="Threat radar"
        labelledBy="cc-radar"
        sub={<span className="xl:hidden">Channel by angle · signal by range</span>}
        right={<Pill color="var(--spectre-high)">{threatIds.size} flagged</Pill>}
        className="order-last xl:order-none xl:col-span-4"
      >
        <div className="h-64 xl:h-auto xl:flex-1 xl:min-h-0">
          <RadarPPI aps={aps} devices={devices} frames={frames} threatIds={threatIds} />
        </div>
      </CcPanel>
    </div>
  );
}
