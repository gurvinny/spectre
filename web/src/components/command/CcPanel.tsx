/**
 * A Command Center panel: titled head with an optional sub line and controls,
 * and a body that fills the grid cell. Author: gurvinny
 */
import { cn } from "@/lib/utils";

export function CcPanel({
  title, sub, right, className, children, labelledBy,
}: {
  title: string;
  sub?: React.ReactNode;
  right?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
  labelledBy: string;
}) {
  return (
    <section aria-labelledby={labelledBy} className={cn("panel flex flex-col min-w-0 min-h-0 p-4 xl:p-[var(--cc-pad)]", className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 mb-3 xl:mb-[calc(var(--cc-pad)*0.6)]">
        <div className="min-w-0">
          <h2 id={labelledBy} className="font-display font-semibold tracking-[-0.005em] text-text text-base leading-tight">
            {title}
          </h2>
          {sub && <p className="text-ui text-muted mt-0.5 truncate">{sub}</p>}
        </div>
        {right && <div className="shrink-0 flex items-center gap-2">{right}</div>}
      </header>
      <div className="flex-1 min-h-0 flex flex-col">{children}</div>
    </section>
  );
}
