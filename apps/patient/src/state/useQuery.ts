import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

interface QueryState<T> {
  data: T | null;
  error: unknown;
  loading: boolean;
  refreshing: boolean;
  reload: () => Promise<void>;
  refresh: () => Promise<void>;
  setData: (fn: (d: T | null) => T | null) => void;
}

/**
 * Loads data and keeps the last good result while refetching (no flash of empty UI).
 * - Ignores responses that arrive after unmount, or after a newer request started.
 * - `refetchOnFocus` quietly refreshes when the user returns to the screen (stale data stays visible meanwhile).
 */
export function useQuery<T>(fn: () => Promise<T>, deps: unknown[] = [], opts: { refetchOnFocus?: boolean; enabled?: boolean } = {}): QueryState<T> {
  const [data, setDataState] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(opts.enabled !== false);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);
  const mounted = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const hasData = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const run = useCallback(async (mode: 'initial' | 'refresh' | 'silent') => {
    const id = ++seq.current;
    if (mode === 'initial') setLoading(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const r = await fnRef.current();
      if (!mounted.current || id !== seq.current) return;
      hasData.current = true;
      setDataState(r);
      setError(null);
    } catch (e) {
      if (!mounted.current || id !== seq.current) return;
      // A failed silent refetch must not replace good data with an error screen.
      if (mode !== 'silent' || !hasData.current) setError(e);
    } finally {
      if (mounted.current && id === seq.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (opts.enabled === false) return;
    hasData.current = false;
    setDataState(null);
    run('initial');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, opts.enabled]);

  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) { first.current = false; return; }
      if (opts.refetchOnFocus && opts.enabled !== false) run('silent');
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [opts.refetchOnFocus, opts.enabled]),
  );

  return {
    data, error, loading, refreshing,
    reload: () => run('initial'),
    refresh: () => run('refresh'),
    setData: (f) => setDataState((d) => f(d)),
  };
}
