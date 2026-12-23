import type { ResolvedImageData } from '../imageStore'
import { SUPABASE_IMAGE_PREFIX } from '../imageStore'
import { callChildFunction } from './childApi'

/**
 * Ảnh cho BÉ: xin URL ký ngắn hạn từ Edge Function issue-story-image-url (máy chủ kiểm tra phiên và chỉ cấp cho ảnh
 * thuộc truyện đã xuất bản mà nhóm được xem). Gom nhiều yêu cầu trong cùng một nhịp thành một lần gọi để không
 * tốn lượt; lưu tạm trong bộ nhớ tới gần lúc hết hạn. URL đã ký vẫn dùng được tới khi hết hạn dù phiên bị thu hồi.
 */

interface IssuedImage {
  path: string
  url: string
  width: number
  height: number
  expiresAt: string
}

const BATCH_MS = 15
const MAX_PER_CALL = 50
const REFRESH_BEFORE_MS = 30_000

const cache = new Map<string, { data: ResolvedImageData; expiresAt: number }>()
let pending = new Map<string, Array<(data: ResolvedImageData | null) => void>>()
let timer: ReturnType<typeof setTimeout> | null = null

async function flush() {
  timer = null
  const batch = pending
  pending = new Map()
  const paths = [...batch.keys()]
  for (let i = 0; i < paths.length; i += MAX_PER_CALL) {
    const chunk = paths.slice(i, i + MAX_PER_CALL)
    try {
      const { images } = await callChildFunction<{ images: IssuedImage[] }>('issue-story-image-url', { paths: chunk })
      const byPath = new Map((images ?? []).map((img) => [img.path, img]))
      for (const path of chunk) {
        const img = byPath.get(path)
        const data = img ? { url: img.url, width: img.width, height: img.height } : null
        if (img && data) cache.set(path, { data, expiresAt: Date.parse(img.expiresAt) || Date.now() + 60_000 })
        batch.get(path)?.forEach((resolve) => resolve(data))
      }
    } catch {
      for (const path of chunk) batch.get(path)?.forEach((resolve) => resolve(null))
    }
  }
}

/** Phân giải "sb:uploads/…" thành URL ký cho bé; null nếu không được phép / không có. */
export function resolveChildImage(ref: string): Promise<ResolvedImageData | null> {
  if (!ref.startsWith(SUPABASE_IMAGE_PREFIX)) return Promise.resolve(null)
  const path = ref.slice(SUPABASE_IMAGE_PREFIX.length)
  const hit = cache.get(path)
  if (hit && hit.expiresAt - Date.now() > REFRESH_BEFORE_MS) return Promise.resolve(hit.data)
  return new Promise((resolve) => {
    const waiters = pending.get(path) ?? []
    waiters.push(resolve)
    pending.set(path, waiters)
    timer ??= setTimeout(() => void flush(), BATCH_MS)
  })
}

/** Một URL ký mới cấp cho preload (không qua bộ nhớ tạm ở trên). */
export interface IssuedChildImage {
  url: string
  width: number
  height: number
  /** Epoch ms. */
  expiresAt: number
}

/**
 * Xin URL ký MỚI cho nhiều ảnh (bỏ qua bộ nhớ tạm của trình hiển thị từng ảnh), dùng cho preload cả truyện.
 * Mỗi lượt gọi tối đa 50 ảnh; nhiều hơn thì tự chia. Ảnh máy chủ không cấp (không thuộc truyện đã xuất bản/không có
 * quyền) vắng mặt trong kết quả. `signal` hủy các lượt gọi đang chờ. Không ghi log URL (chứa token).
 */
export async function issueChildImageUrls(paths: readonly string[], signal?: AbortSignal): Promise<Map<string, IssuedChildImage>> {
  const out = new Map<string, IssuedChildImage>()
  for (let i = 0; i < paths.length; i += MAX_PER_CALL) {
    const chunk = paths.slice(i, i + MAX_PER_CALL)
    const { images } = await callChildFunction<{ images: IssuedImage[] }>('issue-story-image-url', { paths: chunk }, signal)
    for (const img of images ?? []) {
      if (typeof img?.path !== 'string' || typeof img.url !== 'string' || !chunk.includes(img.path)) continue
      out.set(img.path, {
        url: img.url,
        width: img.width,
        height: img.height,
        expiresAt: Date.parse(img.expiresAt) || Date.now() + 60_000,
      })
    }
  }
  return out
}

/** Gọi khi thoát/đổi phiên: bỏ URL đang nhớ. */
export function clearChildImageCache() {
  cache.clear()
}
