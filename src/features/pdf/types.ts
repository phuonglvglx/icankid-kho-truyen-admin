/**
 * Hợp đồng giữa lõi trích xuất và nguồn dữ liệu PDF. Tọa độ: gốc ở GÓC TRÊN-TRÁI trang, y tăng xuống dưới, đơn vị điểm (pt).
 * Lõi (extractPdf) chỉ biết các giao diện này, nên kiểm thử được bằng nguồn giả; bản thật dùng PDF.js (pdfjsSource.ts).
 */

export interface RawTextItem {
  str: string
  /** Đường cơ sở, mép trái. */
  x: number
  y: number
  width: number
  fontSize: number
  /** PDF.js báo mục này kết thúc một dòng. */
  hasEOL: boolean
}

export interface ImageCandidate {
  /** Khóa nội bộ để giải mã ảnh (id đối tượng trong PDF, hoặc số thứ tự với ảnh nội tuyến). */
  key: string
  /** Hộp bao quanh vị trí ảnh trên trang (đơn vị điểm, gốc trên-trái). */
  x: number
  y: number
  width: number
  height: number
  pixelWidth: number
  pixelHeight: number
}

export interface PageContent {
  /** Ảnh bitmap thật sự được vẽ trên trang (không gồm mặt nạ). */
  images: ImageCandidate[]
  /** Có bất kỳ thứ gì được vẽ (ảnh, mặt nạ, đường nét, tô màu). Trang trắng hoàn toàn = false. */
  hasPaintedContent: boolean
}

export interface ImageBudget {
  /** Dung lượng tối đa của ảnh xuất ra (byte). */
  maxBytes: number
  /** Cạnh dài nhất tối đa (px). */
  maxDimension: number
}

export interface EncodedImage {
  blob: Blob
  /** image/webp | image/jpeg | image/png (đúng các loại bucket story-images nhận). */
  mimeType: string
  width: number
  height: number
  /** Dấu vân tay nội dung (để nhận ra ảnh lặp lại ở nhiều trang). */
  fingerprint: string
  /** Chỉ với ảnh chụp trang: trang gần như trắng hoàn toàn. */
  blank?: boolean
  /** Có khi ảnh bị giảm chất lượng/độ phân giải để vừa ngân sách dung lượng (người gọi báo cho admin). */
  reduced?: { scale: number; quality: number }
}

export interface PdfPageSource {
  /** Kích thước trang (pt). */
  readonly width: number
  readonly height: number
  getTextItems(): Promise<RawTextItem[]>
  inspectContent(): Promise<PageContent>
  /** Giải mã + nén ảnh nhúng vào ngân sách; null nếu không giải mã được hoặc không nén vừa ngân sách. */
  encodeImage(candidate: ImageCandidate, budget: ImageBudget): Promise<EncodedImage | null>
  /** Render CẢ trang thành một ảnh hoàn chỉnh (mọi lớp: chữ, vector, mặt nạ, ảnh trong suốt, annotation); null nếu không nén vừa ngân sách. */
  renderSnapshot(budget: ImageBudget): Promise<EncodedImage | null>
  release(): void
}

export interface PdfDocumentSource {
  readonly pageCount: number
  /** pageNumber bắt đầu từ 1. */
  getPage(pageNumber: number): Promise<PdfPageSource>
  destroy(): Promise<void>
}

// ───────────── kết quả trích xuất ─────────────
export type ExtractedBlock =
  | { type: 'text'; content: string }
  | { type: 'image'; imageId: string; alt: string }

export type PageKind =
  /** Có lớp văn bản: ảnh trang hoàn chỉnh + chữ tách thành đoạn (chỉ cho giọng đọc). */
  | 'text'
  /** Không có lớp văn bản nhưng có nội dung vẽ (ảnh quét…): chỉ có ảnh trang; giọng đọc không có gì để đọc (không OCR). */
  | 'scan'
  /** Trang trắng hoặc không lấy được gì. */
  | 'empty'

export interface ExtractedPage {
  pageNumber: number
  kind: PageKind
  /** Số ký tự (không tính khoảng trắng) lấy được từ lớp văn bản. */
  textChars: number
  blocks: ExtractedBlock[]
  warnings: string[]
}

export interface ExtractedImageFile extends EncodedImage {
  id: string
  pageNumber: number
  source: 'embedded' | 'page-snapshot'
  /** Vị trí trên trang theo tỷ lệ (0–1); chỉ có với ảnh nhúng. */
  placement?: { x: number; y: number; width: number; height: number }
}

export interface ExtractionReport {
  pageCount: number
  textPages: number
  scanPages: number
  emptyPages: number
  textBlocks: number
  imageCount: number
  /** Ảnh nhúng bị bỏ vì quá nhỏ / trang trí / lặp lại / không giải mã được / không nén vừa ngân sách. */
  skippedImages: number
  repeatedImagesRemoved: number
  /** Số "số trang" (chỉ gồm vài chữ số ở mép trang) đã bỏ khỏi nội dung. */
  droppedPageNumbers: number
  /** PDF không có lớp văn bản ở bất kỳ trang nào (bản quét). */
  isScanned: boolean
  warnings: string[]
  durationMs: number
}

export interface ExtractionResult {
  pages: ExtractedPage[]
  images: ExtractedImageFile[]
  /** Ảnh nhúng đầu tiên (theo thứ tự đọc) làm ảnh bìa mặc định; null nếu không có (dùng ảnh mặc định của ứng dụng). */
  coverImageId: string | null
  report: ExtractionReport
}

export interface ExtractionProgress {
  pageNumber: number
  pageCount: number
}

/** Thông tin tệp PDF gốc (đã kiểm tra nội dung): khớp các cột của bảng story_sources. */
export interface PdfSourceInfo {
  name: string
  size: number
  /** SHA-256 của tệp, hex thường. */
  sha256: string
  pageCount: number
}
