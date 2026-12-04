/**
 * Live Feed — the full-screen raw frame stream with pause + band/type filters.
 * Fills the content area and scrolls internally so the app chrome stays pinned.
 * Author: gurvinny
 */
"use client";

import { useState, useMemo } from "react";
import { Pause, Play } from "lucide-react";
import { useLive } from "@/components/LiveProvider";
import { FrameFeed } from "@/components/FrameFeed";
import { Panel, Screen, SectionHeader } from "@/components/ui";
import { cn } from "@/lib/utils";
import { bandColor } from "@/lib/format";
import { useCountUp } from "@/hooks/useReactive";

const TYPES = ["ALL", "BEACON", "PROBE_REQ", "PROBE_RESP", "DATA", "DEAUTH", "DISASSOC", "AUTH"];
const BANDS = ["ALL", "2.4GHz", "5GHz"];

export default function LivePage() {
  const { frames, fps, overview, setPaused } = useLive();
  // The two sniffer boards, 2.4 GHz first; their rates come from the overview poll.
  const boards = useMemo(
    () => [...(overview?.sensors ?? [])].sort((a, b) => a.band.localeCompare(b.band)).slice(0, 2),
    [overview],
  );
  const [paused, setLocalPaused] = useState(false);
  const [type, setType] = useState("ALL");
  const [band, setBand] = useState("ALL");

  const filtered = useMemo(
    () =>
      frames.filter(
        (f) =>
          (type === "ALL" || f.type === type) &&
          (band === "ALL" || f.band === band),
      ),
    [frames, type, band],
  );

  function togglePause() {
    const next = !paused;
    setLocalPaused(next);
    setPaused(next);
  }

  return (
    <Screen>
      <div className="flex flex-col gap-3 shrink-0 md:flex-row md:items-center md:flex-wrap">
        <SectionHeader index="≋ RAW" title="Live Feed" sub="frame stream" />
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 md:ml-auto">
          <Filter label="band" options={BANDS} value={band} onChange={setBand} />
          <Filter label="type" options={TYPES} value={type} onChange={setType} />
          <button
            onClick={togglePause}
            className={cn(
              "col-span-2 sm:col-span-1 flex items-center justify-center gap-1.5 font-mono text-xs px-3 h-9 rounded-sm border",
              paused
                ? "border-rf-amber text-rf-amber"
                : "border-phosphor-dim text-phosphor",
            )}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {paused ? "PAUSED" : "LIVE"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 xl:gap-[var(--cc-gap)] shrink-0">
        <RateTile label="All boards" sub="combined capture" fps={fps} color="var(--color-ink)" />
        {boards.map((b) => (
          <RateTile
            key={b.sensor}
            label={b.sensor}
            sub={b.online ? `${b.band} · ${b.frames.toLocaleString()} frames` : `${b.band} · offline`}
            fps={b.online ? b.fps : 0}
            color={bandColor(b.band)}
            online={b.online}
          />
        ))}
        {boards.length < 2 &&
          Array.from({ length: 2 - boards.length }, (_, i) => (
            <RateTile key={`none-${i}`} label="No board" sub="waiting for a board to report" fps={0} color="var(--color-ink-mute)" online={false} />
          ))}
      </div>

      <Panel
        className="xl:flex-1 xl:min-h-0"
        bodyClassName="p-2 overflow-auto max-h-[70dvh] xl:max-h-none"
        right={
          <span className="font-mono text-[0.62rem] text-ink-mute">
            {filtered.length} shown · {frames.length} buffered
          </span>
        }
        title="Stream"
      >
        <FrameFeed frames={filtered} />
      </Panel>
    </Screen>
  );
}

/** One frame-rate counter: a board's capture rate, eased between updates. */
function RateTile({ label, sub, fps, color, online = true }: {
  label: string; sub: string; fps: number; color: string; online?: boolean;
}) {
  const shown = useCountUp(fps, 700);
  return (
    <div className="panel flex items-center gap-3 px-4 py-3" data-testid="board-fps">
      <span
        className={cn("w-2 h-2 rounded-full shrink-0", online && fps > 0 && "armed-dot")}
        style={{ background: online ? color : "var(--color-ink-mute)" }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <p className="font-mono text-xs text-ink truncate">{label}</p>
        <p className="font-mono text-[0.62rem] text-ink-mute truncate">{sub}</p>
      </div>
      <p className="font-display tabular-nums leading-none text-right shrink-0" aria-label={`${fps.toFixed(1)} frames per second`}>
        <span className="text-2xl font-semibold" style={{ color: online ? color : "var(--color-ink-mute)" }}>{shown.toFixed(1)}</span>
        <span className="ml-1 font-mono text-[0.62rem] text-ink-mute">fps</span>
      </p>
    </div>
  );
}

function Filter({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex items-center gap-1.5 font-mono text-[0.62rem] text-ink-mute min-w-0">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="min-w-0 flex-1 bg-scope-panel border border-scope-line rounded-sm px-2 h-9 text-ink text-xs focus:border-phosphor"
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </label>
  );
}
