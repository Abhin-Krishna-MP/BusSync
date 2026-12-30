import { useEffect } from 'react';
import { API_BASE_PATH, entityIdSchema } from '@busync/contracts';
import { loadPublicConfig } from '../../lib/env';

export function useTripEvents(
  tripId: string | undefined,
  token: string | undefined,
  onChange: () => void,
) {
  useEffect(() => {
    if (!token || !entityIdSchema.safeParse(tripId).success) return;
    const { VITE_API_URL } = loadPublicConfig();
    const base =
      VITE_API_URL ??
      (import.meta.env.DEV ? `http://127.0.0.1:3000${API_BASE_PATH}` : API_BASE_PATH);
    const url = new URL(
      base.replace(/\/+$/, '') + `/trips/${tripId}/events`,
      window.location.origin,
    );
    let active = true;
    let controller: AbortController | undefined;
    let reconnect: ReturnType<typeof setTimeout> | undefined;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    let backoff = 2000;
    function signalChange() {
      if (refresh) return;
      refresh = setTimeout(() => {
        refresh = undefined;
        if (active) onChange();
      }, 800);
    }
    async function connect() {
      if (!active || document.hidden || controller) return;
      const attempt = new AbortController();
      controller = attempt;
      let retry = true;
      try {
        const response = await fetch(url, {
          headers: { Authorization: 'Bearer ' + token, Accept: 'text/event-stream' },
          signal: attempt.signal,
          redirect: 'error',
          cache: 'no-store',
        });
        if ([401, 403, 404, 503].includes(response.status)) {
          retry = false;
          return;
        }
        if (!response.ok || !response.body) return;
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        backoff = 2000;
        signalChange();
        let buffer = '';
        while (active) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += value;
          if (buffer.length > 16_384) {
            await reader.cancel();
            break;
          }
          const messages = buffer.split('\n\n');
          buffer = messages.pop() ?? '';
          if (messages.some((message) => message.startsWith('data:'))) signalChange();
        }
      } catch {
        // The snapshot timer remains available during a stream failure.
      } finally {
        controller = undefined;
        if (active && retry && !document.hidden) {
          reconnect = setTimeout(() => void connect(), backoff + Math.random() * 1000);
          backoff = Math.min(60_000, backoff * 2);
        }
      }
    }
    function visibility() {
      clearTimeout(reconnect);
      if (document.hidden) controller?.abort();
      else void connect();
    }
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('online', visibility);
    void connect();
    return () => {
      active = false;
      controller?.abort();
      clearTimeout(reconnect);
      clearTimeout(refresh);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('online', visibility);
    };
  }, [tripId, token, onChange]);
}
