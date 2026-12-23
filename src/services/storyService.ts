import { mockStories } from '@/features/stories/mock-data'
import type { ImageAsset } from '@/types/story'
import { listUploadedImages } from './imageService'
import { IS_SUPABASE } from '@/config/dataSource'
import { LocalStoryRepository } from './localStoryRepository'
import type { DraftUpdate, NewStoryInput, StoryRepository, WorkflowStatus } from './storyRepository'
import { SupabaseStoryRepository } from './supabaseStoryRepository'

export {
  AuthorizationError,
  CleanupError,
  ConfigError,
  InvalidStateError,
  NotFoundError,
  ChildSessionError,
  RateLimitedError,
  PdfImportError,
  StorageError,
  StoryIdTakenError,
} from './errors'
export type { DraftUpdate, NewStoryInput, WorkflowStatus } from './storyRepository'

/**
 * Điểm vào duy nhất để component đọc/ghi truyện. Nguồn dữ liệu chọn bằng VITE_DATA_SOURCE (xem config/dataSource):
 *   local    → LocalStoryRepository (localStorage + IndexedDB, dữ liệu demo trong trình duyệt)
 *   supabase → SupabaseStoryRepository (Postgres + RLS + Storage riêng tư)
 * Dữ liệu local KHÔNG tự động chuyển sang Supabase và không bị xóa khi đổi nguồn.
 */
const repository: StoryRepository = IS_SUPABASE ? new SupabaseStoryRepository() : new LocalStoryRepository()

// Khu vực của bé: chỉ bản xuất bản
export const listPublishedStories = () => repository.listPublishedStories()
export const getPublishedStory = (id: string) => repository.getPublishedStory(id)

// Khu vực admin: bản nháp
export const listStories = () => repository.listStories()
export const getStory = (id: string) => repository.getStory(id)
export const updateDraft = (id: string, update: DraftUpdate) => repository.updateDraft(id, update)
export const publishStory = (id: string) => repository.publish(id)
export const unpublishStory = (id: string) => repository.unpublish(id)
export const resetDraftToPublished = (id: string) => repository.resetDraftToPublished(id)
export const listReferencedImages = () => repository.listReferencedImages()

// Tạo truyện từ PDF (xem services/pdfImportService.ts)
export const createDraftStory = (input: NewStoryInput) => repository.createDraftStory(input)
export const setWorkflowStatus = (id: string, status: WorkflowStatus) => repository.setWorkflowStatus(id, status)
export const setStoryCover = (id: string, coverImage: string) => repository.setCoverImage(id, coverImage)
export const discardStory = (id: string) => repository.discardStory(id)

/** Danh mục hình có sẵn của ứng dụng (lấy từ dữ liệu mẫu, không đổi theo chỉnh sửa của người dùng). */
function listBuiltInAssets(): ImageAsset[] {
  const seen = new Map<string, ImageAsset>()
  for (const story of mockStories) {
    if (!seen.has(story.coverImage)) seen.set(story.coverImage, { url: story.coverImage, label: `Bìa: ${story.title}` })
    for (const page of story.pages) {
      for (const block of page.blocks) {
        if (block.type === 'image' && !seen.has(block.imageUrl)) {
          seen.set(block.imageUrl, { url: block.imageUrl, label: block.alt })
        }
      }
    }
  }
  return [...seen.values()]
}

/** Hình admin có thể chọn: ảnh đã tải lên (mới nhất trước) rồi tới hình có sẵn. */
export async function listImageAssets(): Promise<ImageAsset[]> {
  const uploaded = await listUploadedImages().catch(() => [])
  return [...uploaded.map((image) => ({ url: image.ref, label: image.name })), ...listBuiltInAssets()]
}
