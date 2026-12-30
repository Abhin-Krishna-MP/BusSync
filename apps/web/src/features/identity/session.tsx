import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { sessionSchema, type UserSession } from '@busync/contracts';
import { z } from 'zod';
import { apiRequest, ApiClientError } from '../../lib/api-client';

export type ApiPath = `/${string}`;
interface Identity {
  session: UserSession | null;
  loading: boolean;
  error: string;
  restore: () => void;
  accept: (session: UserSession) => void;
  logout: () => Promise<void>;
  request: <T extends z.ZodType>(
    path: ApiPath,
    schema: T,
    init?: RequestInit,
  ) => ReturnType<typeof apiRequest<T>>;
}

const Session = createContext<Identity | null>(null);

export function json(method: string, body: unknown = {}): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export function identityError(error: unknown) {
  if (error instanceof ApiClientError) return error.message;
  if (!navigator.onLine) return 'You are offline. Reconnect and try again.';
  return 'Busync could not reach the service. Try again in a moment.';
}

async function refreshCookie(): Promise<UserSession> {
  const run = async () => (await apiRequest('/auth/refresh', sessionSchema, json('POST'))).data;
  return navigator.locks ? await navigator.locks.request('busync-browser-session', run) : run();
}

export function IdentityProvider({ children }: { children: ReactNode }) {
  const token = useRef<UserSession | null>(null);
  const pending = useRef<Promise<UserSession | null> | null>(null);
  const [session, setSession] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const accept = useCallback((value: UserSession | null) => {
    token.current = value;
    setSession(value);
    setError('');
  }, []);

  const refresh = useCallback(() => {
    pending.current ??= refreshCookie()
      .then((value) => {
        accept(value);
        return value;
      })
      .catch((reason: unknown) => {
        if (reason instanceof ApiClientError && reason.status === 401) {
          accept(null);
          return null;
        }
        throw reason;
      })
      .finally(() => {
        pending.current = null;
      });
    return pending.current;
  }, [accept]);

  const restore = useCallback(() => {
    setError('');
    setLoading(true);
    void refresh()
      .catch((reason: unknown) => setError(identityError(reason)))
      .finally(() => setLoading(false));
  }, [refresh]);

  useEffect(restore, [restore]);

  const request = useCallback(
    async <T extends z.ZodType>(path: ApiPath, schema: T, init?: RequestInit) => {
      const send = (active: UserSession | null) => {
        const headers = new Headers(init?.headers);
        if (active) headers.set('Authorization', `Bearer ${active.accessToken}`);
        return apiRequest(path, schema, { ...init, headers });
      };
      const active = token.current;
      const fresh =
        active && Date.parse(active.expiresAt) - Date.now() < 15_000 ? await refresh() : active;
      try {
        return await send(fresh);
      } catch (reason) {
        if (
          !(reason instanceof ApiClientError) ||
          reason.status !== 401 ||
          init?.signal?.aborted ||
          !fresh
        )
          throw reason;
        const renewed = token.current !== fresh ? token.current : await refresh();
        if (!renewed) throw reason;
        return send(renewed);
      }
    },
    [refresh],
  );

  const logout = useCallback(async () => {
    await pending.current?.catch(() => null);
    const run = async () => {
      await request('/auth/logout', z.object({ signedOut: z.boolean() }), json('POST'));
      accept(null);
    };
    if (navigator.locks) {
      // A direct request avoids trying to acquire the same lock again to refresh.
      await navigator.locks.request('busync-browser-session', async () => {
        const headers = new Headers({ 'Content-Type': 'application/json' });
        if (token.current) headers.set('Authorization', `Bearer ${token.current.accessToken}`);
        await apiRequest('/auth/logout', z.object({ signedOut: z.boolean() }), {
          ...json('POST'),
          headers,
        });
        accept(null);
      });
    } else await run();
  }, [accept, request]);

  const value = useMemo(
    () => ({ session, loading, error, restore, accept, request, logout }),
    [session, loading, error, restore, accept, request, logout],
  );
  return <Session.Provider value={value}>{children}</Session.Provider>;
}

export function useIdentity() {
  const identity = useContext(Session);
  if (!identity) throw new Error('The identity provider is missing.');
  return identity;
}
