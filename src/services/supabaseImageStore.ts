import { StorageError } from './errors'
import { processImageFile } from './imageProcessing'
import {
  SUPABASE_IMAGE_PREFIX,
  type ImageStore,
  type SaveImageOptions,
  type ResolvedImageData,
  type StoredImageInfo,
} from './imageStore'
import { getSupabase } from './supabase/client'
import { mapSupabaseError, type SupabaseLikeError } from './supabase/errors'

/**
 * Kho ảnh trên Supabase Storage, bucket RIÊNG TƯ "story-images".
 *
 * - Tham chiếu ảnh: "sb:uploads/<uuid>.<ext>" (đường dẫn trong bucket). KHÔNG lưu URL công khai hay URL ký.
 * - Hiển thị: tạo URL ký ngắn hạn (signed URL) mỗi khi cần, lưu tạm trong bộ nhớ cho tới gần hết hạn.
 * - Quyền truy cập do Storage + policy ở database kiểm tra (chỉ admin); xem supabase/migrations/…_storage.sql.
 * - Siêu dữ liệu (tên, kích thước, kích thước ảnh) nằm ở bảng story_images.
 */

const BUCKET = 'story-images'
const SIGNED_URL_TTL_S = 3600
const REFRESH_BEFORE_MS = 5 * 60 * 1000
const PAGE_SIZE = 1000

interface ImageRow {
  path: string
  name: string
  mime_type: string
  size_bytes: number
  width: number
  height: number
  created_at: string
}

const EXT: Record<string, string> = { 'image/webp': 'webp', 'image/png': 'png', 'image/jpeg': 'jpg' }
const pathOf = (ref: string) => ref.slice(SUPABASE_IMAGE_PREFIX.length)
const refOf = (path: string) => `${SUPABASE_IMAGE_PREFIX}${path}`
const fail = (error: SupabaseLikeError, fallback: string): never => {
  throw mapSupabaseError(error, fallback)
}

const info = (row: ImageRow): StoredImageInfo => ({
  ref: refOf(row.path),
  name: row.name,
  type: row.mime_type,
  size: row.size_bytes,
  width: row.width,
  height: row.height,
  createdAt: new Date(row.created_at).getTime(),
})

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

export class SupabaseImageStore implements ImageStore {
  private signed = new Map<string, { data: ResolvedImageData; expiresAt: number }>()

  private get client() {
    return getSupabase()
  }

  async save(file: File, options?: SaveImageOptions): Promise<StoredImageInfo> {
    const processed = await processImageFile(file, options)
    const mime = processed.blob.type || file.type
    const path = `uploads/${newId()}.${EXT[mime] ?? 'webp'}`

    const { error: uploadError } = await this.client.storage
      .from(BUCKET)
      .upload(path, processed.blob, { contentType: mime, upsert: false, cacheControl: '3600' })
    if (uploadError) fail(uploadError, 'Không tải được ảnh lên.')

    const { data, error } = await this.client
      .from('story_images')
      .insert({
        path,
        name: (file.name || 'anh').slice(0, 255),
        mime_type: mime,
        size_bytes: processed.blob.size,
        width: processed.width,
        height: processed.height,
      })
      .select('path, name, mime_type, size_bytes, width, height, created_at')
      .single()
    if (error) {
      // Không để lại tệp "mồ côi" khi không ghi được siêu dữ liệu.
      await this.client.storage.from(BUCKET).remove([path])
      fail(error, 'Không lưu được thông tin ảnh.')
    }
    return info(data as unknown as ImageRow)
  }

  async resolve(ref: string): Promise<ResolvedImageData | null> {
    const path = pathOf(ref)
    const cached = this.signed.get(path)
    if (cached && cached.expiresAt - Date.now() > REFRESH_BEFORE_MS) return cached.data

    const { data: row, error } = await this.client
      .from('story_images')
      .select('width, height')
      .eq('path', path)
      .maybeSingle()
    if (error) fail(error, 'Không đọc được thông tin ảnh.')
    if (!row) return null

    const { data: signedData, error: signError } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(path, SIGNED_URL_TTL_S)
    if (signError || !signedData?.signedUrl) {
      if (/not.?found|does not exist/i.test(signError?.message ?? '')) return null
      throw new StorageError('Không tạo được đường dẫn xem ảnh.')
    }
    const data = { url: signedData.signedUrl, width: (row as ImageRow).width, height: (row as ImageRow).height }
    this.signed.set(path, { data, expiresAt: Date.now() + SIGNED_URL_TTL_S * 1000 })
    return data
  }

  async has(ref: string): Promise<boolean> {
    const { data, error } = await this.client.from('story_images').select('path').eq('path', pathOf(ref)).maybeSingle()
    if (error) fail(error, 'Không kiểm tra được ảnh.')
    return data !== null
  }

  async list(): Promise<StoredImageInfo[]> {
    const rows: ImageRow[] = []
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await this.client
        .from('story_images')
        .select('path, name, mime_type, size_bytes, width, height, created_at')
        .order('created_at', { ascending: false })
        .order('path', { ascending: true })
        .range(from, from + PAGE_SIZE - 1)
      if (error) fail(error, 'Không đọc được danh sách ảnh.')
      rows.push(...(data as unknown as ImageRow[]))
      if (!data || data.length < PAGE_SIZE) break
    }
    return rows.map(info)
  }

  async remove(ref: string): Promise<void> {
    const path = pathOf(ref)
    const { error } = await this.client.storage.from(BUCKET).remove([path])
    if (error) fail(error, 'Không xóa được ảnh.')
    const { error: rowError } = await this.client.from('story_images').delete().eq('path', path)
    if (rowError) fail(rowError, 'Không xóa được thông tin ảnh.')
    this.signed.delete(path)
  }
}
