/** Tiện ích HTTP dùng chung (thuần, không phụ thuộc Deno). */

export const ALLOWED_HEADERS = 'authorization, apikey, content-type, x-child-session, x-client-info'
export const MAX_BODY_BYTES = 16 * 1024

export interface CorsConfig {
  /** Danh sách origin được phép (ví dụ https://kho-truyen.pages.dev). Rỗng = không origin nào. */
  allowedOrigins: string[]
}

/** Origin được phép? Không có header Origin (curl, server khác) thì cho qua: CORS chỉ để bảo vệ trình duyệt. */
export const isOriginAllowed = (origin: string | null, allowed: string[]) => origin === null || allowed.includes(origin)

export function baseHeaders(origin: string | null, cors: CorsConfig): Headers {
  const headers = new Headers({
    'cache-control': 'no-store', // không bao giờ cache mã, token, URL ký
    'x-content-type-options': 'nosniff',
    vary: 'Origin',
  })
  if (origin !== null && cors.allowedOrigins.includes(origin)) {
    headers.set('access-control-allow-origin', origin)
    headers.set('access-control-allow-headers', ALLOWED_HEADERS)
    headers.set('access-control-allow-methods', 'POST, OPTIONS')
    headers.set('access-control-max-age', '600')
  }
  return headers
}

export function jsonResponse(status: number, body: unknown, headers: Headers, extra: Record<string, string> = {}): Response {
  const h = new Headers(headers)
  h.set('content-type', 'application/json; charset=utf-8')
  for (const [k, v] of Object.entries(extra)) h.set(k, v)
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: h })
}

export type BodyResult = { ok: true; value: Record<string, unknown> } | { ok: false; status: 400 | 413 | 415 }

/** Đọc JSON có giới hạn dung lượng. Bắt buộc content-type JSON (ép trình duyệt phải preflight CORS). */
export async function readJsonBody(req: Request): Promise<BodyResult> {
  if (!(req.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return { ok: false, status: 415 }
  const declared = Number(req.headers.get('content-length') ?? 0)
  if (declared > MAX_BODY_BYTES) return { ok: false, status: 413 }
  const text = await req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return { ok: false, status: 413 }
  try {
    const parsed: unknown = text.trim() === '' ? {} : JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { ok: false, status: 400 }
    return { ok: true, value: parsed as Record<string, unknown> }
  } catch {
    return { ok: false, status: 400 }
  }
}

// Xác định nguồn truy cập (IP) để giới hạn tốc độ: xem clientIp.ts. Cố ý KHÔNG có hàm "lấy IP từ header bất kỳ" ở đây:
// header do client gửi không đáng tin nếu chưa được kiểm chứng và cấu hình rõ ràng (CLIENT_IP_HEADER).

export const bearerToken = (headers: Headers): string | null => {
  const match = /^Bearer\s+(\S{10,4096})$/i.exec(headers.get('authorization') ?? '')
  return match ? match[1] : null
}
