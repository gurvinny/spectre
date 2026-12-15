/**
 * Recent activity: what fills the Command Center's queue slot when nothing is
 * detected in the window. Cleared detections, new access points and new
 * devices, newest first, in the queue's row style. Author: gurvinny
 */
"use client";

import Link from "next/link";
import { ArrowUpRight, History, Radio, Smartphone } from "lucide-react";
import { CcPanel } from "@/components/command/CcPanel";
import { useFit } from "@/hooks/useFit";
import type { ActivityKind, ActivityRow } from "@/lib/ccActivity";
import { fmtClock, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND: Record<ActivityKind, { label: string; Icon: typeof History; tone: string }> = {
  cleared: { label: "Cleared", Icon: History, tone: "text-muted" },
  ap: { label: "New AP", Icon: Radio, tone: "text-band5" },
  device: { label: "New device", Icon: Smartphone, tone: "text-band24" },
  random: { label: "New devices", Icon: Smartphone, tone: "text-band24" },
};

const th = "text-left text-xs font-medium text-muted px-2 first:pl-2.5 last:pr-0 pb-2 whitespace-nowrap";

function Event({ kind }: { kind: ActivityKind }) {
  const { label, Icon, tone } = KIND[kind];
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-ui font-medium whitespace-nowrap", tone)}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </span>
  );
}

export function RecentActivity({
  rows, rowH, desktop, tablet, className,
}: {
  rows: ActivityRow[];
  rowH: number;
  desktop: boolean;
  tablet: boolean;
  className?: string;
}) {
  const [ref, fit, fillH] = useFit(rowH, 28, desktop, tablet ? 6 : 4);
  const shown = rows.slice(0, Math.max(1, fit));
  return (
    <CcPanel
      title="Recent activity"
      labelledBy="cc-activity"
      sub="No open detections · what changed recently"
      right={
        <Link
          href="/threats"
          className="inline-flex items-center gap-1.5 h-[var(--cc-control)] px-2 rounded-[var(--spectre-control-radius)] text-ui font-medium text-primary hover:bg-field focus-visible:outline-2 focus-visible:outline-primary"
        >
          View all
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      }
      className={className}
    >
      <div ref={ref} className="xl:flex-1 xl:min-h-0 overflow-hidden">
        {!rows.length ? (
          <p className="text-sm text-muted py-6">Nothing new in the last 24 hours.</p>
        ) : desktop || tablet ? (
          <table className="w-full table-fixed border-collapse">
            <colgroup>
              <col className="w-[5.5rem]" />
              <col className="w-[8.5rem]" />
              <col />
              <col className="w-[42%] max-2xl:w-0" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={th}>Time</th>
                <th scope="col" className={th}>Event</th>
                <th scope="col" className={th}>What</th>
                <th scope="col" className={cn(th, "max-2xl:hidden")}>Detail</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.key} style={{ height: desktop ? fillH : 44 }} className="border-t border-line">
                  <td className="pl-2.5 pr-2 font-mono text-xs text-muted tabular-nums">{fmtClock(r.ts)}</td>
                  <td className="px-2"><Event kind={r.kind} /></td>
                  <td className={cn("px-2 truncate text-sm", r.kind === "cleared" ? "text-muted" : "text-text font-medium")}>
                    {r.title}
                  </td>
                  <td className="pl-2 font-mono text-xs text-muted truncate max-2xl:hidden">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <ul className="flex flex-col">
            {shown.map((r) => (
              <li key={r.key} className="border-t border-line first:border-t-0 min-h-14 py-2.5 flex items-start gap-3">
                <span className="min-w-0 flex-1">
                  <Event kind={r.kind} />
                  <span className={cn("block text-sm truncate", r.kind === "cleared" ? "text-muted" : "text-text font-semibold")}>
                    {r.title}
                  </span>
                  <span className="block font-mono text-micro text-muted truncate">{r.detail}</span>
                </span>
                <span className="font-mono text-micro text-muted shrink-0 mt-0.5 tabular-nums">{timeAgo(r.ts)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </CcPanel>
  );
}
