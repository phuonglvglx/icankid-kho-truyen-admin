import type { AdminStory, Story } from '@/types/story'
import { callChildFunction } from './childAccess/childApi'
import { parseChildStory, parseChildStoryList } from './childAccess/childMapping'
import { AuthorizationError, InvalidStateError, NotFoundError, StoryIdTakenError } from './errors'
import { getSupabase } from './supabase/client'
import { mapSupabaseError, type SupabaseLikeError } from './supabase/errors'
import {
  imagePathToRef,
  pagesToRpcPayload,
  refToImagePath,
  rowToAdminStory,
  type StoryRow,
} from './supabase/mapping'
import type { DraftUpdate, NewStoryInput, StoryRepository, WorkflowStatus } from './storyRepository'

/**
 * StoryRepository trên Supabase (Postgres + RLS). Toàn bộ quyền được database kiểm tra; code ở đây không tự
 * quyết định ai được làm gì.
 *
 * - Bản nháp  = story_versions.kind 'draft';  bản xuất bản = kind 'published' (xem supabase/migrations).
 * - Ghi bản nháp / xuất bản / gỡ / đặt lại đều qua hàm SQL nguyên tử (admin_*), không ghi từng bảng từ trình duyệt.
 * - Quyền đọc của BÉ (mã truy cập nhóm) KHÔNG đi qua bảng: bé không có quyền gì trên database, chỉ gọi được Edge
 *   Function child-list-stories / child-get-story, nơi máy chủ kiểm tra phiên rồi mới đọc bản xuất bản.
 */

const VERSION_FIELDS =
  'kind, title, description, published_at, updated_at, story_pages(page_number, story_blocks(id, sort_order, type, content, image_path, alt))'
const ADMIN_SELECT = `id, category, cover_image, status, created_at, updated_at, story_versions(${VERSION_FIELDS})`
const PAGE_SIZE = 1000

const fail = (error: SupabaseLikeError, fallback?: string): never => {
  throw mapSupabaseError(error, fallback)
}

export class SupabaseStoryRepository implements StoryRepository {
  private get client() {
    return getSupabase()
  }

  /** Khu vực của BÉ: đi qua Edge Function (máy chủ kiểm tra phiên mã nhóm + nhóm được xem truyện nào). */
  async listPublishedStories(): Promise<Story[]> {
    return parseChildStoryList(await callChildFunction('child-list-stories'))
  }

  async getPublishedStory(id: string): Promise<Story> {
    const story = parseChildStory(await callChildFunction('child-get-story', { id }))
    if (!story) throw new NotFoundError('Không tìm thấy truyện này')
    return story
  }

  async listStories(): Promise<AdminStory[]> {
    const { data, error } = await this.client
      .from('stories')
      .select(ADMIN_SELECT)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    if (error) fail(error, 'Không tải được danh sách truyện.')
    return (data as unknown as StoryRow[]).map(rowToAdminStory)
  }

  async getStory(id: string): Promise<AdminStory> {
    const { data, error } = await this.client.from('stories').select(ADMIN_SELECT).eq('id', id).maybeSingle()
    if (error) fail(error, 'Không tải được truyện.')
    if (!data) throw new NotFoundError('Không tìm thấy truyện này')
    return rowToAdminStory(data as unknown as StoryRow)
  }

  async updateDraft(id: string, update: DraftUpdate): Promise<AdminStory> {
    const { error } = await this.client.rpc('admin_save_draft', {
      p_story_id: id,
      p_title: update.title ?? null,
      p_description: update.description ?? null,
      p_pages: update.pages ? pagesToRpcPayload(update.pages) : null,
    })
    if (error) fail(error, 'Không lưu được bản nháp.')
    return this.getStory(id)
  }

  async publish(id: string): Promise<AdminStory> {
    const { error } = await this.client.rpc('admin_publish', { p_story_id: id })
    if (error) fail(error, 'Không xuất bản được.')
    return this.getStory(id)
  }

  async unpublish(id: string): Promise<AdminStory> {
    const { error } = await this.client.rpc('admin_unpublish', { p_story_id: id })
    if (error) fail(error, 'Không gỡ xuất bản được.')
    return this.getStory(id)
  }

  async resetDraftToPublished(id: string): Promise<AdminStory> {
    const { error } = await this.client.rpc('admin_reset_draft_to_published', { p_story_id: id })
    if (error) fail(error, 'Không đặt lại được bản nháp.')
    return this.getStory(id)
  }

