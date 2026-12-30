import { lazy } from 'react';
import { createBrowserRouter, Link, RouterProvider } from 'react-router';
import { Blank, PageHeader, useAction, Feedback } from '../components/workspace';
import { useIdentity } from '../features/identity/session';
import { AdminLayout, StaffLayout, StudentLayout } from '../layouts/portals';
import { Shell } from '../layouts/shell';
import { RequireRole } from './require-role';
import { Start } from './start';

const Announcements = lazy(() =>
  import('../features/notifications/announcements').then((page) => ({
    default: page.Announcements,
  })),
);
const Inbox = lazy(() =>
  import('../features/notifications/inbox').then((page) => ({ default: page.Inbox })),
);
const Communities = lazy(() =>
  import('../features/communities').then((page) => ({ default: page.Communities })),
);
const AdminHome = lazy(() =>
  import('../features/admin/overview').then((page) => ({ default: page.AdminHome })),
);
const AuditPage = lazy(() =>
  import('../features/admin/overview').then((page) => ({ default: page.AuditPage })),
);
const InstitutionSettings = lazy(() =>
  import('../features/admin/overview').then((page) => ({ default: page.InstitutionSettings })),
);
const StaffHome = lazy(() =>
  import('../features/admin/overview').then((page) => ({ default: page.StaffHome })),
);
const UsersPage = lazy(() =>
  import('../features/admin/users').then((page) => ({ default: page.UsersPage })),
);
const StudentLeave = lazy(() =>
  import('../features/leave/student').then((page) => ({ default: page.StudentLeave })),
);
const ManifestsPage = lazy(() =>
  import('../features/leave/manifest').then((page) => ({ default: page.ManifestsPage })),
);
const Profile = lazy(() =>
  import('../features/people/student').then((page) => ({ default: page.Profile })),
);
const StudentHome = lazy(() =>
  import('../features/people/student').then((page) => ({ default: page.StudentHome })),
);
const AssignmentsPage = lazy(() =>
  import('../features/people/assignments').then((page) => ({ default: page.AssignmentsPage })),
);
const Reports = lazy(() =>
  import('../features/reports').then((page) => ({ default: page.Reports })),
);

const TransportJourneys = lazy(() =>
  import('../features/transport').then((page) => ({ default: page.TransportJourneys })),
);
const TransportTrip = lazy(() =>
  import('../features/transport').then((page) => ({ default: page.TransportTrip })),
);
const TransportSetup = lazy(() =>
  import('../features/transport/setup').then((page) => ({ default: page.TransportSetup })),
);
const TransportHealth = lazy(() =>
  import('../features/transport/setup').then((page) => ({ default: page.TransportHealth })),
);
const transportOperations = [
  { path: 'transport', element: <TransportJourneys operations /> },
  { path: 'transport/setup', element: <TransportSetup /> },
  { path: 'transport/:tripId', element: <TransportTrip operations /> },
];

const communication = [
  { path: 'communities', element: <Communities /> },
  { path: 'announcements', element: <Announcements /> },
  { path: 'notifications', element: <Inbox /> },
];
const operations = [
  { path: 'assignments', element: <AssignmentsPage /> },
  { path: 'manifests', element: <ManifestsPage /> },
  { path: 'reports', element: <Reports /> },
];

function DriverAccess() {
  const { logout } = useIdentity();
  const action = useAction();
  return (
    <RequireRole role="driver">
      <main id="main-content" className="frame standalone" tabIndex={-1}>
        <PageHeader
          title="Driver account"
          description="Use the Busync driver app for assigned trips and manifests."
        />
        <Feedback error={action.error} />
        <button
          className="button secondary"
          type="button"
          disabled={action.busy}
          onClick={() => void action.run(logout)}
        >
          Sign out
        </button>
      </main>
    </RequireRole>
  );
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    errorElement: (
      <main className="frame standalone">
        <h1>This page couldn’t open</h1>
        <Link to="/">Back to Busync</Link>
      </main>
    ),
    children: [
      { index: true, element: <Start /> },
      { path: 'activate', element: <Start key="activate" mode="activate" /> },
      { path: 'reset', element: <Start key="reset" mode="reset" /> },
      { path: 'driver', element: <DriverAccess /> },
      {
        path: 'student',
        element: <StudentLayout />,
        children: [
          { index: true, element: <StudentHome /> },
          { path: 'track', element: <TransportJourneys /> },
          { path: 'track/:tripId', element: <TransportTrip /> },
          ...communication,
          { path: 'leave', element: <StudentLeave /> },
          { path: 'profile', element: <Profile /> },
        ],
      },
      {
        path: 'staff',
        element: <StaffLayout />,
        children: [
          { index: true, element: <StaffHome /> },
          ...communication,
          ...operations,
          ...transportOperations,
          { path: 'profile', element: <Profile /> },
        ],
      },
      {
        path: 'admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminHome /> },
          { path: 'transport/health', element: <TransportHealth /> },
          ...communication,
          ...operations,
          ...transportOperations,
          { path: 'users', element: <UsersPage /> },
          { path: 'audit', element: <AuditPage /> },
          { path: 'settings', element: <InstitutionSettings /> },
        ],
      },
      {
        path: '*',
        element: (
          <main id="main-content" className="frame standalone">
            <Blank title="Page not found" to="/" label="Back to Busync" />
          </main>
        ),
      },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
