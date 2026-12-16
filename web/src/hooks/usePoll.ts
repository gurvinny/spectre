/**
 * Simple polling hook for REST endpoints (devices, APs, threat history…).
 * Replies apply in order and only for the current path: when the path changes
 * (a new search or filter), a slow reply for the old path can no longer land
 * after it, and on a slow link same-path replies still land (see sequencer.ts).
 * Author: gurvinny
 */
"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { api, ApiError } from "@/lib/api";
import { createSequencer } from "@/lib/sequencer";

export function usePoll<T>(path: string, intervalMs = 5000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  const seq = useRef(createSequencer());

  const refresh = useCallback(async () => {
    const n = seq.current.next();
    try {
      const res = await api.get<T>(path);
      if (mounted.current && seq.current.accept(n)) {
        setData(res);
        setError(null);
        setLoading(false);
      }
    } catch (e) {
      if (mounted.current && seq.current.accept(n)) {
        if (e instanceof ApiError) setError(e);
        setLoading(false);
      }
    }
  }, [path]);

  useEffect(() => {
    mounted.current = true;
    seq.current.newPath();
    refresh();
    const id = setInterval(refresh, intervalMs);
    return () => {
      mounted.current = false;
      clearInterval(id);
    };
  }, [refresh, intervalMs]);

  return { data, error, loading, refresh };
}
