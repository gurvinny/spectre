/**
 * Threat timeline tooltip. ECharts renders tooltip strings as HTML, and a
 * threat's title and rule can carry sensor strings (SSIDs) that anyone in radio
 * range chooses, so every field is escaped before it meets markup.
 */
import { escapeHtml } from "@/lib/escape";
import type { Threat } from "@/lib/types";

export function threatTooltipHtml(t: Pick<Threat, "title" | "severity" | "rule">, clock: string): string {
  return `<b>${escapeHtml(t.title)}</b><br/>${escapeHtml(t.severity.toUpperCase())} · ${escapeHtml(t.rule)}<br/>${escapeHtml(clock)}`;
}
