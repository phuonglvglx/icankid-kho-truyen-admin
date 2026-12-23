import type { CategoryId } from '@/types/story'
import { getCategory } from './categories'

export function CategoryBadge({ category, className = '' }: { category: CategoryId; className?: string }) {
  const meta = getCategory(category)
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-ink/20 px-3 py-0.5 text-sm font-bold ${meta.className} ${className}`}
    >
      <span aria-hidden="true">{meta.emoji}</span>
      {meta.label}
    </span>
  )
}
