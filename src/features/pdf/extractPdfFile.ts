import { extractPdf, type ExtractOptions } from './extractPdf.ts'
import { loadPdfjs } from './loadPdfjs.ts'
import { pdfjsAssetUrls } from './pdfjsAssets.ts'
import { openPdfjsDocument, type PdfjsAssetUrls } from './pdfjsSource.ts'
import type { ExtractionResult, PdfDocumentSource, PdfSourceInfo } from './types.ts'

export type { PdfSourceInfo }
import { assertPageCount, assertPdfBytes, checkPdfFile } from './validation.ts'

export interface PdfImport {
  extraction: ExtractionResult
  source: PdfSourceInfo
}

export interface ExtractFileDeps {
  /** Mở tài liệu; mặc định dùng PDF.js trong trình duyệt. Truyền nguồn giả để kiểm thử. */
  openDocument?: (bytes: Uint8Array) => Promise<PdfDocumentSource>
  /** Địa chỉ tài nguyên PDF.js; mặc định là bản phục vụ cùng nguồn (xem pdfjsAssets.ts). */
  assets?: PdfjsAssetUrls
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Điểm vào duy nhất để xử lý một file PDF do admin chọn: kiểm tra (loại, dung lượng, chữ ký %PDF-, số trang ≤ 60),
 * render từng trang thành ảnh hoàn chỉnh + trích chữ riêng cho giọng đọc, tính SHA-256. KHÔNG tải gì lên máy chủ (việc lưu PDF gốc và nội dung là bước sau).
 * Ném PdfExtractionError với thông báo tiếng Việt khi không xử lý được.
 */
export async function extractPdfFile(file: File, options: ExtractOptions = {}, deps: ExtractFileDeps = {}): Promise<PdfImport> {
  const early = checkPdfFile(file)
  if (early) throw early
  const bytes = new Uint8Array(await file.arrayBuffer())
  assertPdfBytes(bytes) // kiểm tra NỘI DUNG thật, không tin đuôi tệp/MIME do trình duyệt báo

  const openDocument = deps.openDocument ?? (async (data: Uint8Array) => openPdfjsDocument(await loadPdfjs(), data, deps.assets ?? pdfjsAssetUrls()))
  const doc = await openDocument(bytes)
  try {
    assertPageCount(doc.pageCount)
    const extraction = await extractPdf(doc, options)
    return {
      extraction,
      source: { name: file.name, size: bytes.byteLength, sha256: await sha256Hex(bytes), pageCount: doc.pageCount },
    }
  } finally {
    await doc.destroy()
  }
}
