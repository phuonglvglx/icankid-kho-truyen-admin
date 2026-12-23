/** Hình dạng tối thiểu của lỗi đăng nhập từ supabase-js (AuthError). */
export interface AuthErrorLike {
  status?: number | null
  code?: string | null
  name?: string | null
  message?: string | null
}

/**
 * Thông báo đăng nhập thất bại. Cố ý KHÔNG phân biệt "sai email" với "sai mật khẩu" để không lộ email nào có tài khoản.
 */
export function mapAuthError(error: AuthErrorLike): string {
  const code = error.code ?? ''
  const message = (error.message ?? '').toLowerCase()
  const status = error.status ?? 0

  if (code === 'invalid_credentials' || /invalid login credentials/.test(message)) return 'Email hoặc mật khẩu không đúng.'
  if (code === 'email_not_confirmed' || /email not confirmed/.test(message)) {
    return 'Tài khoản này chưa được xác nhận. Hãy liên hệ người quản trị hệ thống.'
  }
  if (status === 429 || /rate.?limit|too many/.test(`${code} ${message}`)) {
    return 'Bạn đã thử quá nhiều lần. Hãy chờ vài phút rồi thử lại.'
  }
  if (error.name === 'AuthRetryableFetchError' || /failed to fetch|network|load failed/.test(message) || status === 0) {
    return 'Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.'
  }
  if (status >= 500) return 'Máy chủ đang gặp sự cố. Hãy thử lại sau.'
  return 'Đăng nhập không thành công. Hãy thử lại.'
}
