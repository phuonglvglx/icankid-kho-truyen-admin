import { fingerprintPixels, isMostlyBlank } from './imageAnalysis.ts'
import { encodeWithinBudget, isReducedAttempt, type ImageEncoder } from './imageBudget.ts'
import { toRgba, type PdfRawImage } from './pdfImageData.ts'
import type { EncodedImage, ImageBudget } from './types.ts'

/**
 * Phần phụ thuộc trình duyệt (canvas): chuyển ảnh PDF thành Blob WebP/JPEG nằm trong ngân sách dung lượng.
 * Chỉ chạy được trong trình duyệt; không có hàm nào tự chạm tới DOM khi được import (an toàn khi import trong Node).
 */

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

function context2d(canvas: AnyCanvas): Ctx {
  const ctx = canvas.getContext('2d') as Ctx | null
  if (!ctx) throw new Error('Trình duyệt không tạo được canvas 2D.')
  return ctx
}

async function canvasToBlob(canvas: AnyCanvas, mime: string, quality: number): Promise<Blob | null> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type: mime, quality })
  return new Promise((resolve) => (canvas as HTMLCanvasElement).toBlob(resolve, mime, quality))
}

/** Bộ mã hóa: vẽ nguồn lên nền TRẮNG ở kích thước đích rồi nén (ảnh trong suốt không bị đen khi sang JPEG). */
export function makeEncoder(draw: (ctx: Ctx, width: number, height: number) => void): ImageEncoder {
  return async (width, height, mime, quality) => {
    const canvas = makeCanvas(width, height)
    const ctx = context2d(canvas)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.imageSmoothingQuality = 'high'
    draw(ctx, width, height)
    return canvasToBlob(canvas, mime, quality)
  }
}

/** Đối tượng ảnh của PDF.js → canvas kích thước thật. null nếu không đọc được. */
export function rawImageToCanvas(image: PdfRawImage & { bitmap?: ImageBitmap }): AnyCanvas | null {
  const { width, height } = image
  if (!(width > 0) || !(height > 0)) return null
  const canvas = makeCanvas(width, height)
  const ctx = context2d(canvas)
  if (image.bitmap) {
    ctx.drawImage(image.bitmap, 0, 0)
    return canvas
  }
  const rgba = toRgba(image)
  if (!rgba) return null
  ctx.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
  return canvas
}

/** Mẫu nhỏ của canvas (tối đa `side` điểm mỗi cạnh) để phân tích nhanh. */
function sampleOf(canvas: AnyCanvas, side: number): { data: Uint8ClampedArray; width: number; height: number } {
  const ratio = Math.min(1, side / Math.max(canvas.width, canvas.height))
  const width = Math.max(1, Math.round(canvas.width * ratio))
  const height = Math.max(1, Math.round(canvas.height * ratio))
  const small = makeCanvas(width, height)
  const ctx = context2d(small)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(canvas, 0, 0, width, height)
  return { data: ctx.getImageData(0, 0, width, height).data, width, height }
}

export interface EncodeCanvasOptions {
  /** Đánh giá trang có gần như trắng không (cờ `blank` trong kết quả). Ảnh VẪN được nén thật để người gọi quyết định có giữ không. */
  detectBlank?: boolean
  /** Thang thử nén; mặc định ENCODE_ATTEMPTS. Ảnh trang dùng PAGE_ENCODE_ATTEMPTS (ưu tiên giữ độ phân giải cho chữ nhỏ). */
  attempts?: ReadonlyArray<{ scale: number; quality: number }>
}

/** Mẫu để nhận ra trang trắng: đủ lớn để nét chữ nhỏ không bị trung bình hóa thành "trắng" (xem isMostlyBlank). */
const BLANK_SAMPLE_SIDE = 640
const BLANK_MAX_SAMPLES = 400_000
const BLANK_MAX_NON_BLANK_RATIO = 0.0002

/** Nén canvas thành ảnh nằm trong ngân sách; null nếu không vừa. */
export async function encodeCanvas(canvas: AnyCanvas, budget: ImageBudget, options: EncodeCanvasOptions = {}): Promise<EncodedImage | null> {
  const sample = sampleOf(canvas, 64)
  const fingerprint = fingerprintPixels(sample.data, sample.width, sample.height)
  const blank = options.detectBlank ? isMostlyBlank(sampleOf(canvas, BLANK_SAMPLE_SIDE).data, BLANK_MAX_SAMPLES, BLANK_MAX_NON_BLANK_RATIO) : undefined
  const fitted = await encodeWithinBudget(
    makeEncoder((ctx, w, h) => ctx.drawImage(canvas, 0, 0, w, h)),
    { width: canvas.width, height: canvas.height },
    budget,
    options.attempts,
  )
  if (!fitted) return null
  return {
    blob: fitted.blob,
    mimeType: fitted.mimeType,
    width: fitted.width,
    height: fitted.height,
    fingerprint,
    ...(blank === undefined ? {} : { blank }),
    ...(isReducedAttempt(fitted) ? { reduced: { scale: fitted.scale, quality: fitted.quality } } : {}),
  }
}
