import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * Bảo vệ cấu hình CSP trong public/_headers:
 *  - phải đang ở chế độ REPORT-ONLY (chưa được bật bắt buộc khi chưa có dữ liệu thực tế);
 *  - phải đủ chặt ở các chỗ quan trọng, và không bị nới lỏng nhầm;
 *  - mã nguồn index.html không được có script inline (sẽ vi phạm script-src 'self' khi CSP được bật bắt buộc).
 */
const headersText = readFileSync(new URL('../../public/_headers', import.meta.url), 'utf8')
const indexHtml = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')

const lines = headersText.split(/\r?\n/).filter((l) => !l.trim().startsWith('#'))
const reportOnlyLine = lines.find((l) => /^\s*Content-Security-Policy-Report-Only\s*:/i.test(l))
const policy = new Map<string, string[]>()
for (const part of (reportOnlyLine ?? '').replace(/^[^:]*:/, '').split(';')) {
  const [name, ...values] = part.trim().split(/\s+/)
  if (name) policy.set(name.toLowerCase(), values)
}

test('CSP có mặt và đang ở chế độ Report-Only; KHÔNG có CSP bắt buộc', () => {
  assert.ok(reportOnlyLine, 'thiếu tiêu đề Content-Security-Policy-Report-Only')
  assert.ok(!lines.some((l) => /^\s*Content-Security-Policy\s*:/i.test(l)), 'CSP bắt buộc đã được bật (chưa được phép ở bước này)')
})

test('CSP: script chỉ từ chính trang; không unsafe-inline/unsafe-eval/wildcard/http:/data: ở script, object, base', () => {
  assert.deepEqual(policy.get('default-src'), ["'self'"])
  assert.deepEqual(policy.get('script-src'), ["'self'"])
  assert.deepEqual(policy.get('object-src'), ["'none'"])
  assert.deepEqual(policy.get('base-uri'), ["'self'"])
  assert.deepEqual(policy.get('form-action'), ["'self'"])
  assert.deepEqual(policy.get('frame-ancestors'), ["'none'"])
  for (const directive of ['default-src', 'script-src', 'object-src', 'base-uri']) {
    const values = (policy.get(directive) ?? []).join(' ')
    assert.ok(!/unsafe-eval|unsafe-inline|\*|http:|data:|blob:/.test(values), `${directive} bị nới lỏng: ${values}`)
  }
})

test('CSP: không làm hỏng chức năng — Supabase (connect/img), ảnh blob:/data: của chế độ demo, font tự lưu', () => {
  assert.ok(policy.get('connect-src')?.includes("'self'") && policy.get('connect-src')?.includes('https://*.supabase.co'), 'connect-src thiếu Supabase')
  const img = policy.get('img-src') ?? []
  for (const need of ["'self'", 'data:', 'blob:', 'https://*.supabase.co']) assert.ok(img.includes(need), `img-src thiếu ${need}`)
  assert.deepEqual(policy.get('font-src'), ["'self'"])
  assert.ok(policy.get('style-src')?.includes("'self'"))
  // mọi nguồn mạng ngoài phải là HTTPS (không http:, không ws: không mã hóa)
  for (const [name, values] of policy) for (const v of values) assert.ok(!/^(http|ws):/i.test(v), `${name} cho phép nguồn không mã hóa: ${v}`)
})

test('index.html không có script inline (sẽ vi phạm script-src \'self\' khi CSP được bật bắt buộc)', () => {
  const scripts = indexHtml.match(/<script\b[^>]*>/gi) ?? []
  assert.ok(scripts.length >= 1)
  for (const tag of scripts) assert.match(tag, /\bsrc\s*=/i, `script inline: ${tag}`)
  assert.ok(!/<script\b[^>]*>\s*\S/i.test(indexHtml.replace(/<script\b[^>]*\bsrc\s*=[^>]*>\s*<\/script>/gi, '')), 'có nội dung script inline')
  assert.ok(!/\son[a-z]+\s*=\s*["']/i.test(indexHtml), 'có trình xử lý sự kiện inline (onclick=…)')
})
