import type { UserRole } from '@busync/contracts';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Suspense, useEffect, useState } from 'react';
import { RequireRole } from '../router/require-role';
import { useIdentity } from '../features/identity/session';
import { Feedback, label, useAction } from '../components/workspace';
import { Brand } from './shell';

type WebRole = Exclude<UserRole, 'driver'>;
type NavItem = [string, string, string, string?];
const communication: NavItem[] = [
  ['communities', 'Communities', '◎'],
  ['announcements', 'Announcements', '◇'],
  ['notifications', 'Inbox', '◫'],
];
const navigation: Record<WebRole, NavItem[]> = {
  student: [
    ['', 'Overview', '⌂'],
    ['leave', 'My leave', '□'],
    ...communication,
    ['profile', 'My profile', '◉'],
  ],
  staff: [
    ['', 'Overview', '⌂'],
    ['manifests', 'Trip manifests', '▤', 'attendance.manage'],
    ['assignments', 'Student assignments', '↝', 'assignments.manage'],
    ...communication,
    ['reports', 'Reports', '◩', 'reports.view'],
    ['profile', 'My profile', '◉'],
  ],
  admin: [
    ['', 'Overview', '⌂'],
    ['users', 'Users & roles', '◉'],
    ['assignments', 'Assignments', '↝'],
    ['manifests', 'Trip manifests', '▤'],
    ...communication,
    ['reports', 'Reports', '◩'],
    ['audit', 'Audit trail', '☷'],
    ['settings', 'Settings', '⚙'],
  ],
};

function Workspace({ role }: { role: WebRole }) {
  const { session, logout } = useIdentity();
  const action = useAction();
  const location = useLocation();
  const [menuPath, setMenuPath] = useState('');
  useEffect(() => {
    document.getElementById('main-content')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [location.pathname]);
  if (!session) return null;
  const base = `/${role}`;
  const menuOpen = menuPath === location.pathname;
  const items = navigation[role].filter(
    ([, , , capability]) =>
      !capability ||
      session.principal.roles.includes('admin') ||
      session.principal.scope.capabilities.includes(capability),
  );
  const name = session.profile.name;
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();

  return (
    <div className="workspace">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Brand to={base} />
          <button
            type="button"
            className="button secondary menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="portal-navigation"
            onClick={() => setMenuPath(menuOpen ? '' : location.pathname)}
          >
            {menuOpen ? 'Close menu' : 'Menu'}
          </button>
        </div>
        <div className={`sidebar-body ${menuOpen ? 'menu-open' : ''}`} id="portal-navigation">
          <div className="workspace-label">{label(role)} portal</div>
          <nav className="workspace-links" aria-label={`${label(role)} navigation`}>
            {items.map(([path, name, icon]) => (
              <NavLink
                key={path}
                end={!path}
                to={path ? `${base}/${path}` : base}
                onClick={() => setMenuPath('')}
              >
                <span className="nav-icon" aria-hidden="true">
                  {icon}
                </span>
                {name}
              </NavLink>
            ))}
          </nav>
          <div className="sidebar-footer">
            <span className="avatar" aria-hidden="true">
              {initials}
            </span>
            <div>
              <strong>{name}</strong>
              <button
                className="text-button"
                type="button"
                disabled={action.busy}
                onClick={() => void action.run(logout)}
              >
                Sign out
              </button>
            </div>
          </div>
        </div>
      </aside>
      <div className="workspace-main">
        <header className="topbar">
          <span className="breadcrumb">
            <Link to={base}>{label(role)} portal</Link>
            <span aria-hidden="true"> / </span>
            {items.find(([path]) => location.pathname === (path ? `${base}/${path}` : base))?.[1] ??
              'Workspace'}
          </span>
          <div className="role-switch">
            {session.principal.roles
              .filter((item) => item !== 'driver' && item !== role)
              .map((item) => (
                <Link key={item} to={`/${item}`}>
                  {label(item)} portal
                </Link>
              ))}
          </div>
        </header>
        <main id="main-content" className="dashboard" tabIndex={-1}>
          <Feedback error={action.error} />
          <Suspense fallback={<Feedback loading />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function PortalLayout({ role }: { role: WebRole }) {
  return (
    <RequireRole role={role}>
      <Workspace role={role} />
    </RequireRole>
  );
}

export function StudentLayout() {
  return <PortalLayout role="student" />;
}
export function StaffLayout() {
  return <PortalLayout role="staff" />;
}
export function AdminLayout() {
  return <PortalLayout role="admin" />;
}
