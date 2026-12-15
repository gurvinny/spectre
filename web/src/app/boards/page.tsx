/**
 * Boards — per-board firmware, radio plan and health, plus board commands
 * when the sensor runs with SPECTRE_BOARD_CONTROL=true. Author: gurvinny
 */
"use client";

import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { usePoll } from "@/hooks/usePoll";
import { Empty, Panel, Pill, Screen, SectionHeader } from "@/components/ui";
import { BoardCard } from "@/components/boards/BoardCard";
import type { BoardsResponse } from "@/lib/types";

const READ_ONLY_HINT =
  "Board commands are off. Set SPECTRE_BOARD_CONTROL=true on the sensor to enable them.";

export default function BoardsPage() {
  const { data, error, refresh } = usePoll<BoardsResponse>("/api/boards", 5000);
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const boards = data?.boards ?? [];
  const control = data?.control_enabled ?? false;

  return (
    <Screen>
      <SectionHeader
        title="Boards"
        sub="Sniffer health"
        right={data && (control ? (
          <Pill color="var(--color-rf-amber)">Control on</Pill>
        ) : (
          // Focusable, and the hint shows on focus as well as hover, so it is not mouse-only.
          <span tabIndex={0} aria-describedby="boards-read-only-hint" data-testid="boards-read-only"
            className="group relative rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
            <Pill color="var(--color-ink-mute)">
              <Lock size={11} aria-hidden="true" className="inline -mt-px mr-1" />Read only
            </Pill>
            <span id="boards-read-only-hint" role="tooltip"
              className="hidden group-hover:block group-focus:block absolute right-0 top-full mt-2 z-20 w-64 rounded-[var(--spectre-control-radius)] border border-line bg-[var(--spectre-surface)] px-3 py-2 text-xs text-text shadow-lg">
              {READ_ONLY_HINT}
            </span>
          </span>
        ))}
      />
      {error && (
        <p className="font-mono text-xs text-alert">could not load boards: {error.message}</p>
      )}
      {data && boards.length === 0 && (
        <Panel><Empty>No board has reported yet.</Empty></Panel>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 xl:gap-[var(--cc-gap)] items-start xl:min-h-0 xl:overflow-y-auto">
        {boards.map((b) => (
          <BoardCard key={b.sensor_id} board={b} now={now}
            control={control && b.controllable} onChange={refresh} />
        ))}
      </div>
    </Screen>
  );
}
