/**
 * All clear: what the Command Center shows in the selected-detection slot when
 * nothing is detected in the window. At short desktop heights it keeps three
 * rows and moves its action into the head so nothing clips. Author: gurvinny
 */
import Link from "next/link";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { detectionId } from "@/lib/commandCenter";
import type { AirspaceStatus } from "@/lib/ccActivity";
import { cn } from "@/lib/utils";

export function AllClearCard({ status, knownAps, className }: { status: AirspaceStatus; knownAps: number; className?: string }) {
  const last = status.last;
  const rows: [string, string][] = [
    ["Last detection", last ? [detectionId(last.id), last.title].filter(Boolean).join(" ") : "none"],
    ["Quiet for", status.quietFor],
    ["New devices (1 h)", `${status.newDevices1h}${status.devicesCapped ? "+" : ""}`],
    ["New APs (1 h)", String(status.newAps1h)],
    ["Trusted APs", String(knownAps)],
  ];
  return (
    <section
      aria-labelledby="cc-airspace"
      className={cn("panel flex flex-col min-w-0 min-h-0 p-4 xl:p-[var(--cc-pad)]", className)}
    >
      <header className="flex items-center gap-3 mb-3 xl:mb-[calc(var(--cc-pad)*0.6)]">
        <span className="grid place-items-center size-9 rounded-full bg-primary-soft text-primary shrink-0">
          <ShieldCheck size={18} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="cc-airspace" className="font-display font-semibold tracking-[-0.005em] text-text text-base leading-tight">
            All clear
          </h2>
          <p className="text-ui text-muted mt-0.5 truncate">No open detections</p>
        </div>
        <Link
          href="/inventory"
          className={cn("hidden items-center gap-1.5 h-[var(--cc-control)] px-2 rounded-[var(--spectre-control-radius)] text-ui font-medium text-primary hover:bg-field focus-visible:outline-2 focus-visible:outline-primary", "xl:[@media(max-height:800px)]:inline-flex")}
        >
          New devices
          <ArrowUpRight size={14} aria-hidden="true" />
        </Link>
      </header>
      <dl className="text-ui">
        {rows.map(([k, v], i) => (
          <div
            key={k}
            className={cn("grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] items-center gap-3 border-t border-line", i >= 3 && "xl:[@media(max-height:800px)]:hidden")}
            style={{ minHeight: "var(--cc-kv, 2.5rem)" }}
          >
            <dt className="text-muted">{k}</dt>
            <dd className="text-text truncate text-right" title={v}>{v}</dd>
          </div>
        ))}
      </dl>
      <div className={cn("mt-auto pt-3 xl:pt-[calc(var(--cc-pad)*0.6)]", "xl:[@media(max-height:800px)]:hidden")}>
        <Link
          href="/inventory"
          className="flex items-center justify-center gap-2 w-full h-11 xl:h-[var(--cc-button)] rounded-[var(--spectre-control-radius)] border border-line text-text text-sm font-semibold hover:bg-field focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          Review new devices
          <ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
