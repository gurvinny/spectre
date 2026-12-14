/** Tiny class-name helper (clsx + tailwind-merge). Author: gurvinny */
import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * The type scale's named sizes and label tracking (globals.css @theme) must be
 * registered, or tailwind-merge reads `text-micro` as a colour and drops it
 * whenever a text colour follows.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ["micro", "ui", "title", "kpi"],
      tracking: ["label"],
    },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
