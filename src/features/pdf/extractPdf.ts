import { MAX_EXTRACTION_MS, MAX_IMAGE_BYTES, MAX_IMAGE_DIMENSION, MAX_IMAGES_PER_DOCUMENT, MAX_TOTAL_IMAGE_BYTES } from './limits.ts'
import { PdfExtractionError } from './pdfErrors.ts'
import { layoutPageText } from './textLayout.ts'
import type {
  EncodedImage,
  ExtractedBlock,
  ExtractedImageFile,
  ExtractedPage,
  ExtractionProgress,
  ExtractionReport,
  ExtractionResult,
  ImageBudget,
  PdfDocumentSource,
  PdfPageSource,
} from './types.ts'

export interface ExtractOptions {
  signal?: AbortSignal
  onProgress?: (progress: ExtractionProgress) => void
  budget?: ImageBudget
  maxImages?: number
  maxTotalImageBytes?: number
  maxDurationMs?: number
  now?: () => number
}

const listPages = (pages: number[]): string => {
  const shown = pages.slice(0, 10).join(', ')
  return pages.length > 10 ? `${shown}… (${pages.length} trang)` : shown
}

/**
 * Nhập một PDF thành truyện, theo từng trang, GIỮ THỨ TỰ. Nguyên tắc: ẢNH giữ nguyên những gì mắt nhìn thấy; CHỮ trích xuất chỉ để giọng đọc (TTS).
 *  - Mỗi trang có nội dung được RENDER THÀNH MỘT ẢNH HOÀN CHỈNH (mọi lớp: chữ trên hình, chữ vector, mặt nạ, ảnh trong suốt, annotation…),
 *    KHÔNG phụ thuộc trang có bao nhiêu chữ. Không còn lấy ảnh nhúng riêng lẻ.
 *  - Chữ lấy từ lớp văn bản của PDF được lưu RIÊNG thành các khối chữ đứng SAU ảnh (không hiển thị trong Reader; chỉ giọng đọc dùng).
 *    Chữ nằm trong ảnh bitmap, chữ đã chuyển thành đường nét hay trong chú thích KHÔNG có trong lớp văn bản → giọng đọc không đọc được; không OCR.
 *  - Trang không có chữ lẫn hình vẽ (trang trắng thật): bỏ.
 * Không âm thầm mất gì: mọi trường hợp thiếu ảnh/chữ, ảnh phải giảm chất lượng hay ảnh render gần như trắng đều có cảnh báo theo trang.
 * Một trang lỗi không làm hỏng cả tệp (trang đó thành "trống" kèm cảnh báo); hủy/quá thời gian thì ném lỗi.
 */
