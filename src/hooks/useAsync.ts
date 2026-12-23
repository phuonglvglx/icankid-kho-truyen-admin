import { useEffect, useMemo, useState } from 'react'

type AsyncState<T> =
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: Error }

const LOADING = { status: 'loading' } as const

/**
 * Chạy một hàm async, trả về trạng thái loading / success / error và hàm reload.
 * `key` là chuỗi định danh đầu vào (ví dụ id truyện); đổi key sẽ chạy lại.
 *
 * Kết quả được gắn với "lượt chạy" (owner) tạo ra nó; khi key đổi hoặc reload,
 * owner mới xuất hiện nên trạng thái tự trở về loading mà không cần setState trong effect.
 */
export function useAsync<T>(task: () => Promise<T>, key = '') {
  const [nonce, setNonce] = useState(0)
  const run = useMemo(() => ({ key, nonce }), [key, nonce])
  const [result, setResult] = useState<{ run: unknown; outcome: AsyncState<T> } | null>(null)

  useEffect(() => {
    let cancelled = false
    task().then(
      (data) => {
        if (!cancelled) setResult({ run, outcome: { status: 'success', data } })
      },
      (error: unknown) => {
        if (cancelled) return
        const err = error instanceof Error ? error : new Error(String(error))
        setResult({ run, outcome: { status: 'error', error: err } })
      },
    )
    return () => {
      cancelled = true
    }
    // `task` được tạo lại mỗi lần render; chỉ chạy lại khi `run` đổi.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run])

  const state: AsyncState<T> = result?.run === run ? result.outcome : LOADING
  return { state, reload: () => setNonce((n) => n + 1) }
}
