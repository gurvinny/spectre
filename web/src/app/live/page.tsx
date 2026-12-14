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
import { Panel, Screen, SectionHeader, Segmented, Select } from "@/components/ui";
import { cn } from "@/lib/utils";
import { bandColor } from "@/lib/format";
import { useCountUp } from "@/hooks/useReactive";

const TYPES = [
  { value: "ALL", label: "All frame types" },
  { value: "BEACON", label: "Beacon" },
  { value: "PROBE_REQ", label: "Probe request" },
  { value: "PROBE_RESP", label: "Probe response" },
  { value: "DATA", label: "Data" },
  { value: "DEAUTH", label: "Deauthentication" },
  { value: "DISASSOC", label: "Disassociation" },
  { value: "AUTH", label: "Authentication" },
];
const BANDS = [
  { value: "ALL", label: "All bands" },
  { value: "2.4GHz", label: "2.4 GHz" },
  { value: "5GHz", label: "5 GHz" },
];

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
        <SectionHeader title="Live Feed" sub="Raw frame stream" />
        <div className="grid grid-cols-[minmax(0,1fr)_auto] sm:flex sm:flex-wrap items-center gap-2 md:ml-auto">
          <Segmented label="Band" options={BANDS} value={band} onChange={setBand} className="col-span-2 sm:col-span-1" />
          <Select label="Frame type" options={TYPES} value={type} onChange={setType} className="sm:w-48" />
          <button
            type="button"
            onClick={togglePause}
            aria-pressed={paused}
            className={cn(
              "flex items-center justify-center gap-1.5 text-ui font-medium px-3 min-h-11 md:min-h-10 rounded-[var(--spectre-control-radius)] border transition-colors",
              paused
                ? "border-rf-amber text-rf-amber"
                : "border-line text-text hover:border-primary",
            )}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? "Resume" : "Pause"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 sm:gap-3 xl:gap-[var(--cc-gap)] shrink-0">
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
        fade
        className="xl:flex-1 xl:min-h-0"
        bodyClassName="p-2 overflow-auto max-h-[70dvh] xl:max-h-none"
        right={
          <span className="font-mono text-xs text-ink-mute">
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
    // Phone: three compact tiles in one row (name over rate); wider: one line each.
    <div className="panel min-w-0 flex flex-col items-start gap-1.5 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3 sm:px-4 sm:py-3" data-testid="board-fps">
      <span
        className={cn("max-sm:hidden w-2 h-2 rounded-full shrink-0", online && fps > 0 && "armed-dot")}
        style={{ background: online ? color : "var(--color-ink-mute)" }}
        aria-hidden="true"
      />
      <div className="min-w-0 w-full sm:flex-1">
        <p className="font-mono text-xs text-ink truncate">{label}</p>
        <p className="max-sm:hidden font-mono text-xs text-ink-mute truncate">{sub}</p>
      </div>
      <p className="font-display tabular-nums leading-none sm:text-right shrink-0" aria-label={`${fps.toFixed(1)} frames per second`}>
        <span className="text-xl sm:text-2xl font-semibold" style={{ color: online ? color : "var(--color-ink-mute)" }}>{shown.toFixed(1)}</span>
        <span className="ml-1 font-mono text-xs text-ink-mute">fps</span>
      </p>
    </div>
  );
}
