import { MAX_PDF_PAGES, MAX_PDF_SIZE_BYTES, MAX_PDF_SIZE_MB } from './limits.ts'
import { PdfExtractionError } from './pdfErrors.ts'

export { MAX_PDF_PAGES, MAX_PDF_SIZE_MB }

/** Kiểm tra nhanh theo thông tin của File (chưa đọc nội dung). Trả về lỗi hoặc null. */
export function checkPdfFile(file: Pick<File, 'type' | 'name' | 'size'>): PdfExtractionError | null {
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')
  if (!isPdf) return new PdfExtractionError('not-pdf', 'Chỉ nhận file PDF (.pdf).')
  if (file.size === 0) return new PdfExtractionError('empty', 'File rỗng.')
  if (file.size > MAX_PDF_SIZE_BYTES) return new PdfExtractionError('too-large', `File lớn hơn ${MAX_PDF_SIZE_MB} MB.`)
  return null
}

/** Như checkPdfFile nhưng trả về thông báo cho giao diện. */
export function validatePdfFile(file: Pick<File, 'type' | 'name' | 'size'>): string | null {
  return checkPdfFile(file)?.message ?? null
}

/** Chữ ký PDF: "%PDF-" trong 1024 byte đầu (đặc tả cho phép một ít rác phía trước). */
export function hasPdfSignature(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 1024)
  const sig = [0x25, 0x50, 0x44, 0x46, 0x2d]
  for (let i = 0; i + sig.length <= head.length; i++) {
    if (sig.every((byte, k) => head[i + k] === byte)) return true
  }
  return false
}

/**
 * Kiểm tra NỘI DUNG (không tin đuôi tệp / MIME do trình duyệt báo): dung lượng thật, không rỗng, có chữ ký PDF.
 * Ném PdfExtractionError nếu không đạt.
 */
export function assertPdfBytes(bytes: Uint8Array): void {
  if (bytes.byteLength === 0) throw new PdfExtractionError('empty', 'File rỗng.')
  if (bytes.byteLength > MAX_PDF_SIZE_BYTES) {
    throw new PdfExtractionError('too-large', `File lớn hơn ${MAX_PDF_SIZE_MB} MB.`)
  }
  if (!hasPdfSignature(bytes)) {
    throw new PdfExtractionError('not-pdf', 'Đây không phải file PDF hợp lệ (dù đuôi tệp có thể là .pdf).')
  }
}

export function assertPageCount(pageCount: number): void {
  if (!Number.isInteger(pageCount) || pageCount < 1) throw new PdfExtractionError('empty', 'PDF này không có trang nào.')
  if (pageCount > MAX_PDF_PAGES) {
    throw new PdfExtractionError(
      'too-many-pages',
      `PDF có ${pageCount} trang, vượt giới hạn ${MAX_PDF_PAGES} trang. Hãy tách thành nhiều truyện nhỏ hơn.`,
    )
  }
}
