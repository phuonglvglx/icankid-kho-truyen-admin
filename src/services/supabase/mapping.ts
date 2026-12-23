import type { AdminStory, CategoryId, Story, StoryBlock, StoryContent, StoryPage, StoryStatus } from '../../types/story.ts'

/**
 * Chuyển đổi hai chiều giữa các hàng trong database và kiểu của ứng dụng. Hàm thuần.
 *
 * Quy ước đường dẫn ảnh (cột story_blocks.image_path ⇄ ImageBlock.imageUrl):
 *   "/illustrations/x.svg" (bắt đầu bằng "/")  ⇄  "/illustrations/x.svg"   (ảnh tĩnh của ứng dụng)
 *   "uploads/<uuid>.webp"                      ⇄  "sb:uploads/<uuid>.webp" (đối tượng trong bucket riêng tư)
 * Database chỉ lưu ĐƯỜNG DẪN, không bao giờ lưu URL công khai hay URL ký.
 */

export const SUPABASE_REF_PREFIX = 'sb:'

export interface BlockRow {
  id: string
  sort_order: number
  type: 'text' | 'image'
  content: string | null
  image_path: string | null
  alt: string
}
export interface PageRow {
  page_number: number
  story_blocks: BlockRow[] | null
}
export interface VersionRow {
  kind: 'draft' | 'published'
  title: string
  description: string
  published_at: string | null
  updated_at: string
  story_pages: PageRow[] | null
}
export interface StoryRow {
  id: string
  category: CategoryId
  cover_image: string
  status: StoryStatus
  created_at?: string
  updated_at?: string
  story_versions: VersionRow[] | null
}

export const imagePathToRef = (path: string): string => (path.startsWith('/') ? path : `${SUPABASE_REF_PREFIX}${path}`)

export function refToImagePath(ref: string): string {
  if (ref.startsWith('idb:')) {
    throw new Error('Ảnh này đang nằm trong trình duyệt (chế độ demo), chưa được tải lên Supabase nên không thể lưu.')
  }
  return ref.startsWith(SUPABASE_REF_PREFIX) ? ref.slice(SUPABASE_REF_PREFIX.length) : ref
}

function blockOf(row: BlockRow, index: number): StoryBlock {
  return row.type === 'image'
    ? { id: row.id, type: 'image', imageUrl: imagePathToRef(row.image_path ?? ''), alt: row.alt, sortOrder: index }
    : { id: row.id, type: 'text', content: row.content ?? '', sortOrder: index }
}

/** Dựng nội dung từ một phiên bản; sắp trang theo page_number và khối theo sort_order. */
export function contentOf(version: VersionRow): StoryContent {
  const pages: StoryPage[] = [...(version.story_pages ?? [])]
    .sort((a, b) => a.page_number - b.page_number)
    .map((page, pageIndex) => ({
      pageNumber: pageIndex + 1,
      blocks: [...(page.story_blocks ?? [])].sort((a, b) => a.sort_order - b.sort_order).map(blockOf),
    }))
  return { title: version.title, description: version.description, pages }
}

/**
 * Dấu vân tay nội dung KHÔNG phụ thuộc id (bản nháp và bản xuất bản có id hàng khác nhau dù cùng nội dung).
 * Dùng để biết "bản nháp có khác bản xuất bản không".
 */
export function contentFingerprint(content: StoryContent): string {
  return JSON.stringify([
    content.title,
    content.description,
    content.pages.map((page) =>
      page.blocks.map((block) => (block.type === 'text' ? ['t', block.content] : ['i', block.imageUrl, block.alt])),
    ),
  ])
}

const EMPTY: StoryContent = { title: 'Chưa đặt tên', description: '', pages: [] }

/** Bản xem cho ADMIN: nội dung của BẢN NHÁP kèm tình trạng so với bản xuất bản. */
export function rowToAdminStory(row: StoryRow): AdminStory {
  const versions = row.story_versions ?? []
  const draftRow = versions.find((v) => v.kind === 'draft')
  const publishedRow = versions.find((v) => v.kind === 'published')
  const draft = draftRow ? contentOf(draftRow) : EMPTY
  const published = publishedRow ? contentOf(publishedRow) : null
  return {
    id: row.id,
    title: draft.title,
    description: draft.description,
    coverImage: imagePathToRef(row.cover_image),
    category: row.category,
    status: row.status,
    pages: draft.pages,
    updatedAt: draftRow?.updated_at ?? row.updated_at ?? new Date(0).toISOString(),
    hasPublished: published !== null,
    publishedAt: publishedRow?.published_at ?? null,
    hasUnpublishedChanges: published !== null && contentFingerprint(draft) !== contentFingerprint(published),
  }
}

/** Bản xem cho BÉ: chỉ từ BẢN XUẤT BẢN. Trả về null nếu truyện chưa có bản xuất bản. */
export function rowToReaderStory(row: StoryRow): Story | null {
  const publishedRow = (row.story_versions ?? []).find((v) => v.kind === 'published')
  if (!publishedRow) return null
  const content = contentOf(publishedRow)
  return {
    id: row.id,
    title: content.title,
    description: content.description,
    coverImage: imagePathToRef(row.cover_image),
    category: row.category,
    status: 'published',
    pages: content.pages,
    updatedAt: publishedRow.published_at ?? publishedRow.updated_at,
  }
}

/** Chuyển các trang của editor thành tham số jsonb cho hàm SQL admin_save_draft. */
export function pagesToRpcPayload(pages: StoryPage[]) {
  return pages.map((page) => ({
    blocks: [...page.blocks]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((block) =>
        block.type === 'text'
          ? { type: 'text', content: block.content }
          : { type: 'image', image_path: refToImagePath(block.imageUrl), alt: block.alt },
      ),
  }))
}
