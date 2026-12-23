/** Nhóm mã truy cập (ánh xạ bảng access_groups). Mã đầy đủ KHÔNG bao giờ có trong danh sách này: máy chủ lưu hash (đăng nhập) và bản mã hóa (chỉ admin xem lại từng nhóm qua Edge Function). */
export type AccessGroupStatus = 'active' | 'disabled'
export type GroupStoryAccess = 'all' | 'selected'

export interface AccessGroup {
  id: string
  name: string
  status: AccessGroupStatus
  /** Tăng mỗi lần đặt lại mã; phiên mang version cũ bị từ chối. */
  codeVersion: number
  storyAccess: GroupStoryAccess
  /** Số truyện được chọn (chỉ có nghĩa khi storyAccess = 'selected'). */
  selectedStoryCount: number
  /** Số phiên đang còn hiệu lực (chưa thu hồi, chưa hết hạn, đúng version mã) – con số chính xác từ máy chủ. */
  activeSessions: number
  /** ISO 8601; null nếu chưa có ai vào. */
  lastSessionAt: string | null
  codeUpdatedAt: string
  createdAt: string
  updatedAt: string
}

/** Một phiên đang hoạt động (KHÔNG chứa token hay hash). */
export interface GroupSession {
  id: string
  createdAt: string
  lastSeenAt: string
  expiresAt: string
}

/** Kết quả tạo nhóm / đặt lại mã: mã hiển thị ngay ở đây. */
export interface CodeReveal {
  groupId: string
  groupName: string
  code: string
  kind: 'created' | 'reset'
  /** true = máy chủ đã lưu mã dạng MÃ HÓA nên admin xem lại được bằng "Xem mã"; false = chỉ hiện lần này (xem `storeProblem`). */
  stored: boolean
  /** Khi `stored` = false: chưa đặt CODE_VAULT_KEY, khóa đã đặt nhưng KHÔNG hợp lệ, hay lỗi mã hóa. Chỉ là mã ngắn, không chứa giá trị khóa. */
  storeProblem?: StoreProblem
}

export type StoreProblem = 'not_configured' | 'invalid_key' | 'encrypt_failed'

/**
 * Mã hiện tại của MỘT nhóm, do Edge Function admin-get-group-code giải mã theo yêu cầu (không bao giờ nằm trong danh sách nhóm).
 * `unavailable`: not_stored = nhóm tạo trước khi có két mã ("Mã cũ không thể khôi phục"); vault_not_configured = máy chủ CHƯA đặt khóa;
 * vault_key_invalid = đã đặt CODE_VAULT_KEY nhưng không hợp lệ (cần sửa cấu hình); unreadable = bản mã không giải được/không khớp; demo = chế độ demo local.
 */
export type GroupCodeView =
  | { status: 'available'; code: string }
  | { status: 'unavailable'; reason: 'not_stored' | 'vault_not_configured' | 'vault_key_invalid' | 'unreadable' | 'demo' }

export interface GroupStorySelection {
  storyAccess: GroupStoryAccess
  storyIds: string[]
}
