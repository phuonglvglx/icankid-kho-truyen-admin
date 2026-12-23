import { makeLocalId } from '@/utils/id'
import { IS_SUPABASE } from '@/config/dataSource'
import { uploadImage, removeImage } from './imageService'
import { saveSupabaseSource } from './pdfImport/supabaseSource'
import { runImport, type ImportDeps, type ImportProgress, type PdfImportInput, type PdfImportOutcome } from './pdfImport/runImport'
import { createDraftStory, discardStory, setStoryCover, setWorkflowStatus, updateDraft } from './storyService'

export type { ImportProgress, PdfImportInput, PdfImportOutcome }
export { PdfImportError } from './errors'

/**
 * Điểm vào duy nhất để tạo truyện từ một PDF đã được trích xuất (xem features/pdf/extractPdfFile).
 *  - Supabase: tải PDF gốc lên bucket riêng tư + ghi story_sources, ảnh vào story-images, nội dung qua RPC admin_*.
 *  - Demo local: nội dung ở localStorage + ảnh ở IndexedDB; PDF gốc KHÔNG được lưu.
 * Lỗi ở bất kỳ bước nào đều hoàn tác những gì đã tạo; PdfImportError cho biết đã hoàn tác sạch hay còn sót gì.
 */
const dependencies = (): ImportDeps => ({
  createDraftStory,
  updateDraft,
  setCoverImage: setStoryCover,
  setWorkflowStatus,
  discardStory,
  // Ảnh trang PDF đã được nén đúng ngân sách lúc trích xuất: lưu NGUYÊN, không nén lần hai (chữ nhỏ trong ảnh sẽ mất rõ).
  uploadImage: (file) => uploadImage(file, { keepOriginal: true }),
  removeImage,
  saveSource: IS_SUPABASE ? saveSupabaseSource : undefined,
  random: () => Math.random().toString(36).slice(2, 6),
  makeId: makeLocalId,
})

export const importPdfAsStory = (input: PdfImportInput, onProgress?: (progress: ImportProgress) => void): Promise<PdfImportOutcome> =>
  runImport(input, dependencies(), onProgress)
