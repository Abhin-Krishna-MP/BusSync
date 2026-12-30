import { useEffect, useRef } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { label } from '../components/workspace';
import type { UserRole } from '@busync/contracts';
import { Brand } from './shell';

export type WebRole = Exclude<UserRole, 'driver'>;
export type NavItem = [path: string, name: string, icon: string, capability?: string | string[]];

const quickDestinations: Record<WebRole, readonly string[]> = {
  student: ['', 'leave', 'notifications'],
  staff: ['', 'manifests', 'notifications'],
  admin: ['', 'users', 'notifications'],
};

const quickLabels: Record<string, string> = {
  '': 'Home',
  leave: 'Leave',
  manifests: 'Trips',
  users: 'Users',
  notifications: 'Inbox',
};

export function MobileNavigation({
  role,
  items,
  roles,
  name,
  initials,
  signingOut,
  signOut,
}: {
  role: WebRole;
  items: NavItem[];
  roles: UserRole[];
  name: string;
  initials: string;
  signingOut: boolean;
  signOut: () => void;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const mobile = window.matchMedia('(max-width: 730px)');
    const closeOnDesktop = () => {
      if (!mobile.matches) sheet.current?.close();
    };
    mobile.addEventListener('change', closeOnDesktop);
    return () => mobile.removeEventListener('change', closeOnDesktop);
  }, []);
  const base = `/${role}`;
  const target = (path: string) => (path ? `${base}/${path}` : base);
  const quick = quickDestinations[role].flatMap((destination) =>
    items.filter(([path]) => path === destination),
  );
  const inQuickNav = quick.some(([path]) => pathname === target(path));
  const otherRoles = roles.filter((item) => item !== 'driver' && item !== role);

  return (
    <>
      <header className="mobile-portal-header">
        <Brand to={base} />
        <span className="mobile-portal-role">{label(role)} portal</span>
      </header>
      <nav className="mobile-dock" aria-label={`${label(role)} quick navigation`}>
        {quick.map(([path, name]) => (
          <NavLink
            key={path}
            end
            to={target(path)}
            aria-label={quickLabels[path] === name ? name : `${quickLabels[path]} · ${name}`}
          >
            <span className={`dock-icon dock-icon-${path || 'home'}`} aria-hidden="true" />
            <span>{quickLabels[path]}</span>
          </NavLink>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-controls="portal-menu"
          data-section-active={!inQuickNav}
          onClick={() => sheet.current?.showModal()}
        >
          <span className="dock-icon dock-icon-more" aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>
      <dialog
        id="portal-menu"
        className="mobile-nav-sheet"
        ref={sheet}
        aria-labelledby="portal-menu-title"
        onClick={(event) => {
          if (event.target === event.currentTarget) sheet.current?.close();
        }}
      >
        <div className="mobile-nav-content">
          <header className="mobile-sheet-header">
            <h2 id="portal-menu-title">Menu</h2>
            <button
              type="button"
              className="button secondary"
              onClick={() => sheet.current?.close()}
            >
              Close
            </button>
          </header>
          <nav className="mobile-sheet-links" aria-label="All portal pages">
            {items.map(([path, title, icon]) => (
              <NavLink key={path} end to={target(path)} onClick={() => sheet.current?.close()}>
                <span className="mobile-sheet-icon" aria-hidden="true">
                  {icon}
                </span>
                <span>{title}</span>
                <span aria-hidden="true" className="sheet-chevron">
                  ›
                </span>
              </NavLink>
            ))}
          </nav>
          {otherRoles.length > 0 && (
            <nav className="mobile-role-switch" aria-label="Switch portal">
              {otherRoles.map((item) => (
                <Link key={item} to={`/${item}`} onClick={() => sheet.current?.close()}>
                  {label(item)} portal <span aria-hidden="true">→</span>
                </Link>
              ))}
            </nav>
          )}
          <footer className="mobile-sheet-account">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <strong>{name}</strong>
            <button
              className="button secondary"
              type="button"
              disabled={signingOut}
              onClick={() => {
                sheet.current?.close();
                signOut();
              }}
            >
              Sign out
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}
