import { readSupabaseConfig } from './supabaseConfig.ts'

/**
 * Mọi biến VITE_* đều bị đóng gói vào JavaScript gửi tới trình duyệt. Hàm này tìm những thứ KHÔNG ĐƯỢC nằm ở đó
 * (khóa bí mật, mật khẩu…). vite.config.ts gọi nó khi build để build thất bại thay vì đưa bí mật ra công khai.
 */
const FORBIDDEN_NAME = /(SERVICE_ROLE|SECRET|PRIVATE|PASSWORD|JWT_SECRET|DB_URL|DATABASE_URL)/i

export function findSecretLeaks(env: Record<string, string | undefined>): string[] {
  const problems: string[] = []

  for (const name of Object.keys(env)) {
    if (name.startsWith('VITE_') && FORBIDDEN_NAME.test(name)) {
      problems.push(`Biến ${name} có tên của một thông tin bí mật. Biến VITE_* sẽ bị đóng gói vào trình duyệt: hãy xóa nó.`)
    }
  }

  const config = readSupabaseConfig(env)
  if (!config.ok && config.kind === 'secret-key') problems.push(config.problem)

  // chuỗi kết nối database có kèm mật khẩu
  for (const [name, value] of Object.entries(env)) {
    if (name.startsWith('VITE_') && typeof value === 'string' && /postgres(ql)?:\/\/[^/\s:@]+:[^@\s]+@/i.test(value)) {
      problems.push(`Biến ${name} chứa chuỗi kết nối database có mật khẩu.`)
    }
  }
  return problems
}
