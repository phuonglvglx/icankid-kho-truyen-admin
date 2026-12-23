import { createContext } from 'react'
import type { SignInResult } from '@/services/childAccess/childAccess'

export type AccessState =
  /** Đang hỏi máy chủ xem phiên đã lưu còn hiệu lực không. */
  | { status: 'checking' }
  | { status: 'locked'; reason: 'none' | 'expired' | 'signed-out' }
  | { status: 'unlocked' }
  /** Không kiểm tra được (mất mạng…): KHÔNG tự đăng xuất, cho thử lại. */
  | { status: 'error'; message: string }

export interface AccessContextValue {
  state: AccessState
  unlocked: boolean
  signIn: (code: string) => Promise<SignInResult>
  /** Thoát nhóm: thu hồi phiên ở máy chủ rồi xóa token. */
  signOut: () => Promise<void>
  retry: () => void
}

export const AccessContext = createContext<AccessContextValue | null>(null)
