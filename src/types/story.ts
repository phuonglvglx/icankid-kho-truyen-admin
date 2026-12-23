/**
 * Mô hình dữ liệu truyện.
 * Thiết kế để ánh xạ trực tiếp sang database ở bước sau:
 *   StoryRecord → bảng stories (+ story_versions: một bản nháp, một bản xuất bản)
 *   StoryPage   → bảng story_pages  (version_id, page_number)
 *   StoryBlock  → bảng story_blocks (page_id, sort_order, type, content / image_path, alt)
 */

export type StoryStatus = 'draft' | 'processing' | 'review' | 'published'

export type CategoryId = 'animals' | 'lessons' | 'adventure' | 'fairy-tale'

export interface TextBlock {
  id: string
  type: 'text'
  content: string
  sortOrder: number
}

export interface ImageBlock {
  id: string
  type: 'image'
  imageUrl: string
  /** Mô tả hình cho trình đọc màn hình. */
  alt: string
  sortOrder: number
}

export type StoryBlock = TextBlock | ImageBlock

export interface StoryPage {
  pageNumber: number
  blocks: StoryBlock[]
}

/**
 * Story = "bản xem" của một truyện: nội dung + thông tin chung. Giao diện của bé nhận Story dựng từ
 * BẢN XUẤT BẢN; editor/admin nhận AdminStory dựng từ BẢN NHÁP.
 */
export interface Story {
  id: string
  title: string
  description: string
  coverImage: string
  category: CategoryId
  /** Với giao diện của bé luôn là 'published'. Với admin: published khi đang có bản xuất bản. */
  status: StoryStatus
  pages: StoryPage[]
  /** ISO 8601. Bản xem của bé: thời điểm xuất bản. Bản admin: lần sửa nháp gần nhất. */
  updatedAt: string
}

/** Nội dung có thể có hai phiên bản (nháp / xuất bản). */
export interface StoryContent {
  title: string
  description: string
  pages: StoryPage[]
}

export interface PublishedVersion extends StoryContent {
  /** ISO 8601 */
  publishedAt: string
}

/**
 * Bản ghi lưu trữ của một truyện: thông tin chung + HAI phiên bản nội dung tách biệt.
 * Ánh xạ Supabase: stories (id, category, cover_image, status) + story_versions
 * (story_id, kind = 'draft' | 'published', title, description, published_at) với story_pages / story_blocks
 * thuộc về một version. Mỗi truyện có tối đa một version draft và một version published.
 */
export interface StoryRecord {
  id: string
  category: CategoryId
  coverImage: string
  /** Bất biến: 'published' khi và chỉ khi `published !== null`. Ngược lại là trạng thái quy trình của bản nháp. */
  status: StoryStatus
  draft: StoryContent
  /** ISO 8601, lần sửa bản nháp gần nhất. */
  draftUpdatedAt: string
  /** null = chưa từng xuất bản hoặc đã gỡ: bé không đọc được. */
  published: PublishedVersion | null
}

/** Bản nháp của truyện (cho admin/editor) kèm tình trạng so với bản xuất bản. */
export interface AdminStory extends Story {
  hasPublished: boolean
  publishedAt: string | null
  /** Có bản xuất bản và bản nháp đang khác bản xuất bản. */
  hasUnpublishedChanges: boolean
}

/** Hình có sẵn để admin chọn khi thêm/đổi hình trong Preview Editor. */
export interface ImageAsset {
  url: string
  label: string
}
