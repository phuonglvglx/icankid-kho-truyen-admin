import { Outlet } from 'react-router-dom'
import { AdminAuthProvider } from './AdminAuthProvider'

/** Gốc của khu vực /admin: cung cấp phiên đăng nhập cho trang đăng nhập và các trang quản trị. */
export function AdminAuthRoot() {
  return (
    <AdminAuthProvider>
      <Outlet />
    </AdminAuthProvider>
  )
}
