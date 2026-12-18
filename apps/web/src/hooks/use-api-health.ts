import { useEffect, useState } from 'react';
import { healthSchema } from '@busync/contracts';
import { apiRequest } from '../lib/api-client';

type Health = 'loading' | 'ready' | 'unavailable';

export function useApiHealth() {
  const [status, setStatus] = useState<Health>('loading');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    let current = true;

    void apiRequest('/health', healthSchema, { signal: controller.signal })
      .then(() => {
        if (current) setStatus('ready');
      })
      .catch(() => {
        if (current) setStatus('unavailable');
      })
      .finally(() => clearTimeout(timeout));

    return () => {
      current = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [attempt]);

  function retry() {
    setStatus('loading');
    setAttempt((current) => current + 1);
  }

  return { status, retry };
}
