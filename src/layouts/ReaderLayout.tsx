import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { ImageAccessContext } from '@/services/imageAccess'
import { Button } from '@/components/Button'
import { Logo } from '@/components/Logo'
import { LibraryHeader } from '@/features/library/LibraryHeader'
import { useAccess } from '@/features/auth/useAccess'
import { APP_NAME } from '@/utils/constants'
import '@/features/library/library.css'
import '@/features/story-reader/reader.css'

/**
 * Bố cục cho trẻ & phụ huynh (mobile-first, nút lớn). Ba trang có thiết kế riêng, không dùng header chung:
 *  - Trang chủ "/" (nhập mã): hình minh họa phủ TOÀN BỘ khung nhìn, không header, không chân trang.
 *  - Thư viện "/library": header trắng + nội dung rộng + chân trang sáng.
 *  - Đọc truyện "/story/:id": KHÔNG header/chân trang; thanh trên mỏng + sách + thanh điều khiển nằm trong chính trang đọc (để hình truyện chiếm tối đa diện tích).
 * Các trang còn lại giữ header và chân trang chung.
 */
export function ReaderLayout() {
  const { unlocked, signOut } = useAccess()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isHome = pathname === '/'
  const isLibrary = pathname === '/library'
  const isReader = pathname.startsWith('/story/')
  const hasLibraryChrome = isLibrary || isReader
  // Trang nhập mã và trang đọc truyện toàn màn hình: không header/chân trang của bố cục.
  const isFullScreen = isHome || isReader

  const adminLink = (
    <Link to="/admin" className="rounded underline decoration-dotted underline-offset-4 hover:text-white">
      Dành cho quản trị viên
    </Link>
  )

  return (
    <div className={`flex min-h-screen flex-col ${isHome ? 'login-root' : ''} ${hasLibraryChrome ? 'lib-root' : ''} ${isReader ? 'rd-root' : ''}`}>
      {isLibrary && <LibraryHeader />}
      {!isFullScreen && !hasLibraryChrome && (
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-4 snug:py-2 short:py-1">
          <Logo to={unlocked ? '/library' : '/'} />
          {unlocked && (
            <div className="flex items-center gap-2">
              <nav aria-label="Menu chính" className="hidden rounded-full bg-ink p-1.5 sm:block short:hidden">
                <NavLink
                  to="/library"
                  className="block rounded-full bg-lime px-5 py-1.5 font-display font-bold text-ink"
                >
                  Thư viện
                </NavLink>
              </nav>
              <Button
                variant="primary"
                size="sm"
                className="short:min-h-9"
                onClick={() => {
                  void signOut().then(() => navigate('/'))
                }}
              >
                Thoát
              </Button>
            </div>
          )}
        </header>
      )}

      <main
        className={
          isHome
            ? 'login-main'
            : isLibrary
              ? 'lib-main w-full flex-1'
              : isReader
                ? 'rd-main w-full flex-1'
                : 'mx-auto w-full max-w-5xl flex-1 px-4 pb-10'
        }
      >
        <ImageAccessContext.Provider value="child">
          <Outlet />
        </ImageAccessContext.Provider>
      </main>

      {isFullScreen ? null : hasLibraryChrome ? (
        <footer className="lib-footer">
          {APP_NAME}
          <Link to="/admin">Dành cho quản trị viên</Link>
        </footer>
      ) : (
        <footer className="bg-[#262626] px-4 py-6 text-sm text-white/80">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
            <p>
              <strong className="font-display text-base text-white">{APP_NAME}</strong> · Thư viện truyện thiếu nhi
            </p>
            {adminLink}
          </div>
        </footer>
      )}
    </div>
  )
}
