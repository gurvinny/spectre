/**
 * Spectrum — the immersive signal-processing view: analyzer, spectrogram waterfall,
 * PPI radar, throughput scope and frame-type mix. Author: gurvinny
 */
"use client";

import { useMemo } from "react";
import type { EChartsCoreOption } from "echarts";
import { useLive } from "@/components/LiveProvider";
import { usePoll } from "@/hooks/usePoll";
import { SpectrumAnalyzer } from "@/components/viz/SpectrumAnalyzer";
import { Waterfall } from "@/components/viz/Waterfall";
import { RadarPPI } from "@/components/viz/RadarPPI";
import { ThroughputScope } from "@/components/viz/ThroughputScope";
import { Chart } from "@/components/viz/Chart";
import { axisStyle, chartBase } from "@/lib/echartsTheme";
import { Fill, Panel, Pill, Screen, SectionHeader } from "@/components/ui";
import { channelsFromFrames } from "@/lib/format";
import type { AccessPoint, Device } from "@/lib/types";

interface Summary {
  ts: number;
  fps: number;
}

export default function SpectrumPage() {
  const { overview, frames, threats } = useLive();
  const liveChannels = useMemo(() => channelsFromFrames(frames), [frames]);
  const { data: sum } = usePoll<{ summaries: Summary[] }>("/api/summaries?limit=120", 15000);
  const { data: apData } = usePoll<{ access_points: AccessPoint[] }>("/api/access-points", 6000);
  const { data: devData } = usePoll<{ devices: Device[] }>("/api/devices", 8000);

  const threatIds = useMemo(() => {
    const s = new Set<string>();
    for (const t of threats.slice(0, 60)) {
      if (t.bssid) s.add(t.bssid.toUpperCase());
      if (t.src) s.add(t.src.toUpperCase());
    }
    return s;
  }, [threats]);

  const frameTypes = useMemo(
    () =>
      Object.entries(overview?.frame_types ?? {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 9),
    [overview],
  );

  const typeBar = (p: Parameters<typeof chartBase>[0]): EChartsCoreOption => ({
    ...chartBase(p),
    grid: { top: 8, right: 16, bottom: 8, left: 8, containLabel: true },
    xAxis: { type: "value", ...axisStyle(p), splitLine: { lineStyle: { color: p.grid } } },
    yAxis: {
      type: "category",
      inverse: true,
      data: frameTypes.map(([t]) => t),
      ...axisStyle(p),
      splitLine: { show: false },
    },
    series: [
      {
        type: "bar",
        data: frameTypes.map(([, n]) => n),
        barWidth: "58%",
        itemStyle: { color: p.phosphor, borderRadius: [0, 3, 3, 0] },
      },
    ],
  });

  return (
    <Screen>
      <SectionHeader
        title="Spectrum"
        sub="Live signal processing"
        right={<Pill color="var(--color-phosphor)">{overview?.fps.toFixed(0) ?? 0} fps</Pill>}
      />

      {/* Two rows that share the height evenly: analyzer + frame mix, then
          waterfall + radar + throughput. Every chart keeps a usable height. */}
      <div className="flex flex-col gap-4 xl:flex-1 xl:min-h-0 xl:grid xl:grid-cols-12 xl:grid-rows-[minmax(0,1fr)_minmax(0,1.15fr)] xl:gap-[var(--cc-gap)]">
        <Panel title="Spectrum analyzer" sub="Utilization and peak hold by channel" className="xl:col-span-8 xl:min-h-0">
          <Fill className="h-[210px] xl:h-full">
            {(h) => (
              <SpectrumAnalyzer
                channels={Object.keys(liveChannels).length ? liveChannels : overview?.channels ?? {}}
                height={h}
              />
            )}
          </Fill>
        </Panel>

        <Panel title="Frame types" sub="Recent mix" className="xl:col-span-4 xl:min-h-0">
          <Fill className="h-[220px] xl:h-full">
            {(h) =>
              frameTypes.length ? (
                <Chart build={typeBar} deps={[frameTypes]} style={{ height: h }} />
              ) : (
                <div style={{ height: h }} className="grid place-items-center font-mono text-xs text-ink-mute">
                  awaiting frames…
                </div>
              )
            }
          </Fill>
        </Panel>
        <Panel
          title="Spectrogram waterfall"
          className="xl:col-span-5 xl:min-h-0"
          right={<span className="font-mono text-[0.62rem] text-ink-mute">time ↓ · channel →</span>}
        >
          <Fill className="h-[360px] xl:h-full">{(h) => <Waterfall frames={frames} height={h} />}</Fill>
        </Panel>

        <Panel
          title="Threat radar"
          className="xl:col-span-3 xl:min-h-0"
          right={<Pill color="var(--color-alert)">{threatIds.size} flagged</Pill>}
        >
          <Fill className="h-[360px] xl:h-full">
            {(h) => (
              <RadarPPI
                aps={apData?.access_points ?? []}
                devices={devData?.devices ?? []}
                frames={frames}
                threatIds={threatIds}
                height={h}
              />
            )}
          </Fill>
        </Panel>

        <Panel title="Throughput" sub="Frames per second" className="xl:col-span-4 xl:min-h-0">
          <Fill className="h-[220px] xl:h-full">
            {(h) => (
              <ThroughputScope
                data={(sum?.summaries ?? []).map((s) => ({ ts: s.ts, fps: s.fps }))}
                height={h}
              />
            )}
          </Fill>
        </Panel>
      </div>
    </Screen>
  );
}
