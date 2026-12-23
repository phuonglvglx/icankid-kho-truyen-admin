// Bộ khung kiểm thử trình duyệt: chạy từng bước, đếm đạt/lỗi, gom lỗi console/mạng. Chỉ dùng cho kiểm thử, không phải mã ứng dụng.
import { chromium } from 'playwright-core'

export const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome'

export async function launch() {
  return chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] })
}

export function createRunner(title) {
  const state = { passed: 0, failed: [], problems: [] }
  console.log(`\n══ ${title}`)
  return {
    state,
    section: (name) => console.log(`\n${name}`),
    async step(name, fn) {
      try {
        await fn()
        state.passed++
        console.log('  ✓', name)
      } catch (error) {
        const reason = String(error?.message ?? error).split('\n')[0].slice(0, 300)
        state.failed.push(`${name}: ${reason}`)
        console.log('  ✗', name, '\n     ', reason)
      }
    },
    /** Gắn bộ thu lỗi console/mạng cho một trang. `allow`: danh sách regex bỏ qua (lỗi cố ý do phép thử gây ra). */
    watch(page, tag, allow = []) {
      const ignore = (text) => allow.some((re) => re.test(text))
      page.on('console', (m) => {
        if (!['error', 'warning'].includes(m.type())) return
        const text = m.text()
        if (!ignore(text)) state.problems.push(`[${tag}] console.${m.type()}: ${text.slice(0, 220)}`)
      })
      page.on('pageerror', (e) => state.problems.push(`[${tag}] pageerror: ${e.message.slice(0, 220)}`))
      page.on('requestfailed', (r) => {
        const err = r.failure()?.errorText ?? ''
        if (err === 'net::ERR_ABORTED') return // hủy do điều hướng/đổi trang: bình thường
        const text = `${r.url()} ${err}`
        if (!ignore(text)) state.problems.push(`[${tag}] requestfailed: ${text.slice(0, 220)}`)
      })
    },
    finish() {
      const uniq = [...new Set(state.problems)]
      console.log(`\nKết quả (${title}): ${state.passed} đạt, ${state.failed.length} lỗi, ${uniq.length} vấn đề console/mạng`)
      state.failed.forEach((f) => console.log('  ✗', f))
      uniq.forEach((p) => console.log('  •', p))
      return state.failed.length === 0 && uniq.length === 0
    },
  }
}

export const eq = (actual, expected, msg) => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${msg}: mong đợi ${JSON.stringify(expected)}, nhận ${JSON.stringify(actual)}`)
}
export const ok = (value, msg) => {
  if (!value) throw new Error(msg)
}
