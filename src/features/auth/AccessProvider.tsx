import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { IS_SUPABASE } from '@/config/dataSource'
import { clearChildImageCache } from '@/services/childAccess/childImages'
import { childAccess } from '@/services/childAccess/childAccess'
import { onChildSessionInvalid } from '@/services/childAccess/childSession'
import { AccessContext, type AccessContextValue, type AccessState } from './access-context'

/**
 * Phiên truy cập của trẻ/phụ huynh.
 *  - Chế độ Supabase: token phiên do máy chủ cấp; tải lại trang thì hỏi máy chủ phiên còn hiệu lực không; mọi
 *    yêu cầu dữ liệu đều được máy chủ kiểm tra lại (route guard ở đây chỉ là trải nghiệm, KHÔNG phải bảo mật).
 *  - Chế độ demo local: cờ trong sessionStorage, không phải bảo mật.
 */
export function AccessProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AccessState>(() =>
    !childAccess.hasStoredSession() ? { status: 'locked', reason: 'none' } : IS_SUPABASE ? { status: 'checking' } : { status: 'unlocked' },
  )
  const [attempt, setAttempt] = useState(0)

  // Xác thực lại phiên đã lưu với máy chủ (khi mở/tải lại trang, hoặc khi bấm "Thử lại")
  useEffect(() => {
    if (!IS_SUPABASE || !childAccess.hasStoredSession()) return
    let cancelled = false
    childAccess.checkSession().then(
      (valid) => {
        if (!cancelled) setState(valid ? { status: 'unlocked' } : { status: 'locked', reason: 'expired' })
      },
      (error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? error.message : 'Không kiểm tra được phiên truy cập.' })
      },
    )
    return () => {
      cancelled = true
    }
  }, [attempt])

  // Bất kỳ yêu cầu nào bị máy chủ từ chối vì phiên không hợp lệ (hết hạn, thu hồi, nhóm bị khóa, mã đổi) → về trang nhập mã
  useEffect(
    () =>
      onChildSessionInvalid(() => {
        clearChildImageCache()
        setState({ status: 'locked', reason: 'expired' })
      }),
    [],
  )

  const signIn = useCallback<AccessContextValue['signIn']>(async (code) => {
    const result = await childAccess.signIn(code)
    if (result.ok) clearChildImageCache()
    if (result.ok) setState({ status: 'unlocked' })
    return result
  }, [])

  const signOut = useCallback(async () => {
    await childAccess.signOut()
    clearChildImageCache()
    setState({ status: 'locked', reason: 'signed-out' })
  }, [])

  const retry = useCallback(() => {
    setState({ status: 'checking' })
    setAttempt((n) => n + 1)
  }, [])

  const value = useMemo<AccessContextValue>(
    () => ({ state, unlocked: state.status === 'unlocked', signIn, signOut, retry }),
    [state, signIn, signOut, retry],
  )
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>
}
