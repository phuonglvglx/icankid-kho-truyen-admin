import type { ReactNode } from 'react'
import type { CategoryId } from '@/types/story'

/** Khóa kiểu dáng của từng bộ lọc (data-kind trong CSS thư viện). */
export type FilterKind = 'all' | 'animal' | 'lesson' | 'adventure' | 'fairy'

export const FILTER_KIND: Record<CategoryId | 'all', FilterKind> = {
  all: 'all',
  animals: 'animal',
  lessons: 'lesson',
  adventure: 'adventure',
  'fairy-tale': 'fairy',
}

/** Biểu tượng riêng cho từng loại, lấy từ bản thiết kế thư viện. Màu theo currentColor. */
export const FILTER_ICONS: Record<CategoryId | 'all', ReactNode> = {
  all: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="2" />
      <rect x="14" y="3" width="7" height="7" rx="2" />
      <rect x="3" y="14" width="7" height="7" rx="2" />
      <rect x="14" y="14" width="7" height="7" rx="2" />
    </svg>
  ),
  animals: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <ellipse cx="6" cy="7" rx="2.3" ry="3" />
      <ellipse cx="12" cy="5.5" rx="2.3" ry="3" />
      <ellipse cx="18" cy="7" rx="2.3" ry="3" />
      <ellipse cx="4.5" cy="12" rx="2" ry="2.5" />
      <path d="M12 10c-3.5 0-7 4.1-7 7.1 0 2.2 1.7 3.4 3.7 2.5.9-.4 2-.7 3.3-.7s2.4.3 3.3.7c2 .9 3.7-.3 3.7-2.5 0-3-3.5-7.1-7-7.1Z" />
    </svg>
  ),
  lessons: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 5.5c3.3-.9 6.3-.4 9 1.5v13c-2.7-1.9-5.7-2.4-9-1.5zM21 5.5c-3.3-.9-6.3-.4-9 1.5v13c2.7-1.9 5.7-2.4 9-1.5z" />
      <path d="m17.5 2 .7 1.5 1.6.2-1.2 1.1.3 1.6-1.4-.8-1.4.8.3-1.6-1.2-1.1 1.6-.2z" fill="currentColor" stroke="none" />
    </svg>
  ),
  adventure: (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13.2 3.2c3.1-2.2 6.1-2 7.6-1.8.2 1.5.4 4.5-1.8 7.6l-5.5 7.6-5.9-5.9z" />
      <path d="m7.1 12.1-3.8.7-2.1 3.7 6-.3zm4.8 4.8-.7 3.8-3.7 2.1.3-6z" />
      <circle cx="16.4" cy="6.6" r="1.8" fill="#fff" />
      <path d="M3.5 19.5c1.5-1.6 3.3-1.9 5.1-1.1-.8 1.8-2.5 3.6-5.1 4.1z" />
    </svg>
  ),
  'fairy-tale': (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="m12 2 2.2 6.3L21 10l-6.8 1.7L12 18l-2.2-6.3L3 10l6.8-1.7z" />
      <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8zM5 15l.6 1.4L7 17l-1.4.6L5 19l-.6-1.4L3 17l1.4-.6z" />
    </svg>
  ),
}
