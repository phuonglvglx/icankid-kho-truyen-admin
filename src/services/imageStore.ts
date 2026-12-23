/**
 * Hợp đồng kho ảnh do người dùng tải lên.
 *
 * Quy ước tham chiếu ảnh: ImageBlock.imageUrl là một CHUỖI THAM CHIẾU, không phải Object URL.
 *   - "/illustrations/x.svg"  → ảnh tĩnh có sẵn trong ứng dụng
 *   - "idb:<id>"              → ảnh trong kho cục bộ (IndexedDB), phân giải ra URL tạm khi hiển thị
 *   - "sb:<đường dẫn>"        → ảnh trong bucket riêng tư của Supabase Storage, phân giải ra URL ký ngắn hạn
 * Object URL chỉ sống trong bộ nhớ của phiên trình duyệt và KHÔNG BAO GIỜ được lưu.
 *
 * Bước sau: SupabaseImageStore với cùng interface — save() tải lên bucket riêng tư và trả về đường dẫn,
 * resolve() tạo signed URL ngắn hạn.
 */

export const LOCAL_IMAGE_PREFIX = 'idb:'

export const isLocalImageRef = (ref: string) => ref.startsWith(LOCAL_IMAGE_PREFIX)

/** Tiền tố của ảnh trong bucket riêng tư của Supabase Storage: "sb:uploads/<uuid>.webp". */
export const SUPABASE_IMAGE_PREFIX = 'sb:'
export const isSupabaseImageRef = (ref: string) => ref.startsWith(SUPABASE_IMAGE_PREFIX)

/** Ảnh do người dùng tải lên (cục bộ hoặc Supabase): cần phân giải ra URL tạm khi hiển thị, khác ảnh tĩnh của ứng dụng. */
export const isManagedImageRef = (ref: string) => isLocalImageRef(ref) || isSupabaseImageRef(ref)

export interface StoredImageInfo {
  /** Chuỗi tham chiếu, lưu vào ImageBlock.imageUrl. */
  ref: string
  name: string
  type: string
  /** Dung lượng sau khi đã xử lý (byte). */
  size: number
  width: number
  height: number
  /** Epoch ms. */
  createdAt: number
}

export interface ResolvedImageData {
  /** URL dùng được ngay cho <img>. */
  url: string
  width: number
  height: number
}

export interface SaveImageOptions {
  /** Giữ nguyên ảnh đã chuẩn bị sẵn (không nén lại) — xem ProcessImageOptions.keepOriginal. */
  keepOriginal?: boolean
}

export interface ImageStore {
  /** Kiểm tra, thu nhỏ nếu quá lớn rồi lưu. Ném ImageError (file không hợp lệ) hoặc StorageError. */
  save(file: File, options?: SaveImageOptions): Promise<StoredImageInfo>
  /** null nếu ảnh không còn trong kho. */
  resolve(ref: string): Promise<ResolvedImageData | null>
  has(ref: string): Promise<boolean>
  list(): Promise<StoredImageInfo[]>
  /** Xóa một ảnh. Việc quyết định ảnh nào được xóa thuộc về storageService (cần kiểm tra mọi nơi tham chiếu). */
  remove(ref: string): Promise<void>
}
