import type { CategoryId } from '@/types/story'

export interface CategoryMeta {
  id: CategoryId
  label: string
  emoji: string
  /** Màu nền của nhãn danh mục. */
  className: string
}

export const CATEGORIES: readonly CategoryMeta[] = [
  { id: 'animals', label: 'Động vật', emoji: '🐰', className: 'bg-leaf' },
  { id: 'lessons', label: 'Bài học', emoji: '🌟', className: 'bg-lime' },
  { id: 'adventure', label: 'Phiêu lưu', emoji: '🚀', className: 'bg-blush' },
  { id: 'fairy-tale', label: 'Cổ tích', emoji: '🌸', className: 'bg-lilac' },
]

export function getCategory(id: CategoryId): CategoryMeta {
  return CATEGORIES.find((c) => c.id === id) ?? CATEGORIES[0]
}
