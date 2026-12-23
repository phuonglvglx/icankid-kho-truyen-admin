import { Link, Navigate, Outlet, useLocation } from 'react-router-dom'
import { Button } from '@/components/Button'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { Logo } from '@/components/Logo'
import { SupabaseSetupGuide } from './SupabaseSetupGuide'
import { useAdminAuth } from './useAdminAuth'

/**
 * Chặn mọi trang quản trị khi chưa là admin. Đây chỉ là lớp trải nghiệm: bảo vệ dữ liệu thật sự do RLS ở database.
 * Khi đăng xuất, các trang quản trị bị gỡ khỏi màn hình và route tự chuyển về trang đăng nhập (kể cả khi bấm Back).
 */
export function RequireAdmin() {
  const { state, signOut, retry } = useAdminAuth()
  const location = useLocation()

  switch (state.status) {
    case 'loading':
      return <LoadingState label="Đang kiểm tra phiên đăng nhập…" />

    case 'config-missing':
      return <SupabaseSetupGuide problem={state.problem} />

    case 'error':
      return (
        <div className="p-6 pt-16">
          <ErrorState title="Không kiểm tra được quyền" message={state.message} onRetry={retry} />
        </div>
      )

    case 'signed-out':
      return (
        <Navigate
          to="/admin/login"
          replace
          state={{ from: `${location.pathname}${location.search}`, reason: state.reason }}
        />
      )

    case 'forbidden':
      return (
        <div className="mx-auto flex min-h-screen max-w-md flex-col items-center gap-5 px-4 py-16 text-center">
          <Logo to="/" />
          <section role="alert" className="w-full rounded-3xl bg-white p-6 shadow-toy">
            <p className="text-5xl" aria-hidden="true">
              🔒
            </p>
            <h1 className="mt-2 text-2xl font-extrabold">Tài khoản này không có quyền quản trị</h1>
            {state.email && <p className="mt-1 text-ink-soft">Đang đăng nhập bằng {state.email}</p>}
            <p className="mt-3">Hãy đăng xuất và đăng nhập bằng tài khoản quản trị viên.</p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <Button variant="primary" onClick={() => void signOut()}>
                Đăng xuất
              </Button>
              <Link to="/" className="inline-flex min-h-12 items-center rounded px-3 font-semibold underline">
                Về trang của bé
              </Link>
            </div>
          </section>
        </div>
      )

    case 'admin':
    case 'local-demo':
      return <Outlet />
  }
}
