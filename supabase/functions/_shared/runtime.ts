// PHẦN DUY NHẤT phụ thuộc Deno / Supabase: đọc biến môi trường, tạo client service_role và khởi động máy chủ.
// Mọi logic nghiệp vụ nằm ở handlers.ts (đã có kiểm thử đơn vị).
//
// Phiên bản supabase-js được GHIM CHÍNH XÁC (không dùng "@2" trôi theo bản mới). Khi nâng cấp: đổi cả ở đây, trong
// tsconfig.functions.json (paths) và package.json, rồi kiểm tra lại trên staging.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0'
import { parseClientIpConfig } from './clientIp.ts'
import { handleRequest, type Deps, type FunctionName } from './handlers.ts'
import { resolveServiceKey } from './serviceKey.ts'

const BUCKET = 'story-images'

const number = (value: string | undefined, fallback: number) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export function buildDeps(): Deps {
  const get = (name: string) => Deno.env.get(name)
  const url = (get('SUPABASE_URL') ?? '').trim()
  const publicUrl = (get('PUBLIC_SUPABASE_URL') ?? '').trim().replace(/\/+$/, '')

  // Khóa service: xem serviceKey.ts (không giả định tên secret nào có sẵn; chuỗi rỗng = chưa đặt; sai loại khóa = báo lỗi).
  const key = resolveServiceKey(get)
  const configProblem = url === '' ? 'supabase_url_missing' : key.ok ? null : key.problem
  if (key.ok) console.info(`[runtime] khóa service lấy từ biến ${key.source}`) // chỉ TÊN biến, không bao giờ giá trị

  // Header IP: mặc định KHÔNG tin header nào (xem clientIp.ts). Chỉ bật khi đã kiểm chứng trên staging.
  const ip = parseClientIpConfig(get('CLIENT_IP_HEADER'))
  if (ip.problem) console.error(`[runtime] CLIENT_IP_HEADER sai cú pháp: bỏ qua, giới hạn tốc độ chạy ở chế độ global`)

  let client: SupabaseClient | null = null
  const db = (): SupabaseClient => {
    if (!key.ok || url === '') throw new Error('not_configured') // handlers đã chặn từ trước nhờ configProblem; đây là lớp phòng thủ thứ hai
    return (client ??= createClient(url, key.key, { auth: { persistSession: false, autoRefreshToken: false } }))
  }

  return {
    env: {
      // CODE_PEPPER: chuỗi ngẫu nhiên >= 32 ký tự, CHỈ nằm trong Edge Function Secrets.
      pepper: get('CODE_PEPPER') ?? '',
      // CODE_VAULT_KEY: base64 của ĐÚNG 32 byte ngẫu nhiên (khóa AES-256-GCM của két mã), CHỈ nằm trong Edge Function Secrets. Khác CODE_PEPPER.
      vaultKey: get('CODE_VAULT_KEY') ?? '',
      allowedOrigins: (get('ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim()).filter(Boolean),
      sessionTtlSeconds: number(get('SESSION_TTL_SECONDS'), 24 * 3600),
      signedUrlTtlSeconds: number(get('SIGNED_URL_TTL_SECONDS'), 300),
      clientIp: ip.config,
      configProblem,
    },
    rpc: async (fn, args) => {
      const { data, error } = await db().rpc(fn, args)
      return { data, error: error ? { code: error.code, message: error.message } : null }
    },
    getUserIdFromJwt: async (jwt) => {
      const { data, error } = await db().auth.getUser(jwt) // xác thực chữ ký và hạn của JWT với Supabase Auth
      return error || !data.user ? null : data.user.id
    },
    signImages: async (paths, ttl) => {
      const { data, error } = await db().storage.from(BUCKET).createSignedUrls(paths, ttl)
      if (error) throw new Error('sign_failed')
      const internalOrigin = url.replace(/\/+$/, '')
      return (data ?? []).flatMap((item) => {
        if (!item.signedUrl || !item.path) return []
        const signed =
          publicUrl && internalOrigin && item.signedUrl.startsWith(internalOrigin)
            ? `${publicUrl}${item.signedUrl.slice(internalOrigin.length)}`
            : item.signedUrl
        return [{ path: item.path, url: signed }]
      })
    },
  }
}

export function serve(name: FunctionName) {
  let deps: Deps | null = null
  Deno.serve((req) => handleRequest(name, req, (deps ??= buildDeps())))
}
