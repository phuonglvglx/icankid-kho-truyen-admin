import { createBrowserRouter, Navigate } from 'react-router-dom'
import { AdminAuthRoot } from '@/features/auth/admin/AdminAuthRoot'
import { RequireAdmin } from '@/features/auth/admin/RequireAdmin'
import { AdminLayout } from '@/layouts/AdminLayout'
import { AdminAccessGroupsPage } from '@/pages/admin/AdminAccessGroupsPage'
import { AdminDashboardPage } from '@/pages/admin/AdminDashboardPage'
import { AdminLoginPage } from '@/pages/admin/AdminLoginPage'
import { AdminStoriesPage } from '@/pages/admin/AdminStoriesPage'
import { AdminStoryNewPage } from '@/pages/admin/AdminStoryNewPage'
import { AdminStoryPreviewPage } from '@/pages/admin/AdminStoryPreviewPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { RouteErrorPage } from '@/pages/RouteErrorPage'

const rawBase = import.meta.env.BASE_URL ?? '/'
const basename = rawBase === '/' ? undefined : rawBase.replace(/\/+$/, '')

export const router = createBrowserRouter([
  {
    path: '/',
    element: <Navigate to="/admin" replace />,
    errorElement: <RouteErrorPage />,
  },
  {
    // Mọi route /admin có phiên đăng nhập; chỉ /admin/login mở công khai, còn lại phải qua RequireAdmin
    path: '/admin',
    element: <AdminAuthRoot />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: 'login', element: <AdminLoginPage /> },
      {
        element: <RequireAdmin />,
        children: [
          {
            element: <AdminLayout />,
            children: [
              { index: true, element: <AdminDashboardPage /> },
              { path: 'stories', element: <AdminStoriesPage /> },
              { path: 'stories/new', element: <AdminStoryNewPage /> },
              { path: 'stories/:id/preview', element: <AdminStoryPreviewPage /> },
              { path: 'access-groups', element: <AdminAccessGroupsPage /> },
            ],
          },
        ],
      },
    ],
  },
  { path: '*', element: <NotFoundPage /> },
], { basename })
