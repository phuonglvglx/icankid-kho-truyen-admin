import type { AccessGroup, GroupCodeView, GroupSession, StoreProblem } from '../types/access.ts'

/** Chuyển hàng trả về từ các hàm admin_* thành kiểu của ứng dụng. Hàm thuần. */

export interface AccessGroupRow {
  id: string
  name: string
  status: string
  code_version: number
  story_access: string
  selected_story_count: number
  active_sessions: number
  last_session_at: string | null
  code_updated_at: string
  created_at: string
  updated_at: string
}

export interface GroupSessionRow {
  id: string
  created_at: string
  last_seen_at: string
  expires_at: string
}

export const rowToAccessGroup = (row: AccessGroupRow): AccessGroup => ({
  id: row.id,
  name: row.name,
  status: row.status === 'active' ? 'active' : 'disabled', // giá trị lạ → coi như khóa (an toàn)
  codeVersion: row.code_version,
  storyAccess: row.story_access === 'selected' ? 'selected' : 'all',
  selectedStoryCount: row.selected_story_count,
  activeSessions: row.active_sessions,
  lastSessionAt: row.last_session_at,
  codeUpdatedAt: row.code_updated_at,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
})

export const rowToGroupSession = (row: GroupSessionRow): GroupSession => ({
  id: row.id,
  createdAt: row.created_at,
  lastSeenAt: row.last_seen_at,
  expiresAt: row.expires_at,
})

const CODE_PATTERN = /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/

/**
 * Phản hồi 2xx của admin-get-group-code → GroupCodeView. Chỉ nhận mã ĐÚNG định dạng do hệ thống sinh (không tin mù quáng vào phản hồi);
 * lý do lạ hoặc thiếu → coi là không đọc được (an toàn, không hiện gì sai). Hàm thuần.
 */
export function responseToGroupCode(body: { code?: unknown; reason?: unknown }): GroupCodeView {
  if (typeof body.code === 'string' && CODE_PATTERN.test(body.code)) return { status: 'available', code: body.code }
  if (body.reason === 'not_stored' || body.reason === 'vault_not_configured' || body.reason === 'vault_key_invalid') return { status: 'unavailable', reason: body.reason }
  return { status: 'unavailable', reason: 'unreadable' }
}

const STORE_PROBLEMS: readonly StoreProblem[] = ['not_configured', 'invalid_key', 'encrypt_failed']

/** `storeProblem` do máy chủ trả khi không lưu được bản mã: chỉ nhận giá trị đã biết (giá trị lạ → undefined). Hàm thuần. */
export const toStoreProblem = (value: unknown): StoreProblem | undefined => STORE_PROBLEMS.find((p) => p === value)
