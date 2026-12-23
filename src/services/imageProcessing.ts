import { ImageError } from './errors'

export const ACCEPTED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const MAX_INPUT_BYTES = 15 * 1024 * 1024
/** Cạnh dài nhất sau khi thu nhỏ; đủ nét cho màn hình đọc truyện, giúp ảnh chụp từ điện thoại không phình kho lưu trữ. */
export const MAX_DIMENSION = 1600
/** Ảnh đã nhỏ gọn thì giữ nguyên file gốc, không nén lại. */
const KEEP_ORIGINAL_BYTES = 1.5 * 1024 * 1024

/** Ảnh đã được chuẩn bị sẵn (ví dụ ảnh trang PDF) chỉ được giữ nguyên khi cạnh dài không vượt mức này. */
const KEEP_ORIGINAL_MAX_DIMENSION = 4096

export interface ProcessImageOptions {
  /**
   * Giữ NGUYÊN tệp (không thu nhỏ, không nén lại) khi nó hợp lệ và cạnh dài ≤ 4096 px. Dành cho ảnh đã được chuẩn bị đúng ngân sách ở nơi khác
   * (ảnh trang PDF: chữ nhỏ trong ảnh mất rõ nếu bị nén lossy lần hai). Vẫn kiểm tra loại và dung lượng, và ảnh phải đọc được.
   */
  keepOriginal?: boolean
}

export interface ProcessedImage {
  blob: Blob
  width: number
  height: number
}

/** Kiểm tra loại/dung lượng, đọc kích thước thật và thu nhỏ (giữ nguyên tỷ lệ) nếu cần. */
export async function processImageFile(file: File, options: ProcessImageOptions = {}): Promise<ProcessedImage> {
  if (!(ACCEPTED_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new ImageError('Chỉ nhận ảnh PNG, JPG hoặc WebP.')
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new ImageError(`Ảnh lớn hơn ${MAX_INPUT_BYTES / 1024 / 1024} MB. Hãy chọn ảnh nhỏ hơn.`)
  }

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch (cause) {
    throw new ImageError('Không đọc được ảnh này. File có thể bị hỏng.', { cause })
  }

  const { width, height } = bitmap
  if (options.keepOriginal && Math.max(width, height) <= KEEP_ORIGINAL_MAX_DIMENSION) {
    bitmap.close()
    return { blob: file, width, height }
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height))
  if (scale === 1 && file.size <= KEEP_ORIGINAL_BYTES) {
    bitmap.close()
    return { blob: file, width, height }
  }

  const targetWidth = Math.max(1, Math.round(width * scale))
  const targetHeight = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = targetWidth
  canvas.height = targetHeight
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    throw new ImageError('Trình duyệt không xử lý được ảnh này.')
  }
  context.drawImage(bitmap, 0, 0, targetWidth, targetHeight)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.85))
  if (!blob) throw new ImageError('Không thu nhỏ được ảnh này.')
  return { blob, width: targetWidth, height: targetHeight }
}
