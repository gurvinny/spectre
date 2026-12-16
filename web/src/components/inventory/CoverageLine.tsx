/**
 * "N of M matched" for a pasted MAC list, the MACs not found, and a link to the
 * other tab for MACs that are there instead (an AP BSSID pasted on Devices).
 * Author: gurvinny
 */
"use client";

import { coverageText, otherTabText, type Tab } from "@/lib/inventoryQuery";
import type { InventoryCoverage } from "@/lib/types";

export function CoverageLine({
  coverage,
  filtersActive,
  otherTab,
  onOtherTab,
}: {
  coverage: InventoryCoverage | null;
  filtersActive: boolean;
  otherTab: Tab;
  onOtherTab: () => void;
}) {
  if (!coverage) return null;
  const allHit = coverage.missing.length === 0;
  return (
    <p role="status" data-testid="inventory-coverage" className="font-mono text-xs flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className={allHit ? "text-phosphor" : "text-rf-amber"}>{coverageText(coverage, filtersActive)}</span>
      {coverage.other_tab.length > 0 && (
        <button
          type="button"
          onClick={onOtherTab}
          className="text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary min-h-11 sm:min-h-0"
        >
          {otherTabText(coverage.other_tab.length, otherTab)}
        </button>
      )}
    </p>
  );
}
