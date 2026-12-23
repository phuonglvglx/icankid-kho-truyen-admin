// Khởi động máy chủ dev của Vite với biến môi trường ghi đè (biến của tiến trình ưu tiên hơn .env nên KHÔNG chạm .env và
// không bao giờ nối tới project Supabase thật). Dừng gọn khi xong.
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = fileURLToPath(new URL('../../', import.meta.url))

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
/** Khóa "anon" GIẢ (JWT có role=anon) cho chế độ Supabase giả lập; không phải khóa thật. */
export const FAKE_ANON_KEY = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: 'mock', role: 'anon', exp: 4102444800 })}.mock-signature`
export const MOCK_SUPABASE_URL = 'https://mock-project.supabase.test'

async function waitFor(url, ms = 60000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    try {
      const res = await fetch(url)
      if (res.status < 500) return
    } catch {
      // chưa sẵn sàng
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error(`Máy chủ dev không lên được: ${url}`)
}

export async function startVite({ port, env }) {
  const child = spawn('npx', ['vite', '--port', String(port), '--strictPort', '--bypass-lock'], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: 'ignore',
    detached: true,
  })
  await waitFor(`http://localhost:${port}/`)
  return {
    url: `http://localhost:${port}`,
    stop() {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        // đã dừng
      }
    },
  }
}

/**
 * BẢN PRODUCTION thật: `vite build` vào thư mục tạm (biến môi trường ghi đè được đóng gói vào bản build, không chạm .env, không đụng dist/ của dự án)
 * rồi `vite preview`. Khác máy chủ dev: không có React StrictMode, không có đóng gói sẵn phụ thuộc lúc chạy, mã đã được rút gọn.
 */
export async function startPreview({ port, env }) {
  const outDir = join(tmpdir(), `icankid-e2e-preview-${port}`)
  const fullEnv = { ...process.env, ...env }
  const built = await new Promise((resolve) => {
    const build = spawn('npx', ['vite', 'build', '--outDir', outDir, '--emptyOutDir'], { cwd: ROOT, env: fullEnv, stdio: 'ignore' })
    build.on('exit', (code) => resolve(code === 0))
    build.on('error', () => resolve(false))
  })
  if (!built) throw new Error('vite build (bản preview) thất bại')
  const child = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort', '--outDir', outDir], {
    cwd: ROOT,
    env: fullEnv,
    stdio: 'ignore',
    detached: true,
  })
  await waitFor(`http://localhost:${port}/`)
  return {
    url: `http://localhost:${port}`,
    stop() {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        // đã dừng
      }
      rmSync(outDir, { recursive: true, force: true })
    },
  }
}

export const localEnv = () => ({ VITE_DATA_SOURCE: 'local', VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' })
export const mockSupabaseEnv = () => ({ VITE_DATA_SOURCE: 'supabase', VITE_SUPABASE_URL: MOCK_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: FAKE_ANON_KEY })
