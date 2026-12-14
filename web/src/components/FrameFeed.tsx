/**
 * Live frame feed: the raw packet stream as a column grid that fills the panel.
 * Phone shows time, type and one SSID-or-source column. Columns drop by breakpoint (BSSID, then destination, band, channel, RSSI) rather than
 * truncating addresses. Every field is rendered as text, never as markup.
 * Author: gurvinny
 */
"use client";

import type { Frame } from "@/lib/types";
import { frameColor, bandColor, rssiColor, fmtClock } from "@/lib/format";

const HEAD = "sticky top-0 z-[1] bg-surface text-muted font-sans text-micro uppercase tracking-label py-2 border-b border-line";

export function FrameFeed({ frames }: { frames: Frame[] }) {
  if (!frames.length) {
    return (
      <div className="h-full min-h-24 grid place-items-center">
        <p className="font-mono text-xs text-ink-mute armed-dot">
          awaiting frames…
        </p>
      </div>
    );
  }
  return (
    <div className="frame-grid font-mono text-xs leading-relaxed" role="table" aria-label="Captured frames">
      <div className="contents" role="row">
        <span role="columnheader" className={HEAD}>Time</span>
        <span role="columnheader" className={`${HEAD} fg-md`}>Band</span>
        <span role="columnheader" className={`${HEAD} fg-md`}>Ch</span>
        <span role="columnheader" className={HEAD}>Type</span>
        <span role="columnheader" className={`${HEAD} fg-md text-right`}>RSSI</span>
        <span role="columnheader" className={`${HEAD} fg-sm`}>Source</span>
        <span role="columnheader" className={`${HEAD} fg-md`}>Destination</span>
        <span role="columnheader" className={`${HEAD} fg-xl`}>BSSID</span>
        <span role="columnheader" className={`${HEAD} fg-sm`}>SSID</span>
        <span role="columnheader" className={`${HEAD} fg-phone`}>SSID / source</span>
      </div>
      {frames.map((f, i) => (
        <div key={`${f.ts}-${i}`} className="contents frame-row" role="row">
          <span role="cell" className="text-ink-mute">{fmtClock(f.ts)}</span>
          <span role="cell" className="fg-md" style={{ color: bandColor(f.band) }}>{f.band.replace("GHz", "G")}</span>
          <span role="cell" className="fg-md text-ink-mute tabular-nums">{f.ch ?? "—"}</span>
          <span role="cell" className="font-semibold" style={{ color: frameColor(f.type) }}>{f.type}</span>
          <span role="cell" className="fg-md text-right tabular-nums" style={{ color: rssiColor(f.rssi) }}>{f.rssi ?? "—"}</span>
          <span role="cell" className="fg-sm text-ink-dim">{f.src ?? "—"}</span>
          <span role="cell" className="fg-md text-ink-mute">{f.dst ?? "—"}</span>
          <span role="cell" className="fg-xl text-ink-mute">{f.bssid ?? "—"}</span>
          <span role="cell" className="fg-sm text-phosphor-dim truncate min-w-0" title={f.ssid ?? undefined}>{f.ssid ? `"${f.ssid}"` : ""}</span>
          {/* phone: one column carries the SSID, or the source when there is none */}
          <span role="cell" className={`fg-phone truncate min-w-0 ${f.ssid ? "text-phosphor-dim" : "text-ink-dim"}`} title={f.ssid ?? f.src ?? undefined}>
            {f.ssid ? `"${f.ssid}"` : (f.src ?? "—")}
          </span>
        </div>
      ))}
    </div>
  );
}
