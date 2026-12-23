import type { ExtractionResult, PdfSourceInfo } from '../../features/pdf/types.ts'
import type { CategoryId, StoryPage } from '../../types/story.ts'
import { PdfImportError, StoryIdTakenError } from '../errors.ts'
import {
  chooseCover,
  DEFAULT_COVER_IMAGE,
  imageFileName,
  pagesFromExtraction,
  storyIdCandidates,
  type ImportStep,
} from './pdfImportMapping.ts'

/**
 * Điều phối việc nhập một PDF thành truyện, với HOÀN TÁC khi có lỗi ở bất kỳ bước nào. Thuần: mọi tác động ra ngoài (Supabase,
 * IndexedDB, mạng) đi qua `ImportDeps`, nên kiểm thử được bằng nguồn giả.
 *
 * Thứ tự (mỗi bước đều có cách hoàn tác):
 *   1. tạo truyện 'processing' + bản nháp rỗng  → hoàn tác: xóa truyện
 *   2. lưu PDF gốc + siêu dữ liệu (nếu có)       → hoàn tác: xóa tệp PDF (dòng siêu dữ liệu bị xóa theo truyện)
 *   3. tải từng hình lên kho ảnh                 → hoàn tác: xóa các ảnh đã tải
 *   4. ghi bản nháp, đặt ảnh bìa, đặt 'review'
 * Thứ tự hoàn tác: ảnh → PDF gốc → truyện. Phần nào hoàn tác lỗi sẽ được liệt kê trong `leftovers` của PdfImportError.
 */

export interface PdfImportInput {
  title: string
  description: string
  category: CategoryId
  /** Tệp PDF gốc (chỉ dùng khi có nơi lưu, tức chế độ Supabase). */
  file: File
  extraction: ExtractionResult
  source: PdfSourceInfo
}

export interface ImportProgress {
  step: ImportStep
  done?: number
  total?: number
}

export interface SourceContext {
  /** Đăng ký cách hoàn tác NGAY khi tạo ra thứ cần hoàn tác (trước bước có thể lỗi tiếp theo). */
  registerUndo(label: string, undo: () => Promise<void>): void
  onProgress(progress: ImportProgress): void
}

export interface ImportDeps {
  createDraftStory(input: { id: string; category: CategoryId; title: string; description: string; coverImage: string }): Promise<unknown>
  updateDraft(id: string, update: { title?: string; description?: string; pages?: StoryPage[] }): Promise<unknown>
  setCoverImage(id: string, coverImage: string): Promise<void>
  setWorkflowStatus(id: string, status: 'review'): Promise<void>
  discardStory(id: string): Promise<void>
  uploadImage(file: File): Promise<{ ref: string }>
  removeImage(ref: string): Promise<void>
  /** Lưu PDF gốc + siêu dữ liệu. KHÔNG có ở chế độ demo local (PDF gốc không được lưu). */
  saveSource?(storyId: string, input: PdfImportInput, context: SourceContext): Promise<void>
  random(): string
  makeId(prefix: string): string
}

export interface PdfImportOutcome {
  storyId: string
  coverImage: string
  imageCount: number
  pageCount: number
  /** Cảnh báo của lần trích xuất (trang quét, trang trống, ảnh bị bỏ…). */
  warnings: string[]
  /** Có lưu PDF gốc không (false ở chế độ demo local). */
  sourceSaved: boolean
}

const messageOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : 'Có lỗi không xác định.')

export async function runImport(input: PdfImportInput, deps: ImportDeps, onProgress: (p: ImportProgress) => void = () => undefined): Promise<PdfImportOutcome> {
  const undos: Array<{ label: string; undo: () => Promise<void> }> = []
  let storyId: string | null = null
  let step: ImportStep = 'creating'
  const title = input.title.trim()

  try {
    // 1. Tạo truyện: thử lần lượt các id (slug sạch trước); trùng thì sang id kế
    onProgress({ step })
    for (const candidate of storyIdCandidates(title, deps.random)) {
      try {
        await deps.createDraftStory({ id: candidate, category: input.category, title, description: input.description, coverImage: DEFAULT_COVER_IMAGE })
        storyId = candidate
        break
      } catch (error) {
        if (!(error instanceof StoryIdTakenError)) throw error
      }
    }
    if (storyId === null) throw new Error('Không tìm được mã truyện chưa bị trùng. Hãy đổi tên truyện rồi thử lại.')
    const id = storyId
    undos.push({ label: `truyện "${id}"`, undo: () => deps.discardStory(id) })

    // 2. PDF gốc + siêu dữ liệu
    if (deps.saveSource) {
      step = 'uploading-pdf'
      onProgress({ step })
      await deps.saveSource(id, input, {
        registerUndo: (label, undo) => undos.push({ label, undo }),
        onProgress: (p) => {
          step = p.step
          onProgress(p)
        },
      })
    }

    // 3. Hình: tải lần lượt (thứ tự và hoàn tác rõ ràng); một hình lỗi là hủy cả lần nhập thay vì để truyện thiếu hình
    step = 'uploading-images'
    const refs = new Map<string, string>()
    const images = input.extraction.images
    for (let i = 0; i < images.length; i++) {
      onProgress({ step, done: i, total: images.length })
      const image = images[i]
      const stored = await deps.uploadImage(new File([image.blob], imageFileName(image), { type: image.mimeType }))
      refs.set(image.id, stored.ref)
      undos.push({ label: `ảnh ${imageFileName(image)}`, undo: () => deps.removeImage(stored.ref) })
    }
    if (images.length > 0) onProgress({ step, done: images.length, total: images.length })

    // 4. Bản nháp, ảnh bìa, trạng thái
    step = 'saving-draft'
    onProgress({ step })
    const built = pagesFromExtraction(input.extraction.pages, refs, deps.makeId)
    if (built.droppedImages > 0) throw new Error('Lỗi nội bộ: một số hình chưa có tham chiếu sau khi tải lên.')
    await deps.updateDraft(id, { title, description: input.description, pages: built.pages })
    const coverImage = chooseCover(input.extraction.coverImageId, refs)
    if (coverImage !== DEFAULT_COVER_IMAGE) await deps.setCoverImage(id, coverImage)
    step = 'finishing'
    onProgress({ step })
    await deps.setWorkflowStatus(id, 'review')

    return {
      storyId: id,
      coverImage,
      imageCount: images.length,
      pageCount: built.pages.length,
      warnings: input.extraction.report.warnings,
      sourceSaved: Boolean(deps.saveSource),
    }
  } catch (error) {
    const leftovers: string[] = []
    // Hoàn tác theo thứ tự NGƯỢC với lúc tạo: ảnh → PDF gốc → truyện
    for (const { label, undo } of [...undos].reverse()) {
      try {
        await undo()
      } catch {
        leftovers.push(label)
      }
    }
    throw new PdfImportError(messageOf(error), { step, cleanedUp: leftovers.length === 0, leftovers, cause: error })
  }
}
