/**
 * Lưu token phiên của trẻ (chỉ token, KHÔNG bao giờ lưu mã nhóm) và thông báo khi phiên không còn hiệu lực.
 *
 * Token nằm trong sessionStorage: mất khi đóng tab, không chia sẻ giữa các tab, không tồn tại lâu như localStorage.
 * ĐÁNH GIÁ RỦI RO: bất kỳ mã JavaScript nào chạy được trong trang (XSS) đều đọc được sessionStorage và lấy được token
 * trong thời hạn của phiên. Giảm thiểu: React tự thoát ký tự, không dùng dangerouslySetInnerHTML, phiên có hạn,
 * admin thu hồi được ngay (đặt lại mã / khóa nhóm / thu hồi phiên) và máy chủ kiểm tra lại ở MỌI yêu cầu.
 * Cách khác (cookie HttpOnly) chống XSS đọc token tốt hơn nhưng cần Edge Function đặt cookie cùng site và xử lý CSRF; chưa làm.
 */

const KEY = 'icankid.child-session'

export function getStoredChildToken(): string | null {
  try {
    const value = sessionStorage.getItem(KEY)
    return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null
  } catch {
    return null
  }
}

export function storeChildToken(token: string) {
  try {
    sessionStorage.setItem(KEY, token)
  } catch {
    // sessionStorage bị chặn: không lưu được, phiên sẽ mất khi tải lại trang
  }
}

export function clearChildToken() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // bỏ qua
  }
}

type Listener = () => void
const listeners = new Set<Listener>()

/** Đăng ký nhận thông báo "phiên không còn hiệu lực". Trả về hàm hủy đăng ký. */
export function onChildSessionInvalid(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Máy chủ báo phiên không hợp lệ: xóa token và báo cho giao diện quay về trang nhập mã. */
export function invalidateChildSession() {
  clearChildToken()
  for (const listener of [...listeners]) listener()
}
