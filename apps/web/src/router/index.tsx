import { createBrowserRouter, Link, RouterProvider, type RouteObject } from 'react-router';
import { EmptyState } from '../components/states';
import { AdminLayout, StaffLayout, StudentLayout } from '../layouts/portals';
import { Shell } from '../layouts/shell';
import { Start } from './start';

const portalIndex: RouteObject = {
  index: true,
  element: <EmptyState title="No portal features are available yet." />,
};

const router = createBrowserRouter([
  {
    element: <Shell />,
    errorElement: (
      <main className="frame main-content">
        <h1>This page couldn’t open</h1>
        <Link to="/">Back to Busync</Link>
      </main>
    ),
    children: [
      { index: true, element: <Start /> },
      { path: 'student', element: <StudentLayout />, children: [portalIndex] },
      { path: 'staff', element: <StaffLayout />, children: [portalIndex] },
      { path: 'admin', element: <AdminLayout />, children: [portalIndex] },
      {
        path: '*',
        element: (
          <section>
            <h1>Page not found</h1>
            <Link to="/">Back to Busync</Link>
          </section>
        ),
      },
    ],
  },
]);

export function AppRouter() {
  return <RouterProvider router={router} />;
}
