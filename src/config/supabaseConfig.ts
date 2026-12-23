/**
 * Đọc và kiểm tra cấu hình Supabase từ biến môi trường của Vite. Hàm thuần (nhận env làm tham số) để kiểm thử được.
 *
 * Chỉ dùng khóa PUBLIC (anon/publishable) ở frontend. Mọi biến VITE_* đều bị đóng gói vào JavaScript phía trình
 * duyệt, nên nếu ai đó lỡ dán khóa BÍ MẬT (service_role / sb_secret_…) vào đây, ứng dụng từ chối khởi tạo.
 */

export type DataSource = 'local' | 'supabase'

export type SupabaseConfigResult =
  | { ok: true; url: string; anonKey: string }
  | { ok: false; kind: 'missing' | 'invalid-url' | 'secret-key'; problem: string }

type Env = Record<string, unknown>

const asText = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** Đọc "role" trong payload của một JWT (không xác thực chữ ký, chỉ để nhận diện loại khóa). */
function jwtRole(token: string): string | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = decodeURIComponent(
      atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='))
        .split('')
        .map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`)
        .join(''),
    )
    const payload: unknown = JSON.parse(json)
    return typeof payload === 'object' && payload !== null && typeof (payload as { role?: unknown }).role === 'string'
      ? (payload as { role: string }).role
      : null
  } catch {
    return null
  }
}

export function readSupabaseConfig(env: Env): SupabaseConfigResult {
  const url = asText(env.VITE_SUPABASE_URL)
  const anonKey = asText(env.VITE_SUPABASE_ANON_KEY)

  if (!url || !anonKey) {
    return {
      ok: false,
      kind: 'missing',
      problem: 'Chưa cấu hình VITE_SUPABASE_URL và/hoặc VITE_SUPABASE_ANON_KEY.',
    }
  }

  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('giao thức')
  } catch {
    return { ok: false, kind: 'invalid-url', problem: 'VITE_SUPABASE_URL không phải một địa chỉ http(s) hợp lệ.' }
  }

  if (anonKey.startsWith('sb_secret_') || jwtRole(anonKey) === 'service_role') {
    return {
      ok: false,
      kind: 'secret-key',
      problem:
        'VITE_SUPABASE_ANON_KEY đang chứa khóa BÍ MẬT (service_role / secret). Tuyệt đối không dùng khóa này ở frontend: hãy xóa nó khỏi .env ngay, rồi đổi (rotate) khóa trong Supabase Dashboard vì nó có thể đã bị lộ.',
    }
  }

  return { ok: true, url: url.replace(/\/+$/, ''), anonKey }
}

/**
 * Chọn nguồn dữ liệu. Mặc định an toàn: khi chạy dev là 'local' (dữ liệu demo trong trình duyệt);
 * khi build production là 'supabase' để không vô tình mở khu quản trị không đăng nhập.
 */
export function resolveDataSource(env: Env): DataSource {
  const explicit = asText(env.VITE_DATA_SOURCE)
  if (explicit === 'local' || explicit === 'supabase') return explicit
  return env.DEV === true ? 'local' : 'supabase'
}
