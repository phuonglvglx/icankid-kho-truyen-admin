import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * Bảo vệ pinch-zoom trên vùng sách (G3.2). Pinch thật chỉ thử được trên thiết bị, nên giữ cấu trúc CSS mà trình duyệt dựa vào:
 *  - touch-action là GIAO của mọi phần tử tổ tiên → .book-frame, vùng cuộn VÀ `.stf__parent` (CSS do page-flip tự chèn là `pan-y`)
 *    đều phải cho phép pinch-zoom; thiếu một nơi là pinch bị chặn cả vùng sách;
 *  - khi đang phóng to, touch-action chuyển `auto` để trình duyệt kéo trang theo mọi hướng;
 *  - meta viewport không được chặn zoom (user-scalable=no / maximum-scale).
 * e2e/reader-a11y.e2e.mjs kiểm tra giá trị tính ra trong trình duyệt thật.
 */
const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
const html = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8')

/** Giá trị touch-action của quy tắc có bộ chọn đúng bằng `selector` (chuẩn hoá khoảng trắng); undefined nếu không có. */
function touchActionOf(selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^{}]*)\\}`, 'g')
  let found: string | undefined
  for (const match of css.matchAll(re)) found = /touch-action\s*:\s*([^;]+)/.exec(match[1])?.[1].trim() ?? found
  return found
}

test('.book-frame, .stf__parent và vùng cuộn đều là "pan-y pinch-zoom" (không chỉ pan-y)', () => {
  for (const selector of ['.book-frame', '.book-frame .stf__parent', '.book-page__scroll']) {
    assert.equal(touchActionOf(selector), 'pan-y pinch-zoom', `${selector} phải cho phép pinch-zoom`)
  }
})

test('không còn quy tắc `touch-action: pan-y` trần nào (sẽ chặn pinch-zoom)', () => {
  const bare = [...css.matchAll(/touch-action\s*:\s*pan-y\s*;/g)]
  assert.equal(bare.length, 0, 'mọi touch-action: pan-y phải kèm pinch-zoom')
})

test('đang phóng to: .book-frame, .stf__parent và vùng cuộn chuyển touch-action = auto theo [data-book-zoomed]', () => {
  const block = /\.book-frame\[data-book-zoomed\][^{]*\{([^{}]*)\}/.exec(css)
  assert.ok(block, 'phải có quy tắc cho .book-frame[data-book-zoomed]')
  assert.match(block[1], /touch-action\s*:\s*auto/, 'khi đang phóng to phải là auto')
  const selectors = /(\.book-frame\[data-book-zoomed\][^{]*)\{/.exec(css)?.[1] ?? ''
  for (const part of ['.book-frame[data-book-zoomed]', '.stf__parent', '.book-page__scroll']) assert.ok(selectors.includes(part), `bộ chọn phải gồm ${part}`)
})

test('index.html: meta viewport không chặn zoom của trình duyệt', () => {
  const content = /<meta\s+name="viewport"\s+content="([^"]*)"/.exec(html)?.[1]
  assert.ok(content, 'không tìm thấy meta viewport')
  assert.doesNotMatch(content, /user-scalable\s*=\s*(no|0)/i, 'user-scalable=no chặn người cận thị phóng to')
  assert.doesNotMatch(content, /maximum-scale/i, 'maximum-scale giới hạn zoom')
})
