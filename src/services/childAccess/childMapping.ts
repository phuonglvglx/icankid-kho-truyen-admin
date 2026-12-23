import type { CategoryId, Story, StoryBlock, StoryPage } from '../../types/story.ts'

/**
 * Chuyển phản hồi của Edge Function child-list-stories / child-get-story thành kiểu của ứng dụng. Hàm thuần.
 * Dữ liệu đến từ mạng nên được kiểm tra hình dạng; phần tử sai bị bỏ qua thay vì làm hỏng cả thư viện.
 * Đường dẫn ảnh: "/illustrations/x.svg" giữ nguyên (ảnh tĩnh), "uploads/…" → "sb:uploads/…" (bucket riêng tư).
 */

const CATEGORIES: readonly CategoryId[] = ['animals', 'lessons', 'adventure', 'fairy-tale']

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)

export const childImageRef = (path: string): string => (path.startsWith('/') ? path : `sb:${path}`)

function summaryOf(raw: unknown): Story | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  const title = str(raw.title)
  const cover = str(raw.coverImage)
  const category = CATEGORIES.find((c) => c === raw.category)
  if (!id || title === null || !cover || !category) return null
  return {
    id,
    title,
    description: str(raw.description) ?? '',
    coverImage: childImageRef(cover),
    category,
    status: 'published',
    pages: [],
    updatedAt: str(raw.publishedAt) ?? new Date(0).toISOString(),
  }
}

/** Danh sách truyện cho thư viện của bé (chưa có nội dung các trang). */
export function parseChildStoryList(body: unknown): Story[] {
  const list = isRecord(body) && Array.isArray(body.stories) ? body.stories : []
  return list.flatMap((item) => summaryOf(item) ?? [])
}

function blockOf(raw: unknown): (StoryBlock & { _sort: number }) | null {
  if (!isRecord(raw)) return null
  const id = str(raw.id)
  if (!id) return null
  const sort = typeof raw.sortOrder === 'number' ? raw.sortOrder : 0
  if (raw.type === 'image') {
    const path = str(raw.imagePath)
    if (!path) return null
    return { id, type: 'image', imageUrl: childImageRef(path), alt: str(raw.alt) ?? '', sortOrder: 0, _sort: sort }
  }
  if (raw.type === 'text') return { id, type: 'text', content: str(raw.content) ?? '', sortOrder: 0, _sort: sort }
  return null
}

/** Một truyện đầy đủ; null nếu phản hồi không đúng hình dạng. */
export function parseChildStory(body: unknown): Story | null {
  const raw = isRecord(body) ? body.story : null
  const base = summaryOf(raw)
  if (!base || !isRecord(raw)) return null
  const rawPages = Array.isArray(raw.pages) ? raw.pages : []
  const pages: StoryPage[] = rawPages
    .flatMap((p) => (isRecord(p) ? [p] : []))
    .sort((a, b) => Number(a.pageNumber ?? 0) - Number(b.pageNumber ?? 0))
    .map((p, pageIndex) => ({
      pageNumber: pageIndex + 1,
      blocks: (Array.isArray(p.blocks) ? p.blocks : [])
        .flatMap((b) => blockOf(b) ?? [])
        .sort((a, b) => a._sort - b._sort)
        .map(({ _sort, ...block }, index) => {
          void _sort
          return { ...block, sortOrder: index } as StoryBlock
        }),
    }))
  return { ...base, pages }
}
