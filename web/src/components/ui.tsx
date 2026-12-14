/**
 * Shared UI primitives: panels, page headers, metric tiles, pills and badges,
 * buttons, fields and segmented controls. Each carries its own responsive
 * variant so views reflow without per-page overrides.
 * Author: gurvinny
 */
"use client";

import { forwardRef } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCountUp, useFlashOnChange } from "@/hooks/useReactive";
import { useElementSize } from "@/hooks/useElementSize";
import { useScrollFade, type FadeMode } from "@/hooks/useScrollFade";

export function Panel({
  title,
  sub,
  right,
  className,
  bodyClassName,
  fade = false,
  children,
}: {
  title?: string;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** The body scrolls: fade whichever edge still hides content ("bottom": that edge only). */
  fade?: FadeMode;
  /** Retained for older call sites; panels no longer carry an accent edge. */
  accent?: boolean;
  children: React.ReactNode;
}) {
  const bodyRef = useScrollFade<HTMLDivElement>(fade);
  return (
    <section className={cn("panel flex flex-col min-w-0", className)}>
      {title && (
        <header className="flex items-start justify-between gap-3 px-4 pt-4 md:px-[var(--spectre-panel-padding)] md:pt-5">
          <div className="min-w-0">
            <h2 className="panel-head">{title}</h2>
            {sub && <p className="text-ui text-muted mt-0.5">{sub}</p>}
          </div>
          {right && <div className="shrink-0 flex items-center gap-2">{right}</div>}
        </header>
      )}
      <div ref={bodyRef} className={cn("p-4 md:p-[var(--spectre-panel-padding)] flex-1 min-h-0", title && "pt-3 md:pt-4", bodyClassName)}>
        {children}
      </div>
    </section>
  );
}

/** Page title row: display-face title, optional subtitle and actions. */
export function SectionHeader({
  title,
  sub,
  right,
}: {
  /** Retained for older call sites; no longer rendered. */
  index?: string;
  title: string;
  sub?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end gap-x-4 gap-y-3 mb-1">
      <div className="min-w-0 mr-auto">
        <h1 className="font-display text-2xl md:text-title font-semibold tracking-[-0.01em] text-text leading-tight">
          {title}
        </h1>
        {sub && <p className="text-sm text-muted mt-1">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/**
 * Live metric tile. Numeric values tween and the tile flashes on change; pass a
 * preformatted string for non-numeric values.
 */
export function StatTile({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: number | string;
  sub?: React.ReactNode;
  accent?: string;
}) {
  const numeric = typeof value === "number";
  const tween = useCountUp(numeric ? value : 0);
  const flash = useFlashOnChange(value);
  const shown = numeric ? Math.round(tween).toLocaleString() : value;

  return (
    <div className={cn("panel p-4 md:p-[var(--spectre-panel-padding)] flex flex-col gap-2 min-w-0", flash && "flash-accent")}>
      <span className="text-ui font-medium text-muted">{label}</span>
      <span
        className="font-display text-title md:text-kpi font-semibold tabular-nums leading-none text-text"
        style={accent ? { color: accent } : undefined}
      >
        {shown}
      </span>
      {sub && <span className="font-mono text-xs text-muted">{sub}</span>}
    </div>
  );
}

/** Small mono tag; `color` tints text and fill together, so meaning never rides on colour alone. */
export function Pill({
  children,
  color = "var(--spectre-text-muted)",
  filled,
}: {
  children: React.ReactNode;
  color?: string;
  filled?: boolean;
}) {
  return (
    <span
      className="inline-flex items-center gap-1 font-mono text-micro font-medium px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{
        color,
        background: `color-mix(in oklab, ${color} ${filled ? 18 : 10}%, transparent)`,
      }}
    >
      {children}
    </span>
  );
}

const SEVERITY_CLASS: Record<string, string> = {
  critical: "bg-high-soft text-critical",
  high: "bg-high-soft text-high",
  medium: "bg-warning-soft text-warning",
  low: "bg-low-soft text-low",
  info: "bg-field text-info",
};

/** Severity badge: the label is always written out alongside the colour. */
export function SeverityBadge({ severity, className }: { severity: string; className?: string }) {
  const s = severity.toLowerCase();
  return (
    <span
      className={cn(
        "inline-flex items-center justify-center h-6 xl:h-[1.625rem] min-w-12 xl:min-w-16 px-2.5 rounded-md font-mono text-micro font-semibold uppercase tracking-label",
        SEVERITY_CLASS[s] ?? SEVERITY_CLASS.info,
        className,
      )}
    >
      {s === "medium" ? "MED" : s}
    </span>
  );
}

/** Band tag: teal for 2.4 GHz, violet for 5 GHz. */
export function BandTag({ band }: { band: string }) {
  const five = band.startsWith("5");
  return (
    <span className={cn("font-mono text-xs font-medium whitespace-nowrap", five ? "text-band5" : "text-band24")}>
      {band.replace(/ghz/i, "")} GHz
    </span>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-on-primary border-transparent hover:brightness-110",
  secondary: "bg-surface text-text border-line hover:bg-field",
  ghost: "bg-transparent text-muted border-transparent hover:text-text hover:bg-field",
  danger: "bg-surface text-critical border-line hover:bg-high-soft",
};

export const Button = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "md" | "sm" }
>(function Button({ variant = "secondary", size = "md", className, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-[var(--spectre-control-radius)] border text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:pointer-events-none",
        size === "md" ? "min-h-11 md:min-h-10 px-4" : "min-h-9 px-3 text-ui",
        BUTTON_VARIANT[variant],
        className,
      )}
      {...rest}
    />
  );
});

