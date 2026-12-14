/**
 * Threats — full detection log with severity filter. Author: gurvinny
 */
"use client";

import { useMemo, useState } from "react";
import { usePoll } from "@/hooks/usePoll";
import { Fill, Panel, Pill, Screen, SectionHeader } from "@/components/ui";
import { ThreatList } from "@/components/ThreatList";
import { ThreatTimeline } from "@/components/viz/ThreatTimeline";
import { SEVERITY_ORDER, severityColor } from "@/lib/format";
import type { Threat } from "@/lib/types";

export default function ThreatsPage() {
  const { data } = usePoll<{ threats: Threat[] }>("/api/threats?limit=300", 4000);
  const [sev, setSev] = useState<string>("ALL");

  const rows = useMemo(() => {
    const list = data?.threats ?? [];
    return sev === "ALL" ? list : list.filter((t) => t.severity === sev);
  }, [data, sev]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    (data?.threats ?? []).forEach((t) => (c[t.severity] = (c[t.severity] ?? 0) + 1));
    return c;
  }, [data]);

  return (
    <Screen>
      <SectionHeader
        title="Threats"
        sub="Detection log"
        right={<Pill>{data?.threats.length ?? 0} logged</Pill>}
      />

      <Panel title="Detection timeline" className="shrink-0">
        <Fill className="h-[190px] xl:h-[clamp(110px,18vh,260px)]">
          {(h) => <ThreatTimeline threats={data?.threats ?? []} height={h} />}
        </Fill>
      </Panel>

      <div className="flex items-center gap-1.5 flex-wrap">
        <Chip label="ALL" active={sev === "ALL"} onClick={() => setSev("ALL")} />
        {SEVERITY_ORDER.map((s) => (
          <Chip
            key={s}
            label={`${s} ${counts[s] ?? 0}`}
            color={severityColor(s)}
            active={sev === s}
            onClick={() => setSev(s)}
          />
        ))}
      </div>

      <Panel fade className="xl:flex-1 xl:min-h-0" bodyClassName="p-0 max-h-[70dvh] xl:max-h-none overflow-y-auto">
        <ThreatList threats={rows} empty="No threats in the log." />
      </Panel>
    </Screen>
  );
}

function Chip({
  label,
  color = "var(--color-ink-dim)",
  active,
  onClick,
}: {
  label: string;
  color?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className="font-mono text-micro uppercase tracking-label tabular-nums px-2.5 min-h-8 rounded-sm border transition-colors"
      style={{
        color: active ? color : "var(--color-ink-mute)",
        borderColor: active ? color : "var(--color-scope-line)",
        background: active ? `color-mix(in oklab, ${color} 22%, transparent)` : "transparent",
        fontWeight: active ? 600 : 400,
      }}
    >
      {label}
    </button>
  );
}
