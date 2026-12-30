import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import type { z } from 'zod';
import { identityError, useIdentity, type ApiPath } from '../features/identity/session';
import { ApiClientError } from '../lib/api-client';

export function useResource<T extends z.ZodType>(path: ApiPath | null, schema: T, poll = 0) {
  const { request } = useIdentity();
  const [resource, setResource] = useState<{
    path: ApiPath;
    data: z.output<T>;
    meta: Record<string, unknown>;
  }>();
  const [failure, setFailure] = useState<{ path: ApiPath; message: string; status?: number }>();
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((previous) => previous + 1), []);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let fetching = false;
    let failedPolls = 0;
    let timer: number | undefined;
    function schedule() {
      if (!poll || controller.signal.aborted) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(reconcile, Math.min(poll * 2 ** failedPolls, 300_000));
    }
    async function load() {
      if (!path || controller.signal.aborted || fetching) return;
      fetching = true;
      try {
        const result = await request(path, schema, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResource({ path, data: result.data, meta: result.meta ?? {} });
        failedPolls = 0;
        setFailure(undefined);
      } catch (error) {
        if (!controller.signal.aborted) {
          const status = error instanceof ApiClientError ? error.status : undefined;
          failedPolls = Math.min(failedPolls + 1, 4);
          if (status === 401 || status === 403 || status === 404) {
            setResource((value) => (value?.path === path ? undefined : value));
          }
          setFailure({ path, message: identityError(error), status });
        }
      } finally {
        fetching = false;
        schedule();
      }
    }
    function reconcile() {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        if (!fetching) void load();
      } else schedule();
    }
    void load();
    if (poll) {
      window.addEventListener('online', reconcile);
      document.addEventListener('visibilitychange', reconcile);
    }
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('online', reconcile);
      document.removeEventListener('visibilitychange', reconcile);
    };
  }, [path, schema, revision, request, poll]);

  const result = resource?.path === path ? resource : undefined;
  const error = failure?.path === path ? failure : undefined;
  return {
    data: result?.data,
    meta: result?.meta,
    error: error?.message,
    denied: error?.status === 403,
    loading: !!path && !result && !error,
    reload,
  };
}

export function useAction() {
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function run<T>(work: () => Promise<T>, success?: string) {
    if (active.current) return undefined;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const output = await work();
      if (success) setNotice(success);
      return output;
    } catch (failure) {
      setError(identityError(failure));
      return undefined;
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { busy, error, notice, run };
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} | Busync`;
  }, [title]);
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions}
    </header>
  );
}

export function Panel({
  title,
  actions,
  children,
  className = '',
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <div className="panel-heading">
          {title && <h2>{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Blank({
  title,
  children,
  to,
  label,
}: {
  title: string;
  children?: ReactNode;
  to?: string;
  label?: string;
}) {
  return (
    <div className="blank">
      <span aria-hidden="true" className="blank-icon">
        ○
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {to && label && (
        <Link to={to} className="button secondary">
          {label}
        </Link>
      )}
    </div>
  );
}

export function Feedback({
  error,
  notice,
  retry,
  loading,
}: {
  error?: string;
  notice?: string;
  retry?: () => void;
  loading?: boolean;
}) {
  return (
    <>
      {loading && (
        <p className="feedback muted" role="status">
          Loading…
        </p>
      )}
      {error && (
        <div className="feedback error" role="alert">
          <span>{error}</span>
          {retry && (
            <button className="text-button" type="button" onClick={retry}>
              Try again
            </button>
          )}
        </div>
      )}
      {notice && (
        <p className="feedback success" role="status">
          {notice}
        </p>
      )}
    </>
  );
}

export function Tag({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'green' | 'amber' | 'red';
}) {
  return <span className={`tag tag-${tone}`}>{children}</span>;
}

export function Field({
  label,
  hint,
  children,
  wide = false,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <label className={`field ${wide ? 'wide' : ''}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Metric({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

export function Pager({
  cursor,
  next,
  move,
}: {
  cursor: string;
  next?: unknown;
  move: (cursor: string) => void;
}) {
  return cursor || typeof next === 'string' ? (
    <nav className="pager" aria-label="Pagination">
      {cursor && (
        <button type="button" className="button secondary" onClick={() => move('')}>
          First page
        </button>
      )}
      {typeof next === 'string' && (
        <button type="button" className="button secondary" onClick={() => move(next)}>
          Next page
        </button>
      )}
    </nav>
  ) : null;
}

export function listPath(path: ApiPath, cursor: string, query = new URLSearchParams()): ApiPath {
  if (cursor) query.set('cursor', cursor);
  const params = query.toString();
  return params ? `${path}?${params}` : path;
}

export function localDay() {
  return new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export function dateLabel(value: string, time = false) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(time && { hour: 'numeric', minute: '2-digit' }),
  }).format(new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value));
}

export function timeLabel(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(value));
}

export function label(value: string) {
  const clean = value.replaceAll('_', ' ');
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
