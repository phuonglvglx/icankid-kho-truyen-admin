import { IS_SUPABASE } from '@/config/dataSource'
import { parseExtractionRecord, type StoredExtraction } from './pdfImport/pdfImportMapping'
import { AuthorizationError, NotFoundError, StorageError } from './errors'
import { getSupabase } from './supabase/client'
import { mapSupabaseError } from './supabase/errors'

/** Nguồn PDF của một truyện (chỉ admin xem được; chỉ có ở chế độ Supabase). */
export interface StorySource {
  originalName: string
  sizeBytes: number
  pageCount: number
  createdAt: string
  extraction: StoredExtraction | null
}

const SIGNED_URL_TTL_S = 300

/** Siêu dữ liệu nguồn PDF của truyện; null nếu không có (truyện không nhập từ PDF, hoặc chế độ demo local). */
export async function getStorySource(storyId: string): Promise<StorySource | null> {
  if (!IS_SUPABASE) return null
  const { data, error } = await getSupabase()
    .from('story_sources')
    .select('original_name, size_bytes, page_count, created_at, extraction')
    .eq('story_id', storyId)
    .maybeSingle()
  if (error) throw mapSupabaseError(error, 'Không đọc được nguồn PDF của truyện.')
  if (!data) return null
  const row = data as { original_name: string; size_bytes: number; page_count: number; created_at: string; extraction: unknown }
  return {
    originalName: row.original_name,
    sizeBytes: row.size_bytes,
    pageCount: row.page_count,
    createdAt: row.created_at,
    extraction: parseExtractionRecord(row.extraction),
  }
}

/** Liên kết ký NGẮN HẠN (5 phút) để admin mở PDF gốc. Không bao giờ lưu liên kết; bucket vẫn riêng tư. */
export async function createSourcePdfUrl(storyId: string): Promise<string> {
  if (!IS_SUPABASE) throw new NotFoundError('Chế độ demo local không lưu PDF gốc.')
  const client = getSupabase()
  const { data: row, error } = await client.from('story_sources').select('path').eq('story_id', storyId).maybeSingle()
  if (error) throw mapSupabaseError(error, 'Không đọc được nguồn PDF của truyện.')
  if (!row) throw new NotFoundError('Truyện này không có PDF gốc.')
  const { data, error: signError } = await client.storage.from('story-pdfs').createSignedUrl((row as { path: string }).path, SIGNED_URL_TTL_S)
  if (signError || !data?.signedUrl) {
    if (signError && /unauthori|forbidden|jwt|row-level/i.test(signError.message ?? '')) throw new AuthorizationError('Bạn không có quyền xem PDF gốc.')
    throw new StorageError('Không tạo được liên kết xem PDF gốc. Hãy thử lại.')
  }
  return data.signedUrl
}
