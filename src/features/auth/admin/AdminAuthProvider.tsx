import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { IS_SUPABASE, SUPABASE_CONFIG } from '@/config/dataSource'
import { AUTH_STORAGE_KEY, getSupabase } from '@/services/supabase/client'
import { isAuthFailure, mapSupabaseError } from '@/services/supabase/errors'
import { mapAuthError } from './adminAuthErrors'
import { AdminAuthContext, SignInError, type AdminAuthContextValue, type AdminAuthState } from './admin-auth-context'

/**
 * Phiên đăng nhập admin.
 *
 * QUYỀN ADMIN DO DATABASE QUYẾT ĐỊNH: sau khi có phiên, gọi hàm SQL is_admin() (kiểm tra bảng admin_users bằng JWT
 * của chính người dùng). Giao diện chỉ phản ánh câu trả lời đó; chặn thật sự nằm ở RLS, nên dù ai đó sửa mã
 * giao diện thì cũng không đọc/ghi được dữ liệu quản trị.
 */
export function AdminAuthProvider({ children }: { children: ReactNode }) {
  return IS_SUPABASE ? <SupabaseAuthProvider>{children}</SupabaseAuthProvider> : <LocalDemoAuthProvider>{children}</LocalDemoAuthProvider>
}

// ───────────── Chế độ demo local: không có đăng nhập thật ─────────────
function LocalDemoAuthProvider({ children }: { children: ReactNode }) {
  const value = useMemo<AdminAuthContextValue>(
    () => ({
      state: { status: 'local-demo' },
      signIn: () => Promise.reject(new SignInError('Chế độ demo local không có đăng nhập.')),
      signOut: () => Promise.resolve(),
      retry: () => undefined,
    }),
    [],
  )
  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}

// ───────────── Supabase Auth ─────────────
function SupabaseAuthProvider({ children }: { children: ReactNode }) {
  const configProblem = SUPABASE_CONFIG.ok ? null : SUPABASE_CONFIG.problem
  const [state, setState] = useState<AdminAuthState>(
    configProblem ? { status: 'config-missing', problem: configProblem } : { status: 'loading' },
  )
  const [attempt, setAttempt] = useState(0)
  /** Đang chủ động đăng xuất: phân biệt với bị đăng xuất do hết phiên. */
  const signingOut = useRef(false)
  /**
   * Đã phát hiện phiên hết hạn. Khi phiên đã lưu hết hạn lúc khởi động, supabase-js phát SIGNED_OUT rồi mới phát
   * INITIAL_SESSION (rỗng); nhờ cờ này sự kiện thứ hai không làm mất lý do "hết phiên".
   */
  const expired = useRef(false)

  useEffect(() => {
    if (configProblem) return
    const client = getSupabase()
    let cancelled = false

    const evaluate = async (userId: string | null, email: string | null) => {
      if (!userId) {
        setState({ status: 'signed-out', reason: expired.current ? 'expired' : 'none' })
        return
      }
      expired.current = false
      const { data, error } = await client.rpc('is_admin')
      if (cancelled) return
      if (error) {
        if (isAuthFailure(error)) {
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined)
          if (!cancelled) setState({ status: 'signed-out', reason: 'expired' })
        } else {
          setState({ status: 'error', message: mapSupabaseError(error).message })
        }
        return
      }
      setState(data === true ? { status: 'admin', email } : { status: 'forbidden', email })
    }

    const { data } = client.auth.onAuthStateChange((event, session) => {
      // Không gọi API của supabase ngay trong callback này (có thể gây kẹt): hoãn sang lượt sau.
      setTimeout(() => {
        if (cancelled) return
        if (event === 'SIGNED_OUT') {
          if (!signingOut.current) expired.current = true
          setState({ status: 'signed-out', reason: signingOut.current ? 'signed-out' : 'expired' })
          signingOut.current = false
        } else if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'USER_UPDATED') {
          void evaluate(session?.user.id ?? null, session?.user.email ?? null)
        }
        // TOKEN_REFRESHED: phiên vẫn hợp lệ, không cần làm gì
      }, 0)
    })

    return () => {
      cancelled = true
      data.subscription.unsubscribe()
    }
  }, [configProblem, attempt])

  const signIn = useCallback(async (email: string, password: string) => {
    const client = getSupabase()
    const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password })
    if (error) throw new SignInError(mapAuthError(error))

    // Hỏi database: tài khoản này có phải admin không?
    const { data: isAdmin, error: rpcError } = await client.rpc('is_admin')
    if (rpcError || isAdmin !== true) {
      signingOut.current = true
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined)
      throw new SignInError(
        rpcError
          ? 'Không kiểm tra được quyền quản trị. Hãy thử lại sau.'
          : 'Tài khoản này không có quyền quản trị.',
      )
    }
    setState({ status: 'admin', email: data.user.email ?? null })
  }, [])

  const signOut = useCallback(async () => {
    signingOut.current = true
    const { error } = await getSupabase().auth.signOut({ scope: 'local' })
    if (error) {
      // Mất mạng nên chưa thu hồi được phiên trên máy chủ: vẫn xóa phiên trên máy này để không ai dùng lại được.
      try {
        localStorage.removeItem(AUTH_STORAGE_KEY)
      } catch {
        // bỏ qua
      }
    }
    setState({ status: 'signed-out', reason: 'signed-out' })
  }, [])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  const value = useMemo<AdminAuthContextValue>(() => ({ state, signIn, signOut, retry }), [state, signIn, signOut, retry])
  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>
}
