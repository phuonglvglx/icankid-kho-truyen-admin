import { AuthorizationError, StorageError } from '../errors'
import { getSupabase } from '../supabase/client'
import { mapSupabaseError } from '../supabase/errors'
import { buildExtractionRecord, describeUploadFailure, pdfObjectPath, sanitizeOriginalName, type UploadErrorLike } from './pdfImportMapping'
import type { ImportDeps } from './runImport'

/**
 * Lưu PDF gốc vào bucket RIÊNG TƯ "story-pdfs" và ghi siêu dữ liệu + báo cáo trích xuất vào story_sources (migration 07).
 * Chạy bằng phiên đăng nhập của admin: chính sách Storage / RLS của database là nơi quyết định (không có service_role ở frontend).
 * Trẻ không có quyền nào trên bucket và bảng này.
 */

const BUCKET = 'story-pdfs'

const newUuid = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${Math.random().toString(36).slice(2, 10)}`

function uploadFailure(error: UploadErrorLike): Error {
  const described = describeUploadFailure(error, 'PDF gốc')
  return described.kind === 'auth' ? new AuthorizationError(described.message) : new StorageError(described.message, { cause: error })
}

export const saveSupabaseSource: NonNullable<ImportDeps['saveSource']> = async (storyId, input, context) => {
  const client = getSupabase()
  const path = pdfObjectPath(newUuid())

  // Đăng ký hoàn tác TRƯỚC khi tải: nếu mạng đứt giữa chừng, máy chủ vẫn có thể đã nhận tệp (xóa tệp không tồn tại là vô hại).
  context.registerUndo('PDF gốc', async () => {
    const { error } = await client.storage.from(BUCKET).remove([path])
    if (error) throw uploadFailure(error)
  })

  context.onProgress({ step: 'uploading-pdf' })
  const { error: uploadError } = await client.storage.from(BUCKET).upload(path, input.file, {
    contentType: 'application/pdf', // bucket chỉ nhận application/pdf và tối đa 20 MB (migration 07)
    upsert: false,
    cacheControl: '3600',
  })
  if (uploadError) throw uploadFailure(uploadError)

  context.onProgress({ step: 'saving-source' })
  const { error: rowError } = await client.from('story_sources').insert({
    story_id: storyId,
    path,
    original_name: sanitizeOriginalName(input.source.name),
    size_bytes: input.source.size,
    page_count: input.source.pageCount,
    sha256: input.source.sha256,
    extraction: buildExtractionRecord(input.extraction.report, input.extraction.pages),
  })
  if (rowError) throw mapSupabaseError(rowError, 'Không lưu được thông tin nguồn PDF.')
}
