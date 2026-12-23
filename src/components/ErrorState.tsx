import type { ReactNode } from 'react'
import { Button } from './Button'

interface ErrorStateProps {
  title?: string
  message: string
  onRetry?: () => void
  /** Nút phụ, ví dụ "Về thư viện". */
  action?: ReactNode
}

export function ErrorState({ title = 'Ôi, có chuyện rồi!', message, onRetry, action }: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-3xl border-2 border-ink/20 bg-[#ffe3e0] px-6 py-10 text-center shadow-toy"
    >
      <span className="text-6xl" aria-hidden="true">
        🙈
      </span>
      <h2 className="text-2xl font-bold">{title}</h2>
      <p>{message}</p>
      <div className="mt-2 flex flex-wrap justify-center gap-3">
        {onRetry && (
          <Button variant="secondary" onClick={onRetry}>
            Thử lại
          </Button>
        )}
        {action}
      </div>
    </div>
  )
}
