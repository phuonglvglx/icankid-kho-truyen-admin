import type { AdminStory, CategoryId, Story, StoryPage } from '@/types/story'

/**
 * Hợp đồng nguồn dữ liệu truyện. Component chỉ biết interface này (qua storyService),
 * không biết dữ liệu nằm ở đâu.
 *
 * Mỗi truyện có HAI phiên bản nội dung độc lập: bản nháp (admin sửa) và bản xuất bản (bé đọc).
 * Chỉ publish() / unpublish() / resetDraftToPublished() mới tác động qua lại giữa hai bản;
 * lưu nháp (updateDraft) không bao giờ đụng tới bản xuất bản.
 *
 * Bản cài đặt hiện có: LocalStoryRepository (localStorage). Bước sau thêm SupabaseStoryRepository:
 *   - listPublishedStories / getPublishedStory → đọc version kind = 'published' (RLS cho phép phiên của bé)
 *   - listStories / getStory / updateDraft     → đọc/ghi version kind = 'draft' (chỉ admin)
 *   - publish                                  → sao chép draft sang published trong một transaction
 *   - listReferencedImages                     → select image_path từ mọi story_blocks của cả hai version
 */

/** Các trường của bản nháp được phép cập nhật. */
export interface DraftUpdate {
  title?: string
  description?: string
  pages?: StoryPage[]
}

/** Dữ liệu để tạo một truyện mới ở trạng thái 'processing' với bản nháp RỖNG (nội dung được ghi sau bằng updateDraft). */
export interface NewStoryInput {
  /** Slug dùng trong URL (/story/:id): ^[a-z0-9][a-z0-9-]{0,79}$. */
  id: string
  category: CategoryId
  title: string
  description: string
  /** Tham chiếu ảnh bìa: ảnh tĩnh ("/illustrations/…") hoặc ảnh tải lên ("sb:…" / "idb:…"). */
  coverImage: string
}

/** Trạng thái quy trình của BẢN NHÁP mà admin được đặt tay. 'published' chỉ đổi qua publish()/unpublish(). */
export type WorkflowStatus = 'draft' | 'processing' | 'review'

export interface StoryRepository {
  // ── Khu vực của bé: CHỈ bản xuất bản ──
  listPublishedStories(): Promise<Story[]>
  /** Ném NotFoundError nếu truyện chưa từng xuất bản (hoặc đã gỡ). */
  getPublishedStory(id: string): Promise<Story>

  // ── Khu vực admin: bản nháp ──
  listStories(): Promise<AdminStory[]>
  getStory(id: string): Promise<AdminStory>
  /** Chỉ cập nhật bản nháp. Không đổi trạng thái, không đổi bản xuất bản. */
  updateDraft(id: string, update: DraftUpdate): Promise<AdminStory>
  /** Thay bản xuất bản bằng bản sao của bản nháp hiện tại. Ném InvalidStateError nếu nháp rỗng. */
  publish(id: string): Promise<AdminStory>
  /** Gỡ bản xuất bản (bé không đọc được nữa). Bản nháp giữ nguyên. */
  unpublish(id: string): Promise<AdminStory>
  /** Đặt bản nháp = bản sao của bản xuất bản. Bản xuất bản không đổi. Ném InvalidStateError nếu chưa xuất bản. */
  resetDraftToPublished(id: string): Promise<AdminStory>

  // ── Tạo truyện từ PDF (admin) ──
  /** Tạo truyện ở trạng thái 'processing' với bản nháp rỗng. Ném StoryIdTakenError nếu id đã có. */
  createDraftStory(input: NewStoryInput): Promise<AdminStory>
  /** Đặt trạng thái quy trình. Ném InvalidStateError nếu truyện đang xuất bản. Không bao giờ đặt 'published'. */
  setWorkflowStatus(id: string, status: WorkflowStatus): Promise<void>
  /** Đổi ảnh bìa (thuộc truyện, KHÔNG nằm trong bản nháp/bản xuất bản nên áp dụng ngay). */
  setCoverImage(id: string, coverImage: string): Promise<void>
  /**
   * Xóa một truyện CHƯA xuất bản (dùng để hoàn tác nhập PDF dở dang). Ném InvalidStateError nếu đang xuất bản. Không xóa ảnh
   * (công cụ dọn ảnh không dùng lo việc đó) nhưng xóa PDF gốc của truyện nếu có.
   */
  discardStory(id: string): Promise<void>

  /**
   * Mọi tham chiếu ảnh đang được bất kỳ bản nháp / bản xuất bản / ảnh bìa nào dùng.
   * PHẢI ném lỗi nếu không đọc chắc chắn được (để việc dọn ảnh dừng lại thay vì đoán).
   */
  listReferencedImages(): Promise<ReadonlySet<string>>
}
