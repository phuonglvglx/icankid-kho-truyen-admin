import type { StoryStatus } from '@/types/story'
import { STATUS_META } from './status'

export function StatusBadge({ status }: { status: StoryStatus }) {
  const meta = STATUS_META[status]
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border border-ink/20 px-3 py-0.5 text-sm font-bold ${meta.className}`}
    >
      {meta.label}
    </span>
  )
}
