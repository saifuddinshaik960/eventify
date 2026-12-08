import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

/**
 * Fetches an API path with abort-safe silent background polling.
 */
export function usePollingFetch(path, { intervalMs = 8000, initialValue = [] } = {}) {
  const [data, setData] = useState(initialValue);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);

  const runFetch = useCallback(
    (silent, signal) => {
      if (!silent) setLoading(true);
      setError('');
      return api(path, { signal })
        .then((res) => {
          if (mountedRef.current && !signal?.aborted) setData(res);
        })
        .catch((err) => {
          if (mountedRef.current && !signal?.aborted && !silent && err.name !== 'AbortError') {
            setError(err.message);
          }
        })
        .finally(() => {
          if (mountedRef.current && !signal?.aborted && !silent) setLoading(false);
        });
    },
    [path]
  );

  useEffect(() => {
    mountedRef.current = true;
    const ctrl = new AbortController();
    runFetch(false, ctrl.signal);
    const timer = setInterval(() => runFetch(true, ctrl.signal), intervalMs);
    return () => {
      mountedRef.current = false;
      ctrl.abort();
      clearInterval(timer);
    };
  }, [runFetch, intervalMs]);

  const reload = useCallback((silent = false) => runFetch(silent), [runFetch]);

  return { data, loading, error, reload };
}
