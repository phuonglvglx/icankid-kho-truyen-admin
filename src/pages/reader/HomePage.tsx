import { Navigate, useNavigate } from 'react-router-dom'
import loginArt from '@/assets/ui/login-art.webp'
import ickidLogo from '@/assets/ui/ickid-logo.webp'
import { AccessCodeForm } from '@/features/auth/AccessCodeForm'
import { useAccess } from '@/features/auth/useAccess'

/**
 * Trang nhập mã truy cập (/): hình minh họa gốc 16:9 phủ kín khung, ô nhập mã + nút vào thư viện đặt chồng đúng vị trí.
 * Tiêu đề trang là chữ đã vẽ trong hình nên được lặp lại bằng <h1> ẩn cho trình đọc màn hình. Điện thoại dọc (kể cả khi bàn phím ảo mở) dùng bố cục riêng (nền dọc
 * login-art-mobile.webp, logo + lời chào hiện thật) — xem khối @media cuối login.css.
 */
export function HomePage() {
  const { state, unlocked } = useAccess()
  const navigate = useNavigate()

  if (unlocked) return <Navigate to="/library" replace />
  const expired = state.status === 'locked' && state.reason === 'expired'

  const isMountedSubApp = (import.meta.env.BASE_URL ?? '/') !== '/'

  return (
    <>
      {isMountedSubApp && (
        <a href="/" className="login-back-lobby" aria-label="Về sảnh Vườn Trên Mây">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20 12H5M11 5.5L4.5 12l6.5 6.5" />
          </svg>
          <span>Về sảnh</span>
        </a>
      )}
      <AccessCodeForm
        onSuccess={() => navigate('/library')}
        busy={state.status === 'checking'}
        expired={expired}
        artwork={
          <>
            <img
              className="login-art"
              src={loginArt}
              width={1920}
              height={1080}
              alt="Kho Truyện ICANKid. Năm bạn thú cùng mở rương kho báu trong khu rừng."
            />
            <img className="login-m-logo" src={ickidLogo} width={170} height={65} alt="ICANKid" loading="lazy" />
            <h1 className="login-sr-only login-welcome">Những câu chuyện thú vị đang chờ con khám phá!</h1>
          </>
        }
      />
    </>
  )
}
