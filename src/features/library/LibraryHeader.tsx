import { Link, NavLink, useNavigate } from 'react-router-dom'
import logo from '@/assets/ui/ickid-logo.webp'
import { useAccess } from '@/features/auth/useAccess'

/** Đầu trang thư viện: nền trắng, logo + "Kho truyện" bên trái, nút Thư viện và Thoát bên phải. */
export function LibraryHeader() {
  const { signOut } = useAccess()
  const navigate = useNavigate()
  const isMountedSubApp = (import.meta.env.BASE_URL ?? '/') !== '/'
  return (
    <header className="lib-top">
      <div className="lib-topin">
        <div className="lib-brand">
          <Link to="/library" aria-label="ICANKid, trang thư viện">
            <img src={logo} alt="" width={170} height={65} />
          </Link>
          <small>Vườn Cổ tích</small>
        </div>
        <nav aria-label="Menu chính" className="lib-actions">
          {isMountedSubApp && (
            <a href="/" className="lib-btn lib-btn--exit">
              Về sảnh
            </a>
          )}
          <NavLink to="/library" className="lib-btn lib-btn--library">
            Thư viện
          </NavLink>
          <button
            type="button"
            className="lib-btn lib-btn--exit"
            onClick={() => {
              void signOut().then(() => navigate('/'))
            }}
          >
            Thoát
          </button>
        </nav>
      </div>
    </header>
  )
}
