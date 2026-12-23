import { createContext } from 'react'

/** Lý do đang ở trạng thái chưa đăng nhập. */
export type SignedOutReason = 'none' | 'signed-out' | 'expired'

export type AdminAuthState =
  | { status: 'loading' }
  /** Chọn nguồn Supabase nhưng thiếu/sai cấu hình kết nối. */
  | { status: 'config-missing'; problem: string }
  | { status: 'signed-out'; reason: SignedOutReason }
  /** Đăng nhập được nhưng KHÔNG có quyền quản trị (database trả lời is_admin() = false). */
  | { status: 'forbidden'; email: string | null }
  /** Đã đăng nhập và database xác nhận là admin. */
  | { status: 'admin'; email: string | null }
  /** Không kiểm tra được quyền (lỗi mạng/máy chủ), có thể thử lại. */
  | { status: 'error'; message: string }
  /** Chế độ demo local: không có đăng nhập thật, dữ liệu chỉ nằm trong trình duyệt. */
  | { status: 'local-demo' }

export interface AdminAuthContextValue {
  state: AdminAuthState
  /** Ném SignInError (thông báo tiếng Việt) nếu thất bại. */
  signIn: (email: string, password: string) => Promise<void>
  signOut: () => Promise<void>
  /** Kiểm tra lại quyền sau lỗi mạng. */
  retry: () => void
}

export class SignInError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SignInError'
  }
}

export const AdminAuthContext = createContext<AdminAuthContextValue | null>(null)
