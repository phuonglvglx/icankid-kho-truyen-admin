/**
 * Phím lật trang của trình đọc (←/→). Hàm thuần, không phụ thuộc DOM/React nên kiểm thử được bằng node:test.
 *
 * Chỉ lật khi đúng là phím mũi tên TRẦN, để không giành mất các phím tắt của trình duyệt/hệ điều hành và của người dùng:
 *  - có Alt/Ctrl/Meta/Shift → bỏ qua (Alt+← là "Quay lại" của trình duyệt, Cmd+←/→ trên macOS, Shift+← chọn văn bản…);
 *  - `repeat` (giữ phím) → bỏ qua: giữ phím không được lật hàng loạt trang, mỗi lần lật là một lần bấm;
 *  - sự kiện đã bị nơi khác xử lý (`defaultPrevented`) hoặc đang gõ bằng bộ gõ (`isComposing`, ví dụ Telex/VNI) → bỏ qua;
 *  - đang ở ô nhập liệu (input, textarea, select, contenteditable) → bỏ qua để mũi tên di chuyển con trỏ/đổi lựa chọn.
 * KHÔNG gọi preventDefault ở đây: trình đọc không chặn hành vi mặc định của phím nào.
 */

export interface KeyEventLike {
  key: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  repeat: boolean
  defaultPrevented: boolean
  isComposing?: boolean
  /** event.target (DOM) hoặc đối tượng mô phỏng khi kiểm thử. */
  target: unknown
}

interface TargetLike {
  tagName?: string
  isContentEditable?: boolean
}

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

/** Phần tử mà mũi tên thuộc về người dùng đang nhập/chọn, không phải trình đọc. */
export function isEditableTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false
  const { tagName, isContentEditable } = target as TargetLike
  return (typeof tagName === 'string' && EDITABLE_TAGS.has(tagName.toUpperCase())) || isContentEditable === true
}

/** +1 = trang kế, −1 = trang trước, 0 = không phải việc của trình đọc. */
export function pageTurnForKey(event: KeyEventLike): 1 | -1 | 0 {
  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return 0
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return 0
  if (event.repeat || event.defaultPrevented || event.isComposing === true) return 0
  if (isEditableTarget(event.target)) return 0
  return event.key === 'ArrowRight' ? 1 : -1
}
