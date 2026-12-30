import type { UserRole } from '@busync/contracts';
import { Navigate, useLocation } from 'react-router';
import type { ReactNode } from 'react';
import { Blank, Feedback } from '../components/workspace';
import { useIdentity } from '../features/identity/session';

export function portal(roles: UserRole[]) {
  return roles.includes('admin')
    ? '/admin'
    : roles.includes('staff')
    ? '/staff'
    : roles.includes('student')
    ? '/student'
    : '/driver';
}

export function RequireRole({ role, children }: { role: UserRole; children: ReactNode }) {
  const { session, loading, error, restore } = useIdentity();
  const location = useLocation();
  if (loading || error)
    return (
      <main id="main-content" className="frame standalone" tabIndex={-1}>
        <Feedback loading={loading} error={error} retry={restore} />
      </main>
    );
  if (!session)
    return <Navigate to="/" replace state={{ next: `${location.pathname}${location.search}` }} />;
  if (!session.principal.roles.includes(role))
    return (
      <main id="main-content" className="frame standalone" tabIndex={-1}>
        <Blank
          title="Access restricted"
          to={portal(session.principal.roles)}
          label="Return to your portal"
        >
          This page requires the {role} role.
        </Blank>
      </main>
    );
  return children;
}
