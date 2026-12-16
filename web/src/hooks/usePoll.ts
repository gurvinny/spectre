/**
 * Simple polling hook for REST endpoints (devices, APs, threat history…).
 * Only the newest request's response is applied: when the path changes (a new
 * search or filter), a slow reply for the old path can no longer land after it.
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
    const live = () => mounted.current && seq.current.isLatest(n);
    try {
      const res = await api.get<T>(path);
      if (live()) {
        setData(res);
        setError(null);
      }
    } catch (e) {
      if (live() && e instanceof ApiError) setError(e);
    } finally {
      if (live()) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const id = setInterval(refresh, intervalMs);
    return () => {
      mounted.current = false;
      clearInterval(id);
    };
  }, [refresh, intervalMs]);

  return { data, error, loading, refresh };
}
