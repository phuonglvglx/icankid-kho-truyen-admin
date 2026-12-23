import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { SUPABASE_CONFIG } from '@/config/dataSource'
import { ConfigError } from '../errors'

/** Khóa lưu phiên đăng nhập trong localStorage (cố định để đăng xuất xóa được ngay cả khi mất mạng). */
export const AUTH_STORAGE_KEY = 'icankid.admin-auth'

let client: SupabaseClient | null = null

/**
 * Client Supabase dùng chung (khởi tạo lười, chỉ khi cần). Chỉ dùng khóa PUBLIC (anon); mọi quyền hạn thật sự
 * do database quyết định qua Row Level Security. Không bao giờ dùng khóa service_role ở đây.
 */
export function getSupabase(): SupabaseClient {
  if (client) return client
  if (!SUPABASE_CONFIG.ok) throw new ConfigError(SUPABASE_CONFIG.problem)
  client = createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.anonKey, {
    auth: {
      storageKey: AUTH_STORAGE_KEY,
      persistSession: true, // làm mới trang vẫn giữ phiên
      autoRefreshToken: true,
      detectSessionInUrl: false, // không có đăng nhập qua liên kết/OAuth
    },
  })
  return client
}
