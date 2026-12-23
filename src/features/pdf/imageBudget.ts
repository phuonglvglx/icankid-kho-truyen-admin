import type { ImageBudget } from './types.ts'

/**
 * Đưa ảnh vào ngân sách dung lượng TRƯỚC KHI tải lên Storage. Bộ mã hóa (canvas) được truyền vào nên logic kiểm thử được
 * mà không cần trình duyệt. Thứ tự thử: giữ kích thước, giảm chất lượng; rồi giảm kích thước. WebP trước, JPEG nếu trình duyệt
 * không mã hóa được WebP (canvas.toBlob lặng lẽ trả PNG khi không hỗ trợ).
 */

export type EncodeMime = 'image/webp' | 'image/jpeg'
export type ImageEncoder = (width: number, height: number, mimeType: EncodeMime, quality: number) => Promise<Blob | null>

const ACCEPTED_OUTPUT = ['image/webp', 'image/jpeg', 'image/png']

export const ENCODE_ATTEMPTS: ReadonlyArray<{ scale: number; quality: number }> = [
  { scale: 1, quality: 0.9 },
  { scale: 1, quality: 0.8 },
  { scale: 1, quality: 0.65 },
  { scale: 0.75, quality: 0.7 },
  { scale: 0.5, quality: 0.7 },
  { scale: 0.35, quality: 0.6 },
]

/**
 * Thang nén cho ẢNH TRANG (chữ nằm trong ảnh): giảm chất lượng nhẹ trước, chỉ thu nhỏ khi bắt buộc và không bao giờ nhỏ hơn 55% (chữ nhỏ mất
 * rõ khi thu nhỏ mạnh). Chất lượng không xuống dưới 0,74 để tránh viền nhiễu quanh nét chữ. Ảnh phải giảm so với (1, ≥ 0,8) thì người gọi báo cho admin.
 */
export const PAGE_ENCODE_ATTEMPTS: ReadonlyArray<{ scale: number; quality: number }> = [
  { scale: 1, quality: 0.9 },
  { scale: 1, quality: 0.82 },
  { scale: 1, quality: 0.74 },
  { scale: 0.85, quality: 0.8 },
  { scale: 0.7, quality: 0.8 },
  { scale: 0.55, quality: 0.8 },
]

/** Ảnh đã bị giảm chất lượng hoặc độ phân giải so với mức tốt nhất (1, 0,8 trở lên)? */
export const isReducedAttempt = (attempt: { scale: number; quality: number }): boolean => attempt.scale < 1 || attempt.quality < 0.8

/** Thu nhỏ (giữ tỷ lệ) để cạnh dài nhất ≤ maxDimension; không bao giờ phóng to. */
export function scaleToFit(width: number, height: number, maxDimension: number): { width: number; height: number } {
  const scale = Math.min(1, maxDimension / Math.max(width, height, 1))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

export interface FittedImage {
  blob: Blob
  mimeType: string
  width: number
  height: number
  /** Mức đã dùng: hệ số thu nhỏ (1 = giữ nguyên) và chất lượng nén. */
  scale: number
  quality: number
}

/** Trả về ảnh đầu tiên nằm trong ngân sách, hoặc null nếu không cách nào nén vừa (người gọi phải báo và bỏ qua ảnh). */
export async function encodeWithinBudget(
  encoder: ImageEncoder,
  source: { width: number; height: number },
  budget: ImageBudget,
  attempts: ReadonlyArray<{ scale: number; quality: number }> = ENCODE_ATTEMPTS,
): Promise<FittedImage | null> {
  if (!(source.width > 0) || !(source.height > 0)) return null
  const base = scaleToFit(source.width, source.height, budget.maxDimension)
  let webpWorks = true
  for (const attempt of attempts) {
    const width = Math.max(1, Math.round(base.width * attempt.scale))
    const height = Math.max(1, Math.round(base.height * attempt.scale))
    for (const mime of ['image/webp', 'image/jpeg'] as const) {
      if (mime === 'image/webp' && !webpWorks) continue
      let blob: Blob | null = null
      try {
        blob = await encoder(width, height, mime, attempt.quality)
      } catch {
        blob = null
      }
      if (!blob || blob.size === 0) continue
      if (mime === 'image/webp' && blob.type !== 'image/webp') webpWorks = false // trình duyệt trả định dạng khác
      if (!ACCEPTED_OUTPUT.includes(blob.type)) continue
      if (blob.size <= budget.maxBytes) return { blob, mimeType: blob.type, width, height, scale: attempt.scale, quality: attempt.quality }
      if (mime === 'image/webp' && webpWorks) break // WebP đã chạy mà vẫn quá nặng: thử mức nén/kích thước tiếp theo, không thử JPEG ở mức này
    }
  }
  return null
}
