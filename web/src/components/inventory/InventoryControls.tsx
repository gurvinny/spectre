/**
 * Inventory search, sort and filters. The search box fills the row and takes a
 * pasted MAC list; one "Sort & filter" button opens a popover (a bottom sheet on
 * phones) and carries a badge with the number of non-default choices, each of
 * which also shows as a removable chip.
 * Author: gurvinny
 */
"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Search, SlidersHorizontal, X } from "lucide-react";
import { Segmented } from "@/components/ui";
import {
  DEFAULT_INV, FILTER_TRIGGER_TEXT, ROLES, activeFilterCount, filterTriggerLabel, pasteAsLine, type Band, type InvState, type Role, type Sort, type Tab,
} from "@/lib/inventoryQuery";

const SORT_LABEL: Record<Sort, string> = {
  recent: "Last seen",
  rssi_desc: "Strongest signal",
  rssi_asc: "Weakest signal",
  beacons: "Most beacons",
};

const ROLE_LABEL: Record<Role, string> = {
  clients: "Clients",
  client: "Clients only",
  ap: "APs only",
  both: "AP + client",
  all: "All",
};

const BANDS: { value: Band; label: string }[] = [
  { value: "all", label: "All bands" },
  { value: "2.4", label: "2.4 GHz" },
  { value: "5", label: "5 GHz" },
];

export const PLACEHOLDER: Record<Tab, string> = {
  aps: "Filter by BSSID or SSID, or paste a list of MACs",
  devices: "Filter by MAC or SSID, or paste a list of MACs",
};

function sortsFor(tab: Tab): Sort[] {
  return tab === "aps" ? ["recent", "rssi_desc", "rssi_asc", "beacons"] : ["recent", "rssi_desc", "rssi_asc"];
}

export function InventoryControls({
  state,
  set,
  q,
  onQ,
  summary,
}: {
  state: InvState;
  set: (patch: Partial<InvState>) => void;
  /** The live input value (the URL's `q` follows it after a debounce). */
  q: string;
  onQ: (q: string) => void;
  summary: React.ReactNode;
}) {
  const tab = state.tab;
  const flagKey = tab === "aps" ? "trusted" : "muted";
  const flagOn = tab === "aps" ? state.trusted : state.muted;
  const flagLabel = tab === "aps" ? "Trusted only" : "Muted only";
  const active = activeFilterCount(state);
  const reset = () =>
    set({
      sort: "recent", band: "all", [flagKey]: false,
      ...(tab === "devices" ? { role: DEFAULT_INV.role } : { hideInferred: false }),
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {summary}
        <div className="w-full sm:w-auto sm:flex-1 sm:min-w-0 flex items-center justify-end gap-2">
          <ListSearch value={q} onChange={onQ} placeholder={PLACEHOLDER[tab]} />
          <SortFilterButton
            tab={tab}
            state={state}
            set={set}
            active={active}
            flagOn={flagOn}
            flagLabel={flagLabel}
            onFlag={(on) => set({ [flagKey]: on })}
            reset={reset}
          />
        </div>
      </div>
      {active > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Active sort and filters">
          {state.sort !== "recent" && (
            <RemovableChip label={SORT_LABEL[state.sort]} onRemove={() => set({ sort: "recent" })} />
          )}
          {state.band !== "all" && (
            <RemovableChip label={`${state.band} GHz`} onRemove={() => set({ band: "all" })} />
          )}
          {flagOn && <RemovableChip label={tab === "aps" ? "Trusted" : "Muted"} onRemove={() => set({ [flagKey]: false })} />}
          {tab === "aps" && state.hideInferred && (
            <RemovableChip label="Hide inferred" onRemove={() => set({ hideInferred: false })} />
          )}
        </div>
      )}
    </div>
  );
}

function ListSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex-1 min-w-0 sm:min-w-72 sm:max-w-[40rem] flex items-center gap-2 bg-scope-panel border border-scope-line rounded-sm px-2.5 min-h-9">
      <Search size={13} className="text-ink-mute shrink-0" aria-hidden="true" />
      <input
        value={value}
        aria-label={placeholder}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const line = pasteAsLine(e.clipboardData.getData("text"));
          if (line === null) return;
          e.preventDefault();
          const el = e.currentTarget;
          const start = el.selectionStart ?? el.value.length;
          const end = el.selectionEnd ?? el.value.length;
          onChange(el.value.slice(0, start) + line + el.value.slice(end));
        }}
        className="flex-1 min-w-0 bg-transparent font-mono text-xs text-ink focus:outline-none"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange("")}
          className="shrink-0 h-7 w-7 -mr-1.5 inline-grid place-items-center text-ink-mute hover:text-text"
        >
          <X size={13} aria-hidden="true" />
        </button>
      )}
    </label>
  );
}

function usePhone(): boolean {
  const [phone, setPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

function SortFilterButton({
  tab,
  state,
  set,
  active,
  flagOn,
  flagLabel,
  onFlag,
  reset,
}: {
  tab: Tab;
  state: InvState;
  set: (patch: Partial<InvState>) => void;
  active: number;
  flagOn: boolean;
  flagLabel: string;
  onFlag: (on: boolean) => void;
  reset: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Desktop popover: room between the trigger and the viewport bottom, so a short
  // screen scrolls the popover instead of the page.
  const [popMax, setPopMax] = useState<number | undefined>(undefined);
  const phone = usePhone();
  const wrap = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !sheet.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open || phone) return;
    const fit = () => {
      const bottom = trigger.current?.getBoundingClientRect().bottom ?? 0;
      setPopMax(Math.max(160, window.innerHeight - bottom - 16));
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open, phone]);

  // The phone sheet is modal: focus moves in on open and Tab / Shift+Tab wrap inside it.
  useEffect(() => {
    if (!open || !phone) return;
    const el = sheet.current;
    if (!el) return;
    const stops = () =>
      Array.from(el.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])")).filter(
        (n) => !(n instanceof HTMLInputElement && n.type === "radio" && !n.checked),
      );
    (el.querySelector<HTMLElement>("input[type=radio]:checked") ?? stops()[0])?.focus();
    let last: Element | null = document.activeElement;
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as Element;
      // Closing hands focus back to the trigger; let it.
      if (trigger.current?.contains(t)) return;
      if (el.contains(t)) {
        last = t;
        return;
      }
      // Focus left the sheet: wrap to the far end, in the direction it was going.
      const s = stops();
      (last === s[s.length - 1] ? s[0] : s[s.length - 1])?.focus();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const s = stops();
      const edge = e.shiftKey ? s[0] : s[s.length - 1];
      if (document.activeElement === edge) {
        e.preventDefault();
        (e.shiftKey ? s[s.length - 1] : s[0])?.focus();
      }
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, phone]);

  // Separate radio group names for the popover and the sheet, so the two never share a group.
  const panel = (where: "pop" | "sheet") => (
    <>
      <fieldset className="flex flex-col gap-0.5">
        <legend className="text-xs font-medium text-muted mb-1">Sort by</legend>
        {sortsFor(tab).map((s) => (
          <label key={s} className="flex items-center gap-2 min-h-11 sm:min-h-9 text-ui cursor-pointer">
            <input
              type="radio"
              name={`${id}-sort-${where}`}
              checked={state.sort === s}
              onChange={() => set({ sort: s })}
              className="accent-[var(--color-primary)]"
            />
            {SORT_LABEL[s]}
          </label>
        ))}
      </fieldset>
      {tab === "devices" && (
        <fieldset className="flex flex-col gap-0.5">
          <legend className="text-xs font-medium text-muted mb-1">Show</legend>
          {ROLES.map((r) => (
            <label key={r} className="flex items-center gap-2 min-h-11 sm:min-h-9 text-ui cursor-pointer">
              <input
                type="radio"
                name={`${id}-role-${where}`}
                checked={state.role === r}
                onChange={() => set({ role: r })}
                className="accent-[var(--color-primary)]"
              />
              {ROLE_LABEL[r]}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-col gap-1">
        <span className="text-xs font-medium text-muted">Band</span>
        <Segmented label="Band" value={state.band} options={BANDS} onChange={(band) => set({ band })} />
      </div>
      {/* The checkboxes sit together, as the role options do. */}
      <div className="flex flex-col">
        <label className="flex items-center gap-2 min-h-11 sm:min-h-9 text-ui cursor-pointer">
          <input type="checkbox" checked={flagOn} onChange={(e) => onFlag(e.target.checked)} className="accent-[var(--color-primary)]" />
          {flagLabel}
        </label>
        {tab === "aps" && (
          <label className="flex items-center gap-2 min-h-11 sm:min-h-9 text-ui cursor-pointer">
            <input
              type="checkbox"
              checked={state.hideInferred}
              onChange={(e) => set({ hideInferred: e.target.checked })}
              className="accent-[var(--color-primary)]"
            />
            Hide inferred
          </label>
        )}
      </div>
      <div className="flex items-center justify-between pt-1 border-t border-line">
        <button type="button" onClick={reset} className="text-ui text-muted hover:text-text min-h-11 sm:min-h-9 px-3 -ml-3">
          Reset
        </button>
        <button type="button" onClick={() => close(true)} className="text-ui font-medium text-primary min-h-11 sm:min-h-9 px-3 -mr-3">
          Done
        </button>
      </div>
    </>
  );

  return (
    <div className="relative shrink-0" ref={wrap}>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={filterTriggerLabel(active)}
        title={active > 0 ? `${active} active` : undefined}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center justify-center gap-1.5 min-h-11 min-w-11 sm:min-h-9 sm:min-w-0 px-3 rounded-[var(--spectre-control-radius)] border border-line text-ui font-medium text-muted hover:text-text hover:bg-field whitespace-nowrap focus-visible:outline-2 focus-visible:outline-primary"
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span className="max-sm:sr-only">{FILTER_TRIGGER_TEXT}</span>
        {active > 0 && (
          <span aria-hidden="true" className="ml-0.5 min-w-5 h-5 px-1 rounded-full bg-primary text-[11px] leading-5 text-center text-white">
            {active}
          </span>
        )}
      </button>
      {open && !phone && (
        <div
          role="dialog"
          aria-label="Sort and filter"
          style={{ maxHeight: popMax }}
          className="z-50 absolute right-0 top-full mt-2 w-72 overflow-y-auto overscroll-contain rounded-lg border border-line bg-surface shadow-xl p-4 flex flex-col gap-4"
        >
          {panel("pop")}
        </div>
      )}
      {open &&
        phone &&
        // Portalled: the .page-enter wrapper keeps a transform after its animation, which
        // would make it the containing block for position: fixed and drop the sheet under the tab bar.
        createPortal(
          <>
            <div className="fixed inset-0 z-[60] bg-black/50" aria-hidden="true" onMouseDown={() => close(true)} />
            <div
              ref={sheet}
              role="dialog"
              aria-modal="true"
              aria-label="Sort and filter"
              className="fixed inset-x-0 bottom-0 z-[61] max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain rounded-t-xl border-t border-line bg-surface shadow-xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col gap-4"
            >
              {panel("sheet")}
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

function RemovableChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 h-11 sm:h-7 pl-3 sm:pl-2.5 pr-0 sm:pr-1 rounded-full border border-primary/40 bg-primary-soft text-primary text-xs font-medium">
      <Check size={12} aria-hidden="true" />
      {label}
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onClick={onRemove}
        className="h-11 w-11 sm:h-6 sm:w-6 inline-grid place-items-center rounded-full hover:bg-primary/15 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <X size={12} aria-hidden="true" />
      </button>
    </span>
  );
}