/** Labelled form field wrapper. */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5 min-w-0", className)}>
      <span className="text-ui font-medium text-text">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full min-h-11 md:min-h-10 px-3 rounded-[var(--spectre-control-radius)] border border-line bg-field text-text text-sm font-mono placeholder:text-muted focus:border-primary focus:outline-none";

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className, ...rest }, ref) {
    return <input ref={ref} className={cn(inputClass, className)} {...rest} />;
  },
);

/** "a · b · c" detail line that wraps whole parts. The separator trails each part,
 *  so a wrapped line may end with a dot but never starts with one. Empty parts drop. */
export function MetaLine({ parts, className }: { parts: (string | null | undefined)[]; className?: string }) {
  const shown = parts.filter((p): p is string => Boolean(p));
  return (
    <span className={cn("flex flex-wrap gap-x-1.5", className)}>
      {shown.map((p, i) => (
        <span key={i} className="whitespace-nowrap">
          {p}
          {i < shown.length - 1 && <span aria-hidden="true"> ·</span>}
        </span>
      ))}
    </span>
  );
}

/** Styled single-choice dropdown: the native element for keyboard and screen
 *  readers, drawn like the other fields with its own chevron. */
export function Select<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex min-w-0", className)}>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className={cn(inputClass, "appearance-none pr-9 font-sans text-ui font-medium cursor-pointer")}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <ChevronDown size={14} aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted" />
    </span>
  );
}

/** Single-choice segmented control (scopes, tabs, band filters). */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
}: {
  value: T;
  options: { value: T; label: React.ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn("inline-flex items-center gap-1 p-1 rounded-[var(--spectre-control-radius)] border border-line bg-field", className)}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "min-h-9 md:min-h-8 px-3 rounded-[calc(var(--spectre-control-radius)-2px)] text-ui font-medium whitespace-nowrap transition-colors",
              active ? "bg-surface text-text shadow-sm border border-line" : "text-muted hover:text-text border border-transparent",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-full min-h-32 grid place-items-center text-center">
      <p className="text-sm text-muted max-w-xs leading-relaxed">{children}</p>
    </div>
  );
}

/**
 * One-screen page body. At desktop width (xl) the page fills the viewport under
 * the header and never scrolls; panels share the height and long lists scroll
 * inside their own panel. Below xl the page stacks and scrolls as usual.
 */
export function Screen({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-4 w-full xl:h-[min(calc(100dvh-var(--spectre-desktop-header-height)-2*var(--cc-margin)),var(--stage-h))] xl:min-h-0 xl:gap-[var(--cc-gap)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * Measures the space it is given and hands its height to a fixed-height chart.
 * Give it a fixed height for narrow screens and let it flex at xl.
 */
export function Fill({
  className,
  min = 80,
  children,
}: {
  className?: string;
  min?: number;
  children: (height: number) => React.ReactNode;
}) {
  const [ref, size] = useElementSize<HTMLDivElement>();
  const h = Math.max(min, Math.floor(size.height));
  return (
    <div ref={ref} className={cn("min-h-0 w-full", className)}>
      {size.height > 0 && children(h)}
    </div>
  );
}