export async function extractPdf(doc: PdfDocumentSource, options: ExtractOptions = {}): Promise<ExtractionResult> {
  const now = options.now ?? Date.now
  const startedAt = now()
  const budget = options.budget ?? { maxBytes: MAX_IMAGE_BYTES, maxDimension: MAX_IMAGE_DIMENSION }
  const maxImages = options.maxImages ?? MAX_IMAGES_PER_DOCUMENT
  const maxTotalBytes = options.maxTotalImageBytes ?? MAX_TOTAL_IMAGE_BYTES
  const maxDuration = options.maxDurationMs ?? MAX_EXTRACTION_MS

  const pages: ExtractedPage[] = []
  const images: ExtractedImageFile[] = []
  let totalBytes = 0
  let skippedImages = 0
  let droppedPageNumbers = 0
  let droppedOverprinted = 0
  const failedPages: number[] = []
  const limitMessage = `đã đạt giới hạn ảnh của một truyện (${maxImages} ảnh / ${Math.round(maxTotalBytes / 1024 / 1024)} MB)`

  const checkContinue = () => {
    if (options.signal?.aborted) throw new PdfExtractionError('cancelled', 'Đã hủy xử lý PDF.')
    if (now() - startedAt > maxDuration) {
      throw new PdfExtractionError('timeout', 'Xử lý PDF quá lâu nên đã dừng. Hãy thử PDF nhẹ hơn hoặc ít trang hơn.')
    }
  }

  const overLimit = () => images.length >= maxImages || totalBytes >= maxTotalBytes

  /** Nhận ảnh trang vào kết quả nếu còn ngân sách; ngược lại cảnh báo NÊU TRANG (không âm thầm bỏ). */
  const accept = (encoded: EncodedImage, pageNumber: number, page: ExtractedPage): string | null => {
    if (images.length >= maxImages || totalBytes + encoded.blob.size > maxTotalBytes) {
      page.warnings.push(`Trang ${pageNumber}: không lưu được ảnh trang (${limitMessage}).`)
      return null
    }
    const id = `p${pageNumber}-snapshot`
    images.push({ ...encoded, id, pageNumber, source: 'page-snapshot' })
    totalBytes += encoded.blob.size
    return id
  }

  const processPage = async (pageNumber: number, source: PdfPageSource): Promise<ExtractedPage> => {
    const result: ExtractedPage = { pageNumber, kind: 'empty', textChars: 0, blocks: [], warnings: [] }
    const layout = layoutPageText(await source.getTextItems(), source)
    droppedPageNumbers += layout.droppedPageNumbers
    droppedOverprinted += layout.droppedOverprinted
    result.textChars = layout.chars
    const hasText = layout.chars > 0
    const content = await source.inspectContent()
    const textBlocks: ExtractedBlock[] = layout.paragraphs.map((p) => ({ type: 'text', content: p.text }))

    // Trang trắng thật: không chữ, không vẽ gì.
    if (!hasText && !content.hasPaintedContent) return result

    // Chữ chỉ giữ lại cho giọng đọc khi không có ảnh trang (vẫn là trang có chữ).
    const keepTextOnly = () => {
      if (!hasText) return result
      result.kind = 'text'
      result.blocks = textBlocks
      return result
    }

    if (overLimit()) {
      skippedImages++
      result.warnings.push(`Trang ${pageNumber}: không lưu được ảnh trang (${limitMessage}).`)
      return keepTextOnly()
    }

    checkContinue()
    let snapshot: EncodedImage | null = null
    try {
      snapshot = await source.renderSnapshot({ ...budget, maxBytes: Math.min(budget.maxBytes, Math.max(1, maxTotalBytes - totalBytes)) })
    } catch {
      snapshot = null
    }
    if (!snapshot) {
      skippedImages++
      result.warnings.push(
        `Trang ${pageNumber}: không tạo được ảnh trang (không vẽ được hoặc không nén vừa dung lượng cho phép).` +
          (hasText ? ' Chỉ giữ được chữ cho giọng đọc; hãy thêm hình thủ công.' : ' Hãy thêm nội dung thủ công.'),
      )
      return keepTextOnly()
    }

    if (snapshot.blank) {
      if (!hasText) {
        // Không chữ và ảnh gần như trắng: coi là trang trống (không đưa ảnh trắng vào truyện), nhưng báo nếu trang có nội dung vẽ.
        result.warnings.push(`Trang ${pageNumber} có nội dung vẽ nhưng ảnh trang gần như trắng; trang được coi là trống. Hãy mở PDF gốc để kiểm tra.`)
        return result
      }
      result.warnings.push(`Trang ${pageNumber} có chữ nhưng ảnh trang gần như trắng (có thể là chữ trắng/ẩn hoặc trang vẽ không đủ). Hãy mở PDF gốc để đối chiếu.`)
    }
    if (snapshot.reduced) {
      const { scale, quality } = snapshot.reduced
      result.warnings.push(
        `Trang ${pageNumber}: ảnh trang đã bị giảm chất lượng để vừa dung lượng cho phép (độ phân giải ${Math.round(scale * 100)}%, chất lượng nén ${Math.round(quality * 100)}%). Chữ nhỏ có thể kém rõ.`,
      )
    }

    const id = accept(snapshot, pageNumber, result)
    if (!id) {
      skippedImages++
      return keepTextOnly()
    }
    result.kind = hasText ? 'text' : 'scan'
    result.blocks = [{ type: 'image', imageId: id, alt: `Trang ${pageNumber}` }, ...textBlocks]
    return result
  }

  for (let pageNumber = 1; pageNumber <= doc.pageCount; pageNumber++) {
    options.onProgress?.({ pageNumber, pageCount: doc.pageCount })
    checkContinue()
    let source: PdfPageSource | null = null
    try {
      source = await doc.getPage(pageNumber)
      pages.push(await processPage(pageNumber, source))
    } catch (error) {
      if (error instanceof PdfExtractionError) throw error
      failedPages.push(pageNumber)
      pages.push({ pageNumber, kind: 'empty', textChars: 0, blocks: [], warnings: [`Không đọc được trang ${pageNumber}. Hãy thêm nội dung thủ công.`] })
    } finally {
      source?.release()
    }
  }

  const textPages = pages.filter((p) => p.kind === 'text').length
  const scanPages = pages.filter((p) => p.kind === 'scan').length
  const emptyPages = pages.filter((p) => p.kind === 'empty').length
  const isScanned = doc.pageCount > 0 && textPages === 0

  const warnings: string[] = []
  if (isScanned) {
    warnings.push(
      'PDF này không có lớp văn bản ở bất kỳ trang nào (thường là bản quét hoặc ảnh chụp). Hệ thống KHÔNG tự nhận dạng chữ (không OCR), nên giọng đọc không có gì để đọc. ' +
        (scanPages > 0
          ? 'Mỗi trang đã có ảnh trang; nếu cần giọng đọc, hãy gõ lại chữ ở Preview Editor (chữ gõ thêm chỉ dành cho giọng đọc, không hiện trên trang).'
          : 'Hãy thêm nội dung thủ công ở Preview Editor.'),
    )
  } else if (scanPages > 0) {
    const list = pages.filter((p) => p.kind === 'scan').map((p) => p.pageNumber)
    warnings.push(
      `Trang ${listPages(list)} không có lớp văn bản nên giọng đọc không có gì để đọc ở trang này (hệ thống không tự nhận dạng chữ, không OCR). Ảnh trang vẫn đầy đủ; nếu trang có chữ cần đọc, hãy gõ lại ở Preview Editor.`,
    )
  }
  const emptyList = pages.filter((p) => p.kind === 'empty' && p.warnings.length === 0).map((p) => p.pageNumber)
  if (emptyList.length > 0) warnings.push(`Trang ${listPages(emptyList)} trống (không có chữ, không có hình).`)
  if (failedPages.length > 0) warnings.push(`Không đọc được trang ${listPages(failedPages)}.`)
  if (droppedPageNumbers > 0) warnings.push(`Đã bỏ ${droppedPageNumbers} số trang ở mép trang khỏi chữ cho giọng đọc (số trang vẫn nằm trong ảnh trang).`)
  if (droppedOverprinted > 0) warnings.push(`Đã bỏ ${droppedOverprinted} mẩu chữ in chồng (cùng nội dung, cùng vị trí) để giọng đọc không đọc hai lần.`)
  for (const page of pages) warnings.push(...page.warnings)

  // Ảnh bìa mặc định: ảnh của trang đầu tiên có ảnh (thường chính là trang 1).
  const coverImageId = images[0]?.id ?? null

  const report: ExtractionReport = {
    pageCount: doc.pageCount,
    textPages,
    scanPages,
    emptyPages,
    textBlocks: pages.reduce((sum, p) => sum + p.blocks.filter((b) => b.type === 'text').length, 0),
    imageCount: images.length,
    skippedImages,
    repeatedImagesRemoved: 0,
    droppedPageNumbers,
    isScanned,
    warnings: [...new Set(warnings)],
    durationMs: Math.max(0, now() - startedAt),
  }
  return { pages, images, coverImageId, report }
}
