/** Các lỗi dùng chung cho tầng service. Thông điệp đã là tiếng Việt, hiển thị thẳng cho người dùng được. */

export class NotFoundError extends Error {
  constructor(message = 'Không tìm thấy dữ liệu') {
    super(message)
    this.name = 'NotFoundError'
  }
}

/** Không đọc/ghi được nơi lưu trữ (đầy bộ nhớ, bị chặn, không hỗ trợ…). */
export class StorageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'StorageError'
  }
}

/** File ảnh không hợp lệ (sai loại, quá lớn, hỏng). */
export class ImageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'ImageError'
  }
}

/** Thao tác không hợp lệ với trạng thái hiện tại (ví dụ xuất bản truyện rỗng, đặt lại nháp khi chưa từng xuất bản). */
export class InvalidStateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidStateError'
  }
}

/** Không thể xác định chắc chắn ảnh nào được phép xóa nên không xóa gì. */
export class CleanupError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CleanupError'
  }
}

/** Không có quyền (chưa đăng nhập, hết phiên, hoặc không phải admin). Chặn thật sự nằm ở database (RLS). */
export class AuthorizationError extends Error {
  constructor(message = 'Bạn không có quyền thực hiện thao tác này.') {
    super(message)
    this.name = 'AuthorizationError'
  }
}

/** Thiếu hoặc sai cấu hình kết nối (ví dụ chưa có VITE_SUPABASE_URL). */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

/** Phiên truy cập của trẻ không còn hiệu lực (hết hạn, bị thu hồi, nhóm bị khóa hoặc mã đã đổi). */
export class ChildSessionError extends Error {
  constructor() {
    super('Phiên truy cập đã hết hạn hoặc không còn hiệu lực.')
    this.name = 'ChildSessionError'
  }
}

/** Nhập sai quá nhiều lần: phải chờ. `retryAfterSeconds` do máy chủ quyết định. */
export class RateLimitedError extends Error {
  readonly retryAfterSeconds: number
  constructor(retryAfterSeconds: number) {
    super('Thử quá nhiều lần.')
    this.name = 'RateLimitedError'
    this.retryAfterSeconds = retryAfterSeconds
  }
}

/** Lỗi nghiệp vụ khi quản lý nhóm (thông điệp tiếng Việt, hiển thị thẳng cho admin). */
export class AccessGroupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AccessGroupError'
  }
}

/** Thao tác chưa có trong chế độ demo local (không có máy chủ). */
export class DemoModeError extends Error {
  constructor(message = 'Chế độ demo local: thao tác này chưa được thực hiện. Hãy dùng chế độ Supabase.') {
    super(message)
    this.name = 'DemoModeError'
  }
}

/** Id truyện (slug) đã có người dùng: người gọi thử id khác. */
export class StoryIdTakenError extends Error {
  constructor(id: string) {
    super(`Mã truyện "${id}" đã tồn tại.`)
    this.name = 'StoryIdTakenError'
  }
}

/**
 * Nhập PDF thất bại ở một bước. `cleanedUp` = mọi thứ đã tạo trước đó (truyện, ảnh, PDF gốc) đã được hoàn tác;
 * `leftovers` liệt kê những gì CÒN SÓT (nếu hoàn tác cũng lỗi) để admin xử lý tay.
 */
export class PdfImportError extends Error {
  readonly step: string
  readonly cleanedUp: boolean
  readonly leftovers: string[]
  constructor(message: string, options: { step: string; cleanedUp: boolean; leftovers?: string[]; cause?: unknown }) {
    super(message, { cause: options.cause })
    this.name = 'PdfImportError'
    this.step = options.step
    this.cleanedUp = options.cleanedUp
    this.leftovers = options.leftovers ?? []
  }
}
