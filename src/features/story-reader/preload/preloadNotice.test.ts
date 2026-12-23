import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { preloadNotice } from './preloadNotice.ts'
import type { PreloadProblem } from './storyImagePreloader.ts'

const input = { remainingPages: 7, failedImages: 3 }
const PROBLEMS: PreloadProblem[] = ['offline', 'session', 'server', 'denied', 'missing']

describe('preloadNotice: các nhóm vấn đề có nội dung khác nhau, dễ hiểu', () => {
  it('mỗi nhóm có tiêu đề riêng (riêng "server" và "missing" dùng chung tiêu đề cũ của G1, khác phần mô tả)', () => {
    const notices = Object.fromEntries(PROBLEMS.map((p) => [p, preloadNotice(p, input)]))
    assert.equal(notices.offline.title, 'Chưa có mạng')
    assert.equal(notices.session.title, 'Phiên đọc đã hết hạn')
    assert.equal(notices.server.title, 'Chưa tải đủ hình cho truyện')
    assert.equal(notices.missing.title, 'Chưa tải đủ hình cho truyện')
    assert.notEqual(notices.server.body, notices.missing.body)
    assert.equal(new Set(PROBLEMS.map((p) => notices[p].body)).size, PROBLEMS.length, 'mô tả của các nhóm phải khác nhau')
  })

  it('mất mạng: hướng dẫn kiểm tra Wi-Fi/4G, có nút Thử lại, nói rõ truyện sẽ tự tải tiếp khi có mạng', () => {
    const n = preloadNotice('offline', input)
    assert.match(n.body, /Wi-Fi|4G/)
    assert.match(n.body, /Thử lại/)
    assert.match(n.body, /tự tải tiếp/)
    assert.equal(n.retryLabel, 'Thử lại')
    assert.equal(n.relogin, false)
  })

  it('phiên hết hạn: hướng dẫn nhập lại mã, KHÔNG có nút thử lại (thử lại vô ích), có nút Nhập lại mã', () => {
    const n = preloadNotice('session', input)
    assert.match(n.body, /nhập lại mã/i)
    assert.equal(n.retryLabel, null)
    assert.equal(n.relogin, true)
  })

  it('máy chủ bận: nói máy chủ bận + còn bao nhiêu trang, bảo chờ rồi thử lại; có nút thử lại', () => {
    const n = preloadNotice('server', input)
    assert.match(n.body, /Máy chủ đang bận/)
    assert.match(n.body, /còn 7 trang/)
    assert.equal(n.retryLabel, 'Thử tải lại các hình lỗi')
  })

  it('bị từ chối (URL mới vẫn bị từ chối): nhờ cô giáo/bố mẹ, có nút thử lại; không nói "máy chủ bận" (không phải tạm thời)', () => {
    const n = preloadNotice('denied', input)
    assert.equal(n.title, 'Chưa mở được một số hình')
    assert.match(n.body, /cô giáo|bố mẹ/)
    assert.doesNotMatch(n.body, /bận/)
    assert.equal(n.retryLabel, 'Thử lại')
  })

  it('hình thiếu/hỏng: giữ nguyên câu chữ G1 (số trang còn lại + số hình lỗi) và nhãn nút cũ', () => {
    const n = preloadNotice('missing', input)
    assert.equal(n.body, 'Còn 7 trang chưa tải xong (3 hình bị lỗi). Bé thử tải lại nhé!')
    assert.equal(n.retryLabel, 'Thử tải lại các hình lỗi')
  })

  it('không rõ nhóm (null) → dùng nội dung "hình thiếu/hỏng" an toàn', () => {
    assert.equal(preloadNotice(null, input).title, 'Chưa tải đủ hình cho truyện')
  })
})

describe('preloadNotice: không có thông tin kỹ thuật hay nhạy cảm', () => {
  it('không chứa mã HTTP, URL, token, blob:, sb:, tên dịch vụ hay thuật ngữ kỹ thuật', () => {
    const forbidden = /https?:|token|blob:|sb:|supabase|cors|signed|jwt|api\b|\bhttp\b|\b[45]\d\d\b|exception|error|lỗi \d|storage|bucket|edge/i
    for (const problem of [...PROBLEMS, null] as const) {
      const n = preloadNotice(problem, input)
      for (const text of [n.title, n.body, n.retryLabel ?? '']) assert.doesNotMatch(text, forbidden, `${problem}: "${text}"`)
    }
  })

  it('câu chữ ngắn gọn (tiêu đề ≤ 40 ký tự, mô tả ≤ 140 ký tự) để bé và phụ huynh đọc nhanh', () => {
    for (const problem of PROBLEMS) {
      const n = preloadNotice(problem, input)
      assert.ok(n.title.length <= 40, `${problem}: tiêu đề dài ${n.title.length}`)
      assert.ok(n.body.length <= 140, `${problem}: mô tả dài ${n.body.length}`)
    }
  })
})
