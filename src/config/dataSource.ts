import { readSupabaseConfig, resolveDataSource } from './supabaseConfig'

const runtimeEnv =
  typeof window !== 'undefined' &&
  typeof (window as { __KHO_TRUYEN_ENV__?: unknown }).__KHO_TRUYEN_ENV__ === 'object' &&
  (window as { __KHO_TRUYEN_ENV__?: Record<string, unknown> | null }).__KHO_TRUYEN_ENV__ !== null
    ? ((window as { __KHO_TRUYEN_ENV__?: Record<string, unknown> }).__KHO_TRUYEN_ENV__ ?? {})
    : {}

const env: Record<string, unknown> = {
  ...(import.meta.env as Record<string, unknown>),
  ...runtimeEnv,
}

/** Nguồn dữ liệu đang dùng: 'local' (localStorage/IndexedDB, demo) hoặc 'supabase'. */
export const DATA_SOURCE = resolveDataSource(env)
export const IS_SUPABASE = DATA_SOURCE === 'supabase'

/** Kết quả đọc cấu hình Supabase (chỉ có ý nghĩa khi IS_SUPABASE). */
export const SUPABASE_CONFIG = readSupabaseConfig(env)

/** Đường dẫn công khai sang Vườn Cổ tích (trang của bé) ở dự án sân chơi. */
export const PUBLIC_READER_URL =
  typeof env.VITE_PUBLIC_READER_URL === 'string' && env.VITE_PUBLIC_READER_URL.trim()
    ? env.VITE_PUBLIC_READER_URL.trim()
    : 'https://sanchoi.icankid.vn/thu-vien'