  /** Tạo truyện bằng RPC admin_create_story (nguyên tử: truyện + bản nháp rỗng, trạng thái 'processing'). */
  async createDraftStory(input: NewStoryInput): Promise<AdminStory> {
    const { error } = await this.client.rpc('admin_create_story', {
      p_id: input.id,
      p_category: input.category,
      p_title: input.title,
      p_description: input.description,
      p_cover_image: refToImagePath(input.coverImage),
    })
    if (error) {
      if (error.code === '23505') throw new StoryIdTakenError(input.id)
      fail(error, 'Không tạo được truyện.')
    }
    return this.getStory(input.id)
  }

  /** admin_set_story_status: database từ chối truyện đang xuất bản và không bao giờ đặt 'published'. */
  async setWorkflowStatus(id: string, status: WorkflowStatus): Promise<void> {
    const { error } = await this.client.rpc('admin_set_story_status', { p_story_id: id, p_status: status })
    if (error) {
      if (error.code === 'P0001') throw new InvalidStateError(error.message ?? 'Không đổi được trạng thái truyện.')
      fail(error, 'Không đổi được trạng thái truyện.')
    }
  }

  /** Ảnh bìa nằm trên bảng stories (không thuộc phiên bản nào); admin đã có quyền UPDATE theo migration 02. */
  async setCoverImage(id: string, coverImage: string): Promise<void> {
    const { data, error } = await this.client
      .from('stories')
      .update({ cover_image: refToImagePath(coverImage) })
      .eq('id', id)
      .select('id')
    if (error) fail(error, 'Không đổi được ảnh bìa.')
    if (!data || data.length === 0) throw new NotFoundError('Không tìm thấy truyện này')
  }

  /**
   * Hoàn tác / hủy truyện CHƯA xuất bản: xóa PDF gốc trong bucket riêng (nếu có), rồi xóa dòng truyện (các phiên bản và
   * story_sources bị xóa kéo theo). Chỉ xóa khi status ≠ 'published'; database cũng giữ bất biến xuất bản (migration 08).
   */
  async discardStory(id: string): Promise<void> {
    const { data: story, error: readError } = await this.client.from('stories').select('id, status').eq('id', id).maybeSingle()
    if (readError) fail(readError, 'Không đọc được truyện cần xóa.')
    if (!story) throw new NotFoundError('Không tìm thấy truyện này')
    if ((story as { status: string }).status === 'published') {
      throw new InvalidStateError('Truyện đang xuất bản nên không xóa được. Hãy gỡ xuất bản trước.')
    }

    const { data: source, error: sourceError } = await this.client.from('story_sources').select('path').eq('story_id', id).maybeSingle()
    if (sourceError) fail(sourceError, 'Không đọc được nguồn PDF của truyện.')
    if (source) {
      const { error: removeError } = await this.client.storage.from('story-pdfs').remove([(source as { path: string }).path])
      if (removeError) fail(removeError, 'Không xóa được PDF gốc trong kho lưu trữ.')
    }

    const { data: deleted, error: deleteError } = await this.client
      .from('stories')
      .delete()
      .eq('id', id)
      .neq('status', 'published')
      .select('id')
    if (deleteError) fail(deleteError, 'Không xóa được truyện.')
    if (!deleted || deleted.length === 0) throw new InvalidStateError('Không xóa được truyện (có thể vừa được xuất bản).')
  }

  /**
   * Mọi đường dẫn ảnh đang được dùng bởi BẤT KỲ bản nháp / bản xuất bản / ảnh bìa nào. Đọc theo từng trang
   * (PostgREST giới hạn số dòng mỗi lần); lỗi ở bất kỳ bước nào đều ném lỗi để việc dọn ảnh dừng lại.
   */
  async listReferencedImages(): Promise<ReadonlySet<string>> {
    // RLS trả về 0 dòng (không báo lỗi) cho người không phải admin. Nếu không chặn trước, "không thấy dòng nào"
    // sẽ bị hiểu nhầm thành "không có ảnh nào đang được dùng" và việc dọn ảnh sẽ xóa nhầm tất cả.
    const { data: isAdmin, error: adminError } = await this.client.rpc('is_admin')
    if (adminError) fail(adminError)
    if (isAdmin !== true) throw new AuthorizationError('Chỉ quản trị viên mới xem được danh sách ảnh đang dùng.')

    const refs = new Set<string>()

    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.client
        .from('story_blocks')
        .select('id, image_path')
        .eq('type', 'image')
        .not('image_path', 'is', null)
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error) fail(error, 'Không đọc được danh sách ảnh đang dùng.')
      for (const row of data as { image_path: string }[]) refs.add(imagePathToRef(row.image_path))
      if (!data || data.length < PAGE_SIZE) break
    }

    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.client
        .from('stories')
        .select('id, cover_image')
        .order('id', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error) fail(error, 'Không đọc được danh sách ảnh bìa.')
      for (const row of data as { cover_image: string }[]) refs.add(imagePathToRef(row.cover_image))
      if (!data || data.length < PAGE_SIZE) break
    }

    return refs
  }
}
