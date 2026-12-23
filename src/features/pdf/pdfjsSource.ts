import type * as PdfjsLib from 'pdfjs-dist'
import { encodeCanvas, makeCanvas, rawImageToCanvas } from './canvasImages.ts'
import { PAGE_ENCODE_ATTEMPTS } from './imageBudget.ts'
import { PdfExtractionError } from './pdfErrors.ts'
import type { PdfRawImage } from './pdfImageData.ts'
import type {
  EncodedImage,
  ImageBudget,
  ImageCandidate,
  PageContent,
  PdfDocumentSource,
  PdfPageSource,
  RawTextItem,
} from './types.ts'

/**
 * Nguồn dữ liệu PDF thật dựa trên PDF.js. Chạy hoàn toàn Ở TRÌNH DUYỆT của admin: không gửi PDF đi đâu để phân tích.
 * Không chạy script trong PDF (PDF.js không có trình chạy JS khi không dùng bộ viewer), tắt XFA, giới hạn kích thước ảnh giải mã.
 */

export type PdfjsModule = typeof PdfjsLib

export interface PdfjsAssetUrls {
  cMapUrl?: string
  standardFontDataUrl?: string
  wasmUrl?: string
  iccUrl?: string
}

/**
 * Ảnh lớn hơn số điểm ảnh này không được giải mã (để không làm cạn bộ nhớ). PDF.js LOẠI HẲN ảnh vượt mức này khỏi trang (không vẽ, chỉ ghi
 * cảnh báo trong nhật ký của worker, không báo ra ngoài được) nên mức này phải đủ cao cho bản quét thật: A4 600 dpi ≈ 35 triệu điểm ảnh,
 * A3 600 dpi ≈ 70 triệu. 80 triệu ≈ 8900×8900 (bộ nhớ giải mã khoảng 320 MB, chỉ khi PDF thật sự có ảnh cỡ đó).
 */
const MAX_DECODE_PIXELS = 80_000_000
const OBJECT_TIMEOUT_MS = 10_000
const SNAPSHOT_RENDER_MS = 30_000

type Matrix = [number, number, number, number, number, number]
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
/** Nhân ma trận theo quy ước PDF: điểm' = điểm × m × cũ. */
const concat = (m: ArrayLike<number>, c: Matrix): Matrix => [
  m[0] * c[0] + m[1] * c[2],
  m[0] * c[1] + m[1] * c[3],
  m[2] * c[0] + m[3] * c[2],
  m[2] * c[1] + m[3] * c[3],
  m[4] * c[0] + m[5] * c[2] + c[4],
  m[4] * c[1] + m[5] * c[3] + c[5],
]

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

