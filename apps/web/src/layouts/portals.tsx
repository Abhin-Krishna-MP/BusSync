import type { UserRole } from '@busync/contracts';
import { Outlet } from 'react-router';
import { RequireRole } from '../router/require-role';

type WebRole = Exclude<UserRole, 'driver'>;

function PortalLayout({ title, role }: { title: string; role: WebRole }) {
  return (
    <section className="portal">
      <h1>{title}</h1>
      <RequireRole role={role}>
        <Outlet />
      </RequireRole>
    </section>
  );
}

export function StudentLayout() {
  return <PortalLayout title="Student portal" role="student" />;
}

export function StaffLayout() {
  return <PortalLayout title="Staff portal" role="staff" />;
}

export function AdminLayout() {
  return <PortalLayout title="Admin portal" role="admin" />;
}
