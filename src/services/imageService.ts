import { IS_SUPABASE } from '@/config/dataSource'
import type { ImageAccess } from './imageAccess'
import { resolveChildImage } from './childAccess/childImages'
import { isSupabaseImageRef, type ImageStore, type SaveImageOptions } from './imageStore'
import { LocalImageStore } from './localImageStore'
import { SupabaseImageStore } from './supabaseImageStore'

/**
 * Điểm vào duy nhất để component làm việc với ảnh tải lên.
 * - Ảnh MỚI luôn được lưu vào kho của nguồn dữ liệu đang dùng (local → IndexedDB, supabase → Storage riêng tư).
 * - Ảnh ĐÃ CÓ được xử lý theo tiền tố của tham chiếu ("idb:" / "sb:"), nên dữ liệu cũ vẫn xem được khi chuyển nguồn.
 */
const local = new LocalImageStore()
let remote: SupabaseImageStore | null = null
const supabaseStore = (): ImageStore => (remote ??= new SupabaseImageStore())

const active = (): ImageStore => (IS_SUPABASE ? supabaseStore() : local)
const storeFor = (ref: string): ImageStore => (isSupabaseImageRef(ref) ? supabaseStore() : local)

export const uploadImage = (file: File, options?: SaveImageOptions) => active().save(file, options)
export const resolveImage = (ref: string, access: ImageAccess = 'admin') =>
  access === 'child' && isSupabaseImageRef(ref) ? resolveChildImage(ref) : storeFor(ref).resolve(ref)
export const hasImage = (ref: string) => storeFor(ref).has(ref)
export const listUploadedImages = () => active().list()
export const removeImage = (ref: string) => storeFor(ref).remove(ref)
