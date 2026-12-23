import type { ReactNode } from 'react'

interface EmptyStateProps {
  emoji?: string
  title: string
  description?: string
  action?: ReactNode
}

export function EmptyState({ emoji = '📚', title, description, action }: EmptyStateProps) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-ink/40 bg-white/70 px-6 py-12 text-center">
      <span className="text-6xl" aria-hidden="true">
        {emoji}
      </span>
      <h2 className="text-2xl font-bold">{title}</h2>
      {description && <p className="text-ink-soft">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
