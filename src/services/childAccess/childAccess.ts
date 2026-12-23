import { DEMO_ACCESS_CODE } from '@/features/auth/mock-data'
import { IS_SUPABASE } from '@/config/dataSource'
import { StorageError } from '../errors'
import { callChildFunction, rawFunctionCall } from './childApi'
import { clearChildToken, getStoredChildToken, storeChildToken } from './childSession'

/** Kết quả nhập mã. Cố ý chỉ có 2 lý do thất bại để không lộ nhóm nào tồn tại / bị khóa. */
export type SignInResult = { ok: true } | { ok: false; reason: 'invalid' | 'rate_limited'; retryAfterSeconds?: number }

export interface ChildAccess {
  /** Có phiên đã lưu cần kiểm tra không? */
  hasStoredSession(): boolean
  signIn(code: string): Promise<SignInResult>
  /** true = phiên còn hiệu lực (máy chủ xác nhận). Ném lỗi nếu không kiểm tra được (mất mạng…). */
  checkSession(): Promise<boolean>
  signOut(): Promise<void>
}

// ───────────── Chế độ demo local: KHÔNG phải bảo mật, chỉ để xem giao diện ─────────────
const DEMO_FLAG = 'icankid.demo.unlocked'
const normalize = (code: string) => code.replace(/[\s-]/g, '').toUpperCase()

const localDemo: ChildAccess = {
  hasStoredSession: () => {
    try {
      return sessionStorage.getItem(DEMO_FLAG) === '1'
    } catch {
      return false
    }
  },
  async signIn(code) {
    await new Promise((resolve) => setTimeout(resolve, 400))
    if (normalize(code) !== DEMO_ACCESS_CODE) return { ok: false, reason: 'invalid' }
    try {
      sessionStorage.setItem(DEMO_FLAG, '1')
    } catch {
      // bỏ qua
    }
    return { ok: true }
  },
  checkSession: async () => localDemo.hasStoredSession(),
  async signOut() {
    try {
      sessionStorage.removeItem(DEMO_FLAG)
    } catch {
      // bỏ qua
    }
  },
}

// ───────────── Supabase: phiên thật, kiểm tra ở máy chủ ─────────────
const supabaseAccess: ChildAccess = {
  hasStoredSession: () => getStoredChildToken() !== null,

  async signIn(code) {
    const { status, body } = await rawFunctionCall<{ sessionToken?: string }>('create-child-session', { code })
    if (status === 200 && typeof body.sessionToken === 'string') {
      storeChildToken(body.sessionToken)
      return { ok: true }
    }
    if (status === 429) return { ok: false, reason: 'rate_limited', retryAfterSeconds: Math.max(1, Number(body.retryAfter) || 60) }
    if (status === 401) return { ok: false, reason: 'invalid' }
    throw new StorageError('Máy chủ đang bận. Hãy thử lại sau một chút.')
  },

  async checkSession() {
    if (!getStoredChildToken()) return false
    try {
      await callChildFunction('validate-child-session')
      return true
    } catch (error) {
      // callChildFunction đã xóa token khi máy chủ nói phiên không hợp lệ
      if (getStoredChildToken() === null) return false
      throw error
    }
  },

  async signOut() {
    const token = getStoredChildToken()
    if (token) {
      // Thu hồi phiên ở máy chủ (không chặn việc thoát nếu mất mạng)
      await rawFunctionCall('revoke-child-session', {}, { 'x-child-session': token }).catch(() => undefined)
    }
    clearChildToken()
  },
}

export const childAccess: ChildAccess = IS_SUPABASE ? supabaseAccess : localDemo

