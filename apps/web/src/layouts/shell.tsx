import { Link, Outlet } from 'react-router';

export function Shell() {
  return (
    <div className="shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="site-header">
        <div className="frame">
          <Link className="brand" to="/">
            <span className="brand-mark" aria-hidden="true">
              <span />
              <span />
            </span>
            Busync
          </Link>
        </div>
      </header>
      <main id="main-content" className="frame main-content" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
