import { IS_SUPABASE } from '@/config/dataSource'
import { CleanupError } from './errors'
import { getLeasedImageRefs } from './editorLeaseService'
import { listUploadedImages, removeImage } from './imageService'
import type { StoredImageInfo } from './imageStore'
import { clearStoredStories, getStoredStoriesSize } from './localStoryRepository'
import { listReferencedImages, listStories } from './storyService'

export { checkStoredData, clearDataBackups, dismissDataNotice, getDataNotices, hasDataBackups } from './localStoryRepository'
export type { DataNotice } from './localStoryRepository'

/**
 * Công cụ quản lý dữ liệu demo trong trình duyệt: thống kê, dọn ảnh không dùng, khôi phục dữ liệu mẫu.
 * Chỉ dành cho bản demo; bước Supabase sẽ không cần file này.
 */

/** Ảnh tải lên chưa được dùng nhưng còn mới (dưới mức này) luôn được giữ lại. */
export const IMAGE_GRACE_MS = 10 * 60 * 1000

export interface StorageSummary {
  storyCount: number
  storiesBytes: number
  imageCount: number
  imageBytes: number
  /** Số ảnh tải lên không còn bản nháp / bản xuất bản nào dùng (chưa tính ân hạn và editor đang mở). */
  unusedImageCount: number
}

export async function getStorageSummary(): Promise<StorageSummary> {
  const [stories, images, referenced] = await Promise.all([
    listStories(),
    listUploadedImages().catch(() => [] as StoredImageInfo[]),
    listReferencedImages().catch(() => null),
  ])
  return {
    storyCount: stories.length,
    storiesBytes: IS_SUPABASE ? 0 : getStoredStoriesSize(),
    imageCount: images.length,
    imageBytes: images.reduce((sum, image) => sum + image.size, 0),
    unusedImageCount: referenced ? images.filter((image) => !referenced.has(image.ref)).length : 0,
  }
}

export interface CleanupPlan {
  /** Ảnh sẽ bị xóa nếu admin xác nhận. */
  candidates: StoredImageInfo[]
  bytes: number
  /** Giữ lại vì còn nằm trong bản nháp / bản xuất bản / ảnh bìa. */
  keptInUse: number
  /** Giữ lại vì một editor đang mở (có thể ở tab khác) đang dùng, kể cả ảnh chưa lưu. */
  keptByEditor: number
  /** Giữ lại vì mới tải lên (dưới thời gian ân hạn). */
  keptByGrace: number
}

interface Inspection {
  images: StoredImageInfo[]
  referenced: ReadonlySet<string>
  leased: ReadonlySet<string>
}

/**
 * Thu thập mọi thông tin cần để quyết định xóa ảnh. Nếu BẤT KỲ thông tin nào không đọc chắc chắn được
 * thì ném CleanupError (không xóa gì), vì giữ lại thừa vẫn an toàn hơn xóa nhầm.
 *
 * Thứ tự quan trọng: đọc hợp đồng của editor TRƯỚC, bản đã lưu SAU. Nếu một editor vừa lưu rồi đóng giữa
 * hai lần đọc thì ảnh của nó vẫn xuất hiện ở ít nhất một trong hai nguồn.
 */
async function inspect(): Promise<Inspection> {
  try {
    const leased = getLeasedImageRefs()
    const [images, referenced] = await Promise.all([listUploadedImages(), listReferencedImages()])
    return { images, referenced, leased }
  } catch (error) {
    const detail = error instanceof Error ? ` Chi tiết: ${error.message}` : ''
    throw new CleanupError(`Không xác định được chắc chắn ảnh nào đang được dùng nên chưa xóa ảnh nào.${detail}`, {
      cause: error,
    })
  }
}

function classify(image: StoredImageInfo, { referenced, leased }: Inspection, now: number) {
  if (referenced.has(image.ref)) return 'in-use' as const
  if (leased.has(image.ref)) return 'editor' as const
  if (now - image.createdAt < IMAGE_GRACE_MS) return 'grace' as const
  return 'unused' as const
}

/** Pha 1: tính xem sẽ xóa những ảnh nào (chưa xóa gì). Ném CleanupError nếu không chắc chắn. */
export async function planImageCleanup(now = Date.now()): Promise<CleanupPlan> {
  const inspection = await inspect()
  const plan: CleanupPlan = { candidates: [], bytes: 0, keptInUse: 0, keptByEditor: 0, keptByGrace: 0 }
  for (const image of inspection.images) {
    const kind = classify(image, inspection, now)
    if (kind === 'unused') {
      plan.candidates.push(image)
      plan.bytes += image.size
    } else if (kind === 'in-use') plan.keptInUse++
    else if (kind === 'editor') plan.keptByEditor++
    else plan.keptByGrace++
  }
  return plan
}

export interface CleanupResult {
  removed: number
  bytes: number
  /** Ảnh có trong kế hoạch nhưng được giữ lại vì ngay trước khi xóa đã có nơi dùng tới. */
  skipped: number
}

/**
 * Pha 2: sau khi admin xác nhận. KIỂM TRA LẠI toàn bộ ngay trước khi xóa (trạng thái có thể đã đổi từ lúc
 * lập kế hoạch, ví dụ một editor ở tab khác vừa chọn lại một ảnh) và chỉ xóa ảnh vẫn thật sự không dùng.
 */
export async function executeImageCleanup(plan: CleanupPlan, now = Date.now()): Promise<CleanupResult> {
  const inspection = await inspect()
  const current = new Map(inspection.images.map((image) => [image.ref, image]))
  const result: CleanupResult = { removed: 0, bytes: 0, skipped: 0 }
  for (const planned of plan.candidates) {
    const image = current.get(planned.ref)
    if (!image) continue // đã bị xóa từ trước
    if (classify(image, inspection, now) !== 'unused') {
      result.skipped++
      continue
    }
    await removeImage(image.ref)
    result.removed++
    result.bytes += image.size
  }
  return result
}

/** Xóa toàn bộ chỉnh sửa và ảnh đã tải lên, quay về dữ liệu mẫu ban đầu (các bản sao lưu dữ liệu cũ được giữ lại). */
export async function resetDemoData(): Promise<void> {
  if (IS_SUPABASE) throw new CleanupError('Khôi phục dữ liệu mẫu chỉ dùng cho chế độ demo local, không áp dụng cho dữ liệu trên Supabase.')
  clearStoredStories()
  for (const image of await listUploadedImages()) await removeImage(image.ref)
}
