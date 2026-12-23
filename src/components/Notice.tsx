import type { ReactNode } from 'react'

interface NoticeProps {
  tone?: 'info' | 'warning'
  children: ReactNode
  className?: string
}

/** Khung thông báo tĩnh (không tự biến mất). */
export function Notice({ tone = 'info', children, className = '' }: NoticeProps) {
  const color = tone === 'warning' ? 'bg-butter border-[#e0b33b]' : 'bg-blush/30 border-plum/50'
  return (
    <div role="note" className={`flex gap-3 rounded-2xl border-2 px-4 py-3 text-base ${color} ${className}`}>
      <span aria-hidden="true">{tone === 'warning' ? '⚠️' : 'ℹ️'}</span>
      <div>{children}</div>
    </div>
  )
}
