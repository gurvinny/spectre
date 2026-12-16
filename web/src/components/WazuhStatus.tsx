/**
 * Wazuh forwarding details: the top-bar tooltip and the Settings status row
 * show the same facts. UDP has no receipt, so neither ever says "delivered".
 * Author: gurvinny
 */
"use client";

import type { WazuhStatus } from "@/lib/types";
import { WAZUH_WORD, offText, wazuhRows, type WazuhView } from "@/lib/wazuh";
import { cn } from "@/lib/utils";

export const WAZUH_NOTE = "Shows that SPECTRE is sending. Delivery to Wazuh is not confirmed.";
const UNKNOWN_NOTE = "Unknown while the link is down";

/** Solid dot colour per view; the capsule tints its half to match. */
export const WAZUH_DOT: Record<WazuhView, string> = {
  ok: "bg-primary", stale: "bg-warning", error: "bg-critical",
  off: "bg-muted", waiting: "bg-muted", unknown: "bg-muted",
};

function Facts({ view, status, className }: { view: WazuhView; status: WazuhStatus | null | undefined; className?: string }) {
  if (view === "unknown" || !status) return <span className={cn("block text-muted", className)}>{UNKNOWN_NOTE}</span>;
  if (view === "off") return <span className={cn("block text-muted", className)}>{offText(status.reason)}</span>;
  return (
    <span className={cn("grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono", className)}>
      {wazuhRows(status).map((r) => (
        <span key={r.label} className="contents">
          <span className="text-muted">{r.label}</span>
          <span className={cn("break-words", r.alert && "text-critical")}>{r.value}</span>
        </span>
      ))}
    </span>
  );
}

/** The popover under the capsule's Wazuh half (desktop hover and keyboard focus). */
export function WazuhTooltip({ view, status }: { view: WazuhView; status: WazuhStatus | null | undefined }) {
  return (
    <span
      role="tooltip"
      data-testid="wazuh-tooltip"
      className="hidden group-hover:block group-focus-visible:block absolute right-0 top-full mt-2 z-40 w-72 rounded-[var(--spectre-control-radius)] border border-line bg-[var(--spectre-surface)] px-3 py-2.5 text-xs text-text shadow-lg font-sans font-normal text-left whitespace-normal"
    >
      <span className="flex items-center gap-2 font-medium">
        <span className={cn("w-2 h-2 rounded-full", WAZUH_DOT[view])} aria-hidden="true" />
        Wazuh forwarding: {WAZUH_WORD[view].toLowerCase()}
      </span>
      <Facts view={view} status={status} className="mt-1.5" />
      <span className="block mt-2 pt-2 border-t border-line text-muted">{WAZUH_NOTE}</span>
    </span>
  );
}

/** The live status line at the top of Settings > Wazuh forwarding. */
export function WazuhStatusRow({ view, status, dirty }: { view: WazuhView; status: WazuhStatus | null | undefined; dirty: boolean }) {
  return (
    <div data-testid="wazuh-status" className="settings-row flex flex-col gap-1.5 text-xs" aria-live="polite">
      <span className="flex items-center gap-2 text-sm text-text">
        <span className={cn("w-2 h-2 rounded-full", WAZUH_DOT[view])} aria-hidden="true" />
        Status: {WAZUH_WORD[view]}
        {dirty && <span className="text-xs text-muted">· Status is for the saved settings</span>}
      </span>
      <Facts view={view} status={status} />
      <span className="text-muted">{WAZUH_NOTE}</span>
    </div>
  );
}
