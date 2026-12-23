import type { ExtractedImageFile, ExtractedPage, ExtractionReport } from '../../features/pdf/types.ts'
import type { StoryBlock, StoryPage } from '../../types/story.ts'

/**
 * Các hàm THUẦN của luồng nhập PDF (không đụng mạng, trình duyệt hay Supabase) nên kiểm thử được bằng node:test.
 */

/** Ảnh bìa mặc định (ảnh tĩnh có sẵn của ứng dụng) khi PDF không có hình nhúng nào. */
export const DEFAULT_COVER_IMAGE = '/illustrations/s1-cover.svg'

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/
export const isValidStoryId = (id: string) => ID_PATTERN.test(id)

/** "Thỏ con & củ cà rốt!" → "tho-con-cu-ca-rot". Rỗng → "truyen". */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return slug || 'truyen'
}

/**
 * Các id đề xuất theo thứ tự thử: slug sạch trước, rồi slug kèm hậu tố ngẫu nhiên 4 ký tự. Người gọi thử lần lượt và chuyển
 * sang id kế khi database báo trùng (không cần đọc trước danh sách, tránh tranh chấp giữa hai admin).
 */
export function storyIdCandidates(title: string, random: () => string, count = 6): string[] {
  const base = slugify(title)
  const out = [base]
  for (let attempt = 0; out.length < count && attempt < count * 5; attempt++) {
    const suffix = random().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 4)
    const candidate = suffix ? `${base}-${suffix}` : base
    if (!out.includes(candidate)) out.push(candidate)
  }
  return out.filter(isValidStoryId)
}

export interface BuiltPages {
  pages: StoryPage[]
  /** Số khối ảnh bị bỏ vì không có tham chiếu (lẽ ra không xảy ra: mọi ảnh đã được tải lên trước). */
  droppedImages: number
}

/**
 * Dựng các trang của editor từ kết quả trích xuất. GIỮ NGUYÊN số trang và thứ tự của PDF: trang trống vẫn là một trang trống
 * (admin sẽ được nhắc ở bước kiểm tra xuất bản: điền nội dung hoặc xóa trang). `refs`: imageId → tham chiếu ảnh đã lưu.
 */
export function pagesFromExtraction(
  pages: readonly ExtractedPage[],
  refs: ReadonlyMap<string, string>,
  makeId: (prefix: string) => string,
): BuiltPages {
  let droppedImages = 0
  const built: StoryPage[] = pages.map((page, pageIndex) => {
    const blocks: StoryBlock[] = []
    for (const block of page.blocks) {
      const sortOrder = blocks.length
      if (block.type === 'text') {
        blocks.push({ id: makeId('blk'), type: 'text', content: block.content, sortOrder })
      } else {
        const ref = refs.get(block.imageId)
        if (!ref) {
          droppedImages++
          continue
        }
        blocks.push({ id: makeId('blk'), type: 'image', imageUrl: ref, alt: block.alt, sortOrder })
      }
    }
    return { pageNumber: pageIndex + 1, blocks }
  })
  return { pages: built.length > 0 ? built : [{ pageNumber: 1, blocks: [] }], droppedImages }
}

/** Ảnh bìa mặc định: ảnh nhúng đầu tiên (đã có tham chiếu), nếu không thì ảnh mặc định của ứng dụng. */
export function chooseCover(coverImageId: string | null, refs: ReadonlyMap<string, string>): string {
  return (coverImageId && refs.get(coverImageId)) || DEFAULT_COVER_IMAGE
}

const MAX_RECORD_CHARS = 90_000 // CHECK của story_sources.extraction cho tối đa 100000 ký tự
const MAX_WARNINGS = 40
const MAX_WARNING_CHARS = 300

/**
 * Bản ghi đưa vào story_sources.extraction: CHỈ SỐ LIỆU và cảnh báo (không chứa nội dung truyện). Có chặn dung lượng để không vi phạm
 * CHECK của database.
 */
export function buildExtractionRecord(report: ExtractionReport, pages: readonly ExtractedPage[]): Record<string, unknown> {
  const record = {
    version: 1,
    report: {
      pageCount: report.pageCount,
      textPages: report.textPages,
      scanPages: report.scanPages,
      emptyPages: report.emptyPages,
      textBlocks: report.textBlocks,
      imageCount: report.imageCount,
      skippedImages: report.skippedImages,
      repeatedImagesRemoved: report.repeatedImagesRemoved,
      droppedPageNumbers: report.droppedPageNumbers,
      isScanned: report.isScanned,
      durationMs: Math.round(report.durationMs),
      warnings: report.warnings.slice(0, MAX_WARNINGS).map((w) => w.slice(0, MAX_WARNING_CHARS)),
    },
    pages: pages.map((p) => ({ n: p.pageNumber, kind: p.kind, chars: p.textChars, blocks: p.blocks.length })),
  }
  if (JSON.stringify(record).length <= MAX_RECORD_CHARS) return record
  return { ...record, pages: [], report: { ...record.report, warnings: record.report.warnings.slice(0, 10) } }
}

