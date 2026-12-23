import { useId, useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { PUBLIC_READER_URL } from '@/config/dataSource'
import { Button } from '@/components/Button'
import { LoadingState } from '@/components/LoadingState'
import { Logo } from '@/components/Logo'
import { SignInError, type SignedOutReason } from '@/features/auth/admin/admin-auth-context'
import { SupabaseSetupGuide } from '@/features/auth/admin/SupabaseSetupGuide'
import { useAdminAuth } from '@/features/auth/admin/useAdminAuth'

interface LocationState {
  from?: unknown
  reason?: unknown
}

/** Chỉ cho quay lại trang NỘI BỘ trong khu quản trị (tránh chuyển hướng ra ngoài). */
const safeDestination = (from: unknown) =>
  typeof from === 'string' && /^\/admin(\/[\w\-./?=&%]*)?$/.test(from) && !from.startsWith('/admin/login') ? from : '/admin'

const inputClass =
  'min-h-14 w-full rounded-2xl border-2 border-ink/30 bg-white px-4 text-lg focus:outline-4 focus:outline-offset-2 focus:outline-plum'

/** Đăng nhập admin bằng email + mật khẩu (Supabase Auth). Không có đăng ký công khai. */
export function AdminLoginPage() {
  const { state, signIn } = useAdminAuth()
  const location = useLocation()
  const navState = (location.state ?? {}) as LocationState
  const destination = safeDestination(navState.from)

  const emailId = useId()
  const passwordId = useId()
  const errorId = useId()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  // Demo local không có đăng nhập; đã là admin thì vào thẳng.
  if (state.status === 'admin' || state.status === 'local-demo') return <Navigate to={destination} replace />
  if (state.status === 'config-missing') return <SupabaseSetupGuide problem={state.problem} />
  if (state.status === 'loading') return <LoadingState label="Đang kiểm tra phiên đăng nhập…" />

  const reason: SignedOutReason =
    navState.reason === 'expired' || (state.status === 'signed-out' && state.reason === 'expired')
      ? 'expired'
      : navState.reason === 'signed-out' || (state.status === 'signed-out' && state.reason === 'signed-out')
        ? 'signed-out'
        : 'none'

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting) return
    if (!email.trim() || !password) {
      setError('Hãy nhập email và mật khẩu.')
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      await signIn(email, password)
      // Thành công: state chuyển sang 'admin' nên <Navigate> phía trên đưa vào trang quản trị.
    } catch (cause) {
      setError(cause instanceof SignInError ? cause.message : 'Đăng nhập không thành công. Hãy thử lại.')
      setPassword('')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="hero-green min-h-screen">
      <div className="relative z-10 mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-5 px-4 py-10">
        <Logo size="lg" to="/admin" />

        <section aria-labelledby="login-title" className="w-full rounded-3xl bg-white p-6 shadow-toy sm:p-8">
          <h1 id="login-title" className="text-center text-2xl font-extrabold sm:text-3xl">
            Đăng nhập quản trị
          </h1>
          <p className="mb-5 mt-1 text-center text-base text-ink-soft">
            Dành cho quản trị viên. Tài khoản do người quản trị hệ thống cấp, không có đăng ký công khai.
          </p>

          {reason === 'expired' && (
            <p role="status" className="mb-4 rounded-2xl bg-butter px-4 py-3 text-center font-semibold">
              Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.
            </p>
          )}
          {reason === 'signed-out' && (
            <p role="status" className="mb-4 rounded-2xl bg-leaf/40 px-4 py-3 text-center font-semibold">
              Bạn đã đăng xuất.
            </p>
          )}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
            <div>
              <label htmlFor={emailId} className="mb-1 block font-display text-lg font-bold">
                Email
              </label>
              <input
                id={emailId}
                type="email"
                autoComplete="username"
                inputMode="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor={passwordId} className="mb-1 block font-display text-lg font-bold">
                Mật khẩu
              </label>
              <input
                id={passwordId}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className={inputClass}
              />
            </div>

            {error && (
              <p id={errorId} role="alert" className="rounded-2xl bg-[#ffe3e0] px-4 py-2 text-center font-semibold text-[#a3321d]">
                {error}
              </p>
            )}

            <Button type="submit" size="lg" disabled={submitting} className="w-full">
              {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
            </Button>
          </form>
        </section>

        <a
          href={PUBLIC_READER_URL}
          target="_blank"
          rel="noreferrer"
          className="rounded font-semibold underline decoration-dotted underline-offset-4"
        >
          ← Mở Vườn Cổ tích (trang của bé)
        </a>
      </div>
    </div>
  )
}
