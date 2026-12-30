import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { portal } from '../router/require-role';
import { useIdentity } from '../features/identity/session';

export function Brand({ to = '/' }: { to?: string }) {
  return (
    <Link className="brand" to={to}>
      <span className="brand-mark" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      Busync
      <span className="brand-dot" aria-hidden="true">
        .
      </span>
    </Link>
  );
}

export function Shell() {
  const { session } = useIdentity();
  const [offline, setOffline] = useState(!navigator.onLine);
  const location = useLocation();
  const portalPage = /^\/(student|staff|admin)(?:\/|$)/.test(location.pathname);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener('offline', sync);
    window.addEventListener('online', sync);
    return () => {
      window.removeEventListener('offline', sync);
      window.removeEventListener('online', sync);
    };
  }, []);
  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      {offline && (
        <div className="offline-banner" role="status">
          You’re offline. Saved changes and live updates need a connection.
        </div>
      )}
      {!portalPage && (
        <header className="site-header">
          <div className="frame">
            <Brand to={session ? portal(session.principal.roles) : '/'} />
            <span className="site-caption">College transportation</span>
          </div>
        </header>
      )}
      <Outlet />
    </div>
  );
}