/** Tên tệp gốc để lưu: bỏ ký tự điều khiển và dấu gạch chéo, gộp khoảng trắng, tối đa 255 ký tự. */
export function sanitizeOriginalName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex -- cố ý: bỏ ký tự điều khiển khỏi tên tệp
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 255)
    .trim()
  return cleaned || 'truyen.pdf'
}

const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' }
/** Tên hiển thị của ảnh trích xuất trong thư viện ảnh (cột story_images.name). */
export const imageFileName = (image: Pick<ExtractedImageFile, 'id' | 'mimeType'>) => `pdf-${image.id}.${EXT[image.mimeType] ?? 'webp'}`

const PDF_PATH = /^sources\/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$/
/** Đường dẫn PDF gốc trong bucket story-pdfs; PHẢI khớp khuôn của policy Storage và CHECK của story_sources.path (migration 07). */
export function pdfObjectPath(uuid: string): string {
  const path = `sources/${uuid}.pdf`
  if (!PDF_PATH.test(path)) throw new Error('Tên tệp PDF trong kho lưu trữ không hợp lệ.')
  return path
}

// ───────────── phân loại lỗi tải lên ─────────────
export interface UploadErrorLike {
  message?: string | null
  status?: number | null
  statusCode?: string | number | null
  name?: string | null
}

export type UploadFailureKind = 'auth' | 'too-large' | 'type' | 'network' | 'conflict' | 'rate-limit' | 'other'

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i

/** Dịch lỗi của Storage API thành thông báo tiếng Việt rõ nghĩa. `what` = "PDF gốc", "hình"… */
export function describeUploadFailure(error: UploadErrorLike, what: string): { kind: UploadFailureKind; message: string } {
  const text = error.message ?? ''
  const status = Number(error.status ?? error.statusCode ?? 0)
  if (NETWORK.test(text) || NETWORK.test(error.name ?? '')) {
    return { kind: 'network', message: `Mất kết nối khi tải ${what} lên. Hãy kiểm tra mạng rồi thử lại.` }
  }
  if (status === 401 || status === 403 || /jwt|unauthori[sz]ed|row-level security|not authori[sz]ed/i.test(text)) {
    return { kind: 'auth', message: `Phiên đăng nhập đã hết hạn hoặc bạn không có quyền tải ${what} lên. Hãy đăng nhập lại.` }
  }
  if (status === 413 || /exceed|too large|maximum allowed size|payload too large/i.test(text)) {
    return { kind: 'too-large', message: `${what[0].toUpperCase()}${what.slice(1)} vượt dung lượng cho phép của kho lưu trữ.` }
  }
  if (status === 415 || /mime type|invalid.*content.?type|not supported/i.test(text)) {
    return { kind: 'type', message: `Kho lưu trữ không nhận loại tệp của ${what}.` }
  }
  if (status === 409 || /already exists|duplicate/i.test(text)) {
    return { kind: 'conflict', message: `Tệp ${what} bị trùng tên trong kho lưu trữ. Hãy thử lại.` }
  }
  if (status === 429) return { kind: 'rate-limit', message: 'Gửi quá nhiều yêu cầu. Hãy chờ một chút rồi thử lại.' }
  return { kind: 'other', message: `Không tải được ${what} lên kho lưu trữ. Hãy thử lại.` }
}

/** Nhãn tiếng Việt của từng bước nhập, hiển thị cho admin. */
export const IMPORT_STEP_LABEL = {
  creating: 'Đang tạo truyện…',
  'uploading-pdf': 'Đang tải PDF gốc lên kho riêng tư…',
  'saving-source': 'Đang lưu thông tin nguồn PDF…',
  'uploading-images': 'Đang tải hình lên',
  'saving-draft': 'Đang lưu bản nháp…',
  finishing: 'Đang hoàn tất…',
} as const
export type ImportStep = keyof typeof IMPORT_STEP_LABEL

// ───────────── đọc lại bản ghi extraction đã lưu ─────────────
export interface StoredExtraction {
  pageCount: number
  textPages: number
  scanPages: number
  emptyPages: number
  imageCount: number
  isScanned: boolean
  warnings: string[]
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Đọc story_sources.extraction (jsonb do chính mình ghi). Chịu được dữ liệu thiếu/lạ: trả về null nếu không có báo cáo. */
export function parseExtractionRecord(value: unknown): StoredExtraction | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const report = (value as { report?: unknown }).report
  if (typeof report !== 'object' || report === null) return null
  const r = report as Record<string, unknown>
  return {
    pageCount: num(r.pageCount),
    textPages: num(r.textPages),
    scanPages: num(r.scanPages),
    emptyPages: num(r.emptyPages),
    imageCount: num(r.imageCount),
    isScanned: r.isScanned === true,
    warnings: Array.isArray(r.warnings) ? r.warnings.filter((w): w is string => typeof w === 'string').slice(0, MAX_WARNINGS) : [],
  }
}
