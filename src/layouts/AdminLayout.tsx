import { Outlet } from 'react-router-dom'
import { AdminSidebar } from '@/components/AdminSidebar'
import { Notice } from '@/components/Notice'
import { useAdminAuth } from '@/features/auth/admin/useAdminAuth'
import { DataNotices } from '@/features/stories/DataNotices'

/** Bố cục khu vực quản trị (đã qua RequireAdmin). */
export function AdminLayout() {
  const { state } = useAdminAuth()
  return (
    <div className="min-h-screen bg-[#fffdf8] lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <AdminSidebar />
      <div className="min-w-0">
        <div className="flex flex-col gap-2 px-4 pt-4 sm:px-6 lg:px-8">
          {state.status === 'local-demo' ? (
            <Notice tone="warning">
              <strong>Bản demo local.</strong> Chưa đăng nhập thật và chưa dùng máy chủ: chỉnh sửa được lưu ngay trong
              trình duyệt này (localStorage + IndexedDB) và chỉ bạn thấy trên máy này.
            </Notice>
          ) : (
            <Notice tone="info">
              <strong>Đã kết nối Supabase.</strong> Bản nháp và bản xuất bản lưu trên máy chủ. Bé vào đọc bằng mã của nhóm
              (quản lý ở mục “Nhóm mã truy cập”); bé chỉ thấy bản đã xuất bản.
            </Notice>
          )}
          <DataNotices />
        </div>
        <main className="mx-auto max-w-6xl p-4 sm:p-6 lg:p-8">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