const withTimeout = <T>(promise: Promise<T>, ms: number, what: string): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what}: quá thời gian`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      },
    )
  })

function mapOpenError(error: unknown): PdfExtractionError {
  const name = isRecord(error) && typeof error.name === 'string' ? error.name : ''
  if (name === 'PasswordException') {
    return new PdfExtractionError('encrypted', 'PDF này có mật khẩu bảo vệ. Hãy bỏ mật khẩu rồi tải lại.', { cause: error })
  }
  return new PdfExtractionError('invalid', 'Không đọc được file PDF này. File có thể bị hỏng hoặc không đúng định dạng.', { cause: error })
}

export async function openPdfjsDocument(lib: PdfjsModule, bytes: Uint8Array, assets: PdfjsAssetUrls = {}): Promise<PdfDocumentSource> {
  const task = lib.getDocument({
    // PDF.js chuyển (làm rỗng) bộ đệm này sang worker: đưa BẢN SAO để người gọi còn dữ liệu gốc (tải lên Storage, băm).
    data: new Uint8Array(bytes),
    verbosity: 0,
    enableXfa: false,
    stopAtErrors: false,
    maxImageSize: MAX_DECODE_PIXELS,
    ...assets,
  })
  let pdf: PdfjsLib.PDFDocumentProxy
  try {
    pdf = await task.promise
  } catch (error) {
    void task.destroy().catch(() => undefined)
    throw mapOpenError(error)
  }

  return {
    pageCount: pdf.numPages,
    async getPage(pageNumber) {
      return makePageSource(lib, await pdf.getPage(pageNumber))
    },
    async destroy() {
      await task.destroy().catch(() => undefined)
    },
  }
}

function makePageSource(lib: PdfjsModule, page: PdfjsLib.PDFPageProxy): PdfPageSource {
  const viewport = page.getViewport({ scale: 1 })
  const OPS = lib.OPS as Record<string, number>
  // key → cách lấy đối tượng ảnh (đối tượng của trang / đối tượng chung / ảnh nội tuyến)
  const decoders = new Map<string, () => Promise<PdfRawImage & { bitmap?: ImageBitmap }>>()

  const getObject = (id: string): Promise<unknown> => {
    const store = id.startsWith('g_') ? page.commonObjs : page.objs
    return withTimeout(
      new Promise<unknown>((resolve, reject) => {
        if (store.has(id)) {
          try {
            resolve(store.get(id))
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)))
          }
        } else {
          store.get(id, resolve, reject)
        }
      }),
      OBJECT_TIMEOUT_MS,
      'đối tượng ảnh',
    )
  }

  const point = (m: Matrix, u: number, v: number): [number, number] => {
    const x = m[0] * u + m[2] * v + m[4]
    const y = m[1] * u + m[3] * v + m[5]
    return viewport.convertToViewportPoint(x, y) as [number, number]
  }

  return {
    width: viewport.width,
    height: viewport.height,

    async getTextItems(): Promise<RawTextItem[]> {
      const content = await page.getTextContent()
      const items: RawTextItem[] = []
      for (const item of content.items) {
        if (!('str' in item)) continue
        const [a, b, , , e, f] = item.transform as number[]
        const [x, y] = viewport.convertToViewportPoint(e, f)
        items.push({ str: item.str, x, y, width: item.width, fontSize: Math.hypot(a, b) || item.height, hasEOL: !!item.hasEOL })
      }
      return items
    },

    async inspectContent(): Promise<PageContent> {
      const { fnArray, argsArray } = await page.getOperatorList()
      const numbers = (names: string[]) => new Set(names.map((name) => OPS[name]).filter((v) => Number.isInteger(v)))
      // thao tác TÔ/VẼ trực tiếp (ccũng là tên thao tác con bên trong constructPath ở PDF.js mới)
      const paintOps = numbers(['fill', 'eoFill', 'stroke', 'closeStroke', 'fillStroke', 'eoFillStroke', 'closeFillStroke', 'closeEOFillStroke'])
      const vectorOps = numbers([
        'shadingFill', 'paintImageMaskXObject', 'paintImageMaskXObjectGroup', 'paintImageMaskXObjectRepeat', 'paintSolidColorImageMask', 'paintImageXObjectRepeat',
      ])
      const images: ImageCandidate[] = []
      let painted = false
      let ctm: Matrix = IDENTITY
      const stack: Matrix[] = []
      let inline = 0

      const addImage = (key: string, pixelWidth: number, pixelHeight: number) => {
        const corners = [point(ctm, 0, 0), point(ctm, 1, 0), point(ctm, 0, 1), point(ctm, 1, 1)]
        const xs = corners.map((c) => c[0])
        const ys = corners.map((c) => c[1])
        const x = Math.min(...xs)
        const y = Math.min(...ys)
        images.push({ key, x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y, pixelWidth, pixelHeight })
      }

      for (let i = 0; i < fnArray.length; i++) {
        const fn = fnArray[i]
        const args = argsArray[i] as unknown[] | null
        if (fn === OPS.save) stack.push(ctm)
        else if (fn === OPS.restore) ctm = stack.pop() ?? ctm
        else if (fn === OPS.transform && args) ctm = concat(args as number[], ctm)
        else if (fn === OPS.paintFormXObjectBegin && args) {
          stack.push(ctm)
          if (Array.isArray(args[0])) ctm = concat(args[0] as number[], ctm)
        } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm
        else if (fn === OPS.paintImageXObject && args) {
          painted = true
          const id = String(args[0])
          const w = Number(args[1])
          const h = Number(args[2])
          decoders.set(id, async () => (await getObject(id)) as PdfRawImage & { bitmap?: ImageBitmap })
          addImage(id, w, h)
        } else if (fn === OPS.paintInlineImageXObject && args && isRecord(args[0])) {
          painted = true
          const img = args[0] as unknown as PdfRawImage & { bitmap?: ImageBitmap }
          const key = `inline-${++inline}`
          decoders.set(key, async () => img)
          addImage(key, Number(img.width), Number(img.height))
        } else if (fn === OPS.constructPath && args) {
          // PDF.js mới gộp đường nét + thao tác tô/vẽ vào một lệnh: args[0] là thao tác (clip dùng endPath nên không tính)
          if (paintOps.has(Number(args[0]))) painted = true
        } else if (vectorOps.has(fn) || paintOps.has(fn)) painted = true
      }
      return { images, hasPaintedContent: painted }
    },

    async encodeImage(candidate: ImageCandidate, budget: ImageBudget): Promise<EncodedImage | null> {
      const decode = decoders.get(candidate.key)
      if (!decode) return null
      if (candidate.pixelWidth * candidate.pixelHeight > MAX_DECODE_PIXELS) return null
      const canvas = rawImageToCanvas(await decode())
      return canvas ? encodeCanvas(canvas, budget) : null
    },

    async renderSnapshot(budget: ImageBudget): Promise<EncodedImage | null> {
      // Ảnh của CẢ trang đúng như PDF.js vẽ khi mở tệp: mọi lớp (chữ, vector, mặt nạ, ảnh trong suốt, annotation có hình). Khung = khung nhìn của trang
      // (đã tính xoay và CropBox) nên tỷ lệ ảnh = tỷ lệ trang. Cạnh dài mặc định ≤ budget.maxDimension (1600 px); không phóng quá 3 lần.
      const base = page.getViewport({ scale: 1 })
      const scale = Math.min(3, budget.maxDimension / Math.max(base.width, base.height))
      const view = page.getViewport({ scale })
      const canvas = makeCanvas(Math.max(1, Math.round(view.width)), Math.max(1, Math.round(view.height)))
      const task = page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        viewport: view,
        background: 'rgb(255,255,255)',
        annotationMode: lib.AnnotationMode.ENABLE, // tường minh: vẽ MỌI annotation có hình (kể cả chú thích và ô biểu mẫu đã điền)
      })
      try {
        await withTimeout(task.promise, SNAPSHOT_RENDER_MS, 'chụp trang')
      } catch (error) {
        task.cancel()
        throw error
      }
      return encodeCanvas(canvas, budget, { detectBlank: true, attempts: PAGE_ENCODE_ATTEMPTS })
    },

    release() {
      page.cleanup()
    },
  }
}
