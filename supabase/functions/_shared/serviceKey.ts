/**
 * Chọn khóa service (đầy đủ quyền, bỏ qua RLS) cho Edge Function. Thuần (không dùng Deno) nên kiểm thử được.
 *
 * KHÔNG giả định tên secret nào có sẵn/tương thích với project. Thứ tự ưu tiên:
 *   1. ICANKID_SERVICE_KEY        — người vận hành tự đặt (ví dụ một khóa kiểu mới "sb_secret_…"); nếu đã đặt mà không hợp lệ
 *                                   thì BÁO LỖI chứ không âm thầm quay sang khóa khác (tránh dùng nhầm khóa mà không biết).
 *   2. SUPABASE_SERVICE_ROLE_KEY  — nền tảng tự cấp (khóa "legacy"); tài liệu Supabase hiện xếp vào nhóm legacy nên có thể
 *                                   không còn khi project đã tắt khóa cũ.
 * Giá trị rỗng / toàn khoảng trắng coi như CHƯA ĐẶT (không dùng toán tử ?? vì chuỗi rỗng không phải null).
 *
 * CHƯA XÁC MINH: biến SUPABASE_SECRET_KEYS (khóa mới do nền tảng cấp) — chưa hỗ trợ vì chưa xác nhận được định dạng giá trị
 * trên project thật. Muốn dùng khóa mới, đặt ICANKID_SERVICE_KEY=sb_secret_… rồi kiểm tra trên staging.
 *
 * Hàm này không bao giờ trả giá trị khóa trong thông điệp lỗi, chỉ trả TÊN biến và một mã vấn đề.
 */

export const SERVICE_KEY_VARS = ['ICANKID_SERVICE_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const

export type ServiceKeyResult = { ok: true; key: string; source: (typeof SERVICE_KEY_VARS)[number] } | { ok: false; problem: string }

function jwtRole(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload: unknown = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)))
    const role = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).role : null
    return typeof role === 'string' ? role : null
  } catch {
    return null
  }
}

/** Khóa này có đúng là khóa service không (không phải anon/publishable, không phải giá trị bừa)? */
export function validateServiceKey(key: string): string | null {
  if (key.startsWith('sb_publishable_')) return 'service_key_is_publishable'
  if (key.startsWith('sb_secret_')) return key.length >= 20 ? null : 'service_key_malformed'
  const role = jwtRole(key)
  if (role === null) return 'service_key_unrecognized_format'
  return role === 'service_role' ? null : 'service_key_wrong_role'
}

export function resolveServiceKey(get: (name: string) => string | undefined): ServiceKeyResult {
  for (const source of SERVICE_KEY_VARS) {
    const value = (get(source) ?? '').trim()
    if (value === '') continue
    const problem = validateServiceKey(value)
    if (problem) return { ok: false, problem: `${problem}:${source}` }
    return { ok: true, key: value, source }
  }
  return { ok: false, problem: 'service_key_missing' }
}
