/**
 * One-button theme switch. The label names the theme it switches TO.
 * Author: gurvinny
 */
"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/ThemeProvider";
import { THEMES, otherTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export function ThemeSwitcher({
  className,
  iconOnly = false,
  iconSize = 16,
}: {
  className?: string;
  iconOnly?: boolean;
  iconSize?: number;
}) {
  const { theme, setTheme } = useTheme();
  const next = otherTheme(theme);
  const label = THEMES.find((t) => t.id === next)!.label;
  const Icon = next === "dark" ? Moon : Sun;
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${label} theme`}
      title={`Switch to ${label} theme`}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-[var(--spectre-control-radius)] border-2 border-line bg-chrome text-text text-[0.8125rem] font-medium hover:bg-field transition-colors",
        iconOnly ? "h-11 w-11" : "h-10 px-3.5",
        className,
      )}
    >
      <Icon size={iconSize} strokeWidth={2.5} aria-hidden="true" />
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}
