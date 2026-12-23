import { PdfExtractionError } from './pdfErrors.ts'
import type { PdfjsModule } from './pdfjsSource.ts'

let cached: Promise<PdfjsModule> | null = null

/**
 * Tải PDF.js khi cần (tách thành gói riêng: trang của bé không phải tải thư viện này). Worker do Vite đóng gói cùng nguồn
 * gốc (same-origin), không tải từ CDN.
 */
export function loadPdfjs(): Promise<PdfjsModule> {
  cached ??= (async () => {
    try {
      const [lib, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')])
      lib.GlobalWorkerOptions.workerSrc = worker.default
      return lib
    } catch (cause) {
      cached = null // cho phép thử lại
      throw new PdfExtractionError('engine', 'Không tải được bộ xử lý PDF. Hãy kiểm tra mạng rồi thử lại.', { cause })
    }
  })()
  return cached
}
