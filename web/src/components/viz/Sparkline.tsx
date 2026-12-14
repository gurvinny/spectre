/**
 * Small trend line with a soft area fill. Stretches to its box; the stroke
 * stays one pixel wide at any size.
 */
export function Sparkline({ values, color = "var(--spectre-primary)", className, label }: {
  values: number[];
  color?: string;
  className?: string;
  /** Accessible description of what the line shows. */
  label: string;
}) {
  const W = 100;
  const H = 32;
  if (values.length < 2) {
    return (
      <div className={className} role="img" aria-label={`${label}: collecting`}>
        <div className="h-full grid place-items-center text-xs text-muted">collecting</div>
      </div>
    );
  }
  const max = Math.max(...values, 1);
  const step = W / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(2)},${(H - 2 - (v / max) * (H - 4)).toFixed(2)}`);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} role="img" aria-label={label}>
      <polygon points={`0,${H} ${pts.join(" ")} ${W},${H}`} fill={color} fillOpacity={0.12} />
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={1.5}
        vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
