/**
 * SPECTRE brand artwork. The original lockup and mark SVGs (docs/assets, copied
 * to public/brand) are drawn unaltered; each has a Light and a Dark version and
 * the active theme shows one of them via CSS, so the right art paints before
 * hydration.
 * Author: gurvinny
 */
import { cn } from "@/lib/utils";

/** Full lockup: mark plus wordmark (230 × 64 artwork). `height` in px. */
export function SpectreLockup({ height = 28, className }: { height?: number; className?: string }) {
  const width = Math.round((height * 230) / 64);
  return (
    <span className={cn("inline-flex shrink-0", className)} style={{ height, width }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/spectre-lockup-light.svg" alt="SPECTRE" width={width} height={height} className="brand-light" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/spectre-lockup.svg" alt="SPECTRE" width={width} height={height} className="brand-dark" />
    </span>
  );
}

/** The mark alone (square artwork). */
export function PeakMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={cn("inline-flex shrink-0", className)} style={{ height: size, width: size }} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/spectre-mark-light.svg" alt="" width={size} height={size} className="brand-light" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/spectre-mark.svg" alt="" width={size} height={size} className="brand-dark" />
    </span>
  );
}

/** Lockup sized for the auth and boot screens. */
export function SpectreMark({ size = "md" }: { size?: "sm" | "md" | "lg"; subtitle?: boolean }) {
  const h = size === "lg" ? 44 : size === "sm" ? 24 : 34;
  return <SpectreLockup height={h} />;
}
