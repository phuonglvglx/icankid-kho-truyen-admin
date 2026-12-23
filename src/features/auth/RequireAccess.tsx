import { Navigate, Outlet } from 'react-router-dom'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { useAccess } from './useAccess'

/**
 * Chặn thư viện / trang đọc khi chưa có phiên hợp lệ. Đây chỉ là lớp trải nghiệm: bảo vệ thật sự do MÁY CHỦ kiểm tra
 * phiên ở mọi yêu cầu dữ liệu và ảnh (Edge Functions), nên dù giao diện bị vượt qua cũng không đọc được gì.
 */
export function RequireAccess() {
  const { state, retry } = useAccess()
  switch (state.status) {
    case 'checking':
      return <LoadingState label="Đang kiểm tra, bé chờ một chút nhé…" />
    case 'error':
      return <ErrorState title="Chưa kiểm tra được" message="Bé thử lại nhé!" onRetry={retry} />
    case 'locked':
      return <Navigate to="/" replace />
    case 'unlocked':
      return <Outlet />
  }
}
