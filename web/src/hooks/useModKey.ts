/**
 * The search shortcut's modifier label for this browser: "Ctrl" until the
 * platform is known after mount (also the server render), "⌘" only on Apple.
 */
"use client";

import { useEffect, useState } from "react";
import { modKeyLabel } from "@/lib/platform";

export function useModKey(): "⌘" | "Ctrl" {
  const [label, setLabel] = useState<"⌘" | "Ctrl">("Ctrl");
  useEffect(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    setLabel(modKeyLabel({
      uaDataPlatform: nav.userAgentData?.platform,
      platform: nav.platform,
      userAgent: nav.userAgent,
    }));
  }, []);
  return label;
}
