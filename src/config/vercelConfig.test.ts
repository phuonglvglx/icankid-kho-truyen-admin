import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * Bảo vệ vercel.json:
 *  - CSP Report-Only ở đây phải GIỐNG HỆT public/_headers (cùng một chính sách cho hai nền tảng; không ai nới lỏng một bên);
 *  - vẫn chỉ ở chế độ Report-Only, không có tiêu đề nào khác ngoài chính sách này;
 *  - SPA rewrite phủ mọi route của React Router (tải lại / vào thẳng đường dẫn), nhưng không nuốt thư mục /assets/.
 * Lưu ý: Vercel ưu tiên tệp tĩnh có thật (dist/…) trước rewrite, nên rewrite chỉ áp dụng cho đường dẫn không phải tệp.
 */
interface VercelConfig {
  rewrites: { source: string; destination: string }[]
  headers: { source: string; headers: { key: string; value: string }[] }[]
}
const config = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')) as VercelConfig
const headersText = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8')

const headersFileLines = headersText.split(/\r?\n/).filter((l) => !l.trim().startsWith('#') && l.trim() !== '')
const reportOnlyLine = headersFileLines.find((l) => /^\s*Content-Security-Policy-Report-Only\s*:/i.test(l))
const headersFileValue = (reportOnlyLine ?? '').replace(/^[^:]*:/, '').trim()

// Vercel dùng cú pháp path-to-regexp; với các mẫu trong tệp này, bao ^…$ quanh `source` cho đúng ngữ nghĩa khớp toàn đường dẫn.
const matches = (source: string, path: string) => new RegExp(`^${source}$`).test(path)

test('vercel.json: CSP Report-Only giống HỆT public/_headers và áp dụng cho mọi đường dẫn', () => {
  assert.ok(headersFileValue.length > 0, 'không đọc được chính sách từ public/_headers')
  assert.equal(config.headers.length, 1, 'chỉ mong đợi một khối headers')
  const block = config.headers[0]
  for (const path of ['/', '/library', '/story/abc', '/admin/login', '/assets/index-abc123.js', '/favicon.svg']) {
    assert.ok(matches(block.source, path), `khối headers không áp dụng cho ${path}`)
  }
  assert.deepEqual(block.headers.map((h) => h.key), ['Content-Security-Policy-Report-Only'], 'có tiêu đề ngoài chính sách đã duyệt')
  assert.equal(block.headers[0].value, headersFileValue, 'vercel.json lệch với public/_headers')
})

test('vercel.json: không có CSP bắt buộc (vẫn Report-Only)', () => {
  const keys = config.headers.flatMap((h) => h.headers.map((x) => x.key.toLowerCase()))
  assert.ok(!keys.includes('content-security-policy'), 'CSP bắt buộc đã được bật (chưa được phép ở bước này)')
})

test('vercel.json: SPA rewrite phủ mọi route của ứng dụng, không nuốt /assets/', () => {
  assert.equal(config.rewrites.length, 1)
  const [rule] = config.rewrites
  assert.equal(rule.destination, '/index.html')
  const routes = ['/', '/library', '/story/cay-bang-than', '/admin', '/admin/login', '/admin/stories', '/admin/stories/new',
    '/admin/stories/cay-bang-than/preview', '/admin/access-groups', '/khong-ton-tai', '/library/']
  for (const route of routes) assert.ok(matches(rule.source, route), `rewrite không áp dụng cho ${route}`)
  for (const asset of ['/assets/index-abc123.js', '/assets/index-abc123.css', '/assets/font.woff2']) {
    assert.ok(!matches(rule.source, asset), `rewrite nuốt tệp tĩnh ${asset} (thiếu tệp sẽ trả HTML với mã 200)`)
  }
})
