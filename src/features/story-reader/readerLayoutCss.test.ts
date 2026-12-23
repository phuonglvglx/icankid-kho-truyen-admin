import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * Bảo vệ cấu trúc CSS của khung trình đọc (G3.1) mà trình duyệt thật mới lộ lỗi:
 *  - quy tắc gốc của .reader-fit dùng `vh` (trình duyệt chưa hiểu `svh` vẫn có chiều cao);
 *  - `svh` CHỈ nằm trong @supports (height: 100svh). Không được viết hai dòng min-height liên tiếp (vh rồi svh): giá trị có var()
 *    luôn "hợp lệ lúc phân tích", nên `svh` lạ thành "invalid at computed-value time" (unset, chiều cao 0) chứ không rơi về dòng vh;
 *  - không còn hằng số 23rem trừ chiều cao cố định cho vùng sách (nguyên nhân sách bị đẩy khỏi màn hình ngang).
 * e2e/reader-layout.e2e.mjs kiểm hành vi thật trong trình duyệt; test này chạy nhanh trong `npm run test:unit`.
 */
const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Nội dung các khối `.reader-fit { … }` (không lồng nhau trong tệp này) kèm cờ có nằm trong @supports hay không. */
function readerFitRules(source: string): Array<{ body: string; inSupports: boolean }> {
  const out: Array<{ body: string; inSupports: boolean }> = []
  const re = /\.reader-fit\s*\{([^{}]*)\}/g
  for (const match of source.matchAll(re)) {
    const before = source.slice(0, match.index)
    const lastSupports = before.lastIndexOf('@supports')
    const lastMedia = before.lastIndexOf('@media')
    const lastOpen = Math.max(lastSupports, lastMedia)
    // Khối at-rule gần nhất còn mở khi gặp quy tắc này?
    let depth = 0
    if (lastOpen >= 0) for (const ch of before.slice(lastOpen)) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0
    out.push({ body: match[1], inSupports: lastSupports > lastMedia && depth > 0 })
  }
  return out
}

test('.reader-fit: quy tắc gốc dùng vh, svh chỉ nằm trong @supports (height: 100svh)', () => {
  const rules = readerFitRules(css)
  const base = rules.filter((r) => /min-height\s*:/.test(r.body) && !r.inSupports && /100vh/.test(r.body))
  const modern = rules.filter((r) => r.inSupports && /min-height\s*:[^;]*100svh/.test(r.body))
  assert.equal(base.length, 1, 'phải có đúng một quy tắc gốc min-height dùng 100vh')
  assert.equal(modern.length, 1, 'phải có đúng một quy tắc min-height dùng 100svh bên trong @supports')
  assert.match(css, /@supports\s*\(\s*height\s*:\s*100svh\s*\)/, 'điều kiện @supports phải kiểm tra 100svh')
  for (const rule of rules.filter((r) => !r.inSupports)) {
    assert.doesNotMatch(rule.body, /svh/, 'svh nằm ngoài @supports sẽ không có dự phòng thật (var() làm dòng vh bị bỏ qua)')
  }
})

test('.reader-fit: chiều cao dựa trên phần còn lại của khung nhìn (--reader-top), không có hằng số 23rem', () => {
  const rules = readerFitRules(css).filter((r) => /min-height\s*:/.test(r.body))
  assert.ok(rules.length >= 2)
  for (const rule of rules) assert.match(rule.body, /var\(\s*--reader-top/, 'phải trừ khoảng cách đỉnh trang đo thực tế (--reader-top)')
  assert.doesNotMatch(css, /23rem/, 'hằng số 23rem (chrome cố định) không được quay lại')
})

test('.book-stage: chiếm phần dư của khung (flex), có sàn để không mất sách, và không còn chiều cao cố định theo svh', () => {
  const stage = /\.book-stage\s*\{([^{}]*)\}/.exec(css)?.[1] ?? ''
  assert.match(stage, /flex\s*:\s*1\s+1\s+0/, 'phải là flex: 1 1 0 để nhận phần dư và co lại được khi khung nhìn nhỏ đi')
  assert.match(stage, /min-height\s*:\s*11rem/, 'phải có sàn chiều cao để fitBook luôn dựng được sách (≥ 120 px rộng)')
  assert.doesNotMatch(stage, /(^|[;\s])height\s*:/, 'không được đặt lại height cố định')
  assert.doesNotMatch(stage, /svh|vh/, 'chiều cao vùng sách không được phụ thuộc đơn vị khung nhìn trực tiếp')
})
