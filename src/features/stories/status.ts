import type { StoryStatus } from '@/types/story'

export const STATUS_META: Record<StoryStatus, { label: string; className: string }> = {
  draft: { label: 'Nháp', className: 'bg-white' },
  processing: { label: 'Đang xử lý', className: 'bg-blush' },
  review: { label: 'Chờ duyệt', className: 'bg-lime' },
  published: { label: 'Đã xuất bản', className: 'bg-leaf' },
}

export const STATUS_ORDER: readonly StoryStatus[] = ['draft', 'processing', 'review', 'published']
