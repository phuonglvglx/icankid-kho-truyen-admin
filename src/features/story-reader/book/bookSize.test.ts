import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { fitBook, flippingTimeFor, isLivePage, isSameSize, minStageHeight } from './bookSize.ts'

describe('fitBook', () => {
  it('vùng rộng, thấp → bị giới hạn bởi chiều cao', () => {
    assert.deepEqual(fitBook(1000, 400), { width: 300, height: 400 })
  })
  it('vùng hẹp, cao → bị giới hạn bởi chiều rộng', () => {
    assert.deepEqual(fitBook(300, 1000), { width: 300, height: 400 })
  })
  it('luôn tỉ lệ 3:4 và nằm gọn trong vùng', () => {
    for (const [w, h] of [[375, 600], [672, 520], [333, 777], [1280, 700]]) {
      const s = fitBook(w, h)
      assert.ok(s)
      assert.ok(s.width <= w && s.height <= h)
      assert.ok(Math.abs(s.height / s.width - 4 / 3) < 0.02)
    }
  })
  it('chưa đo được hoặc quá nhỏ → null', () => {
    assert.equal(fitBook(0, 500), null)
    assert.equal(fitBook(500, 0), null)
    assert.equal(fitBook(Number.NaN, 500), null)
    assert.equal(fitBook(50, 50), null)
  })
})

describe('isSameSize', () => {
  it('bỏ qua chênh lệch nhỏ', () => {
    assert.equal(isSameSize({ width: 300, height: 400 }, { width: 301, height: 400 }), true)
    assert.equal(isSameSize({ width: 300, height: 400 }, { width: 302, height: 400 }), false)
    assert.equal(isSameSize(null, null), true)
    assert.equal(isSameSize(null, { width: 300, height: 400 }), false)
  })
})

describe('isLivePage', () => {
  it('trang hiện tại ± 2 có nội dung thật', () => {
    const live = Array.from({ length: 10 }, (_, i) => isLivePage(i, 4)).map((v, i) => (v ? i : -1)).filter((i) => i >= 0)
    assert.deepEqual(live, [2, 3, 4, 5, 6])
  })
  it('sát đầu/cuối', () => {
    assert.equal(isLivePage(0, 0), true)
    assert.equal(isLivePage(2, 0), true)
    assert.equal(isLivePage(3, 0), false)
  })
})

describe('flippingTimeFor', () => {
  it('sách lớn (≥ 500 px) dùng đúng thời gian mục tiêu', () => {
    assert.equal(flippingTimeFor(500), 600)
    assert.equal(flippingTimeFor(800), 600)
  })
  it('sách nhỏ được bù để thời gian thực ≈ 600 ms', () => {
    for (const w of [240, 300, 360, 450]) {
      const real = (flippingTimeFor(w) * Math.min(1000, 2 * w)) / 1000
      assert.ok(Math.abs(real - 600) <= 1, `w=${w} thời gian thực ${real}`)
    }
  })
  it('đầu vào xấu không sinh số vô hạn', () => {
    assert.ok(Number.isFinite(flippingTimeFor(0)))
  })
})

describe('fitBook với tỷ lệ tuỳ ý', () => {
  it('ảnh ngang 16:9: giới hạn bởi chiều rộng hoặc chiều cao, đúng tỷ lệ', () => {
    const wide = fitBook(600, 600, 16 / 9)
    assert.deepEqual(wide, { width: 600, height: 337 })
    const short = fitBook(1000, 300, 16 / 9)
    assert.deepEqual(short, { width: 533, height: 299 })
  })
  it('1:1 và 9:16', () => {
    assert.deepEqual(fitBook(500, 400, 1), { width: 400, height: 400 })
    assert.deepEqual(fitBook(500, 800, 9 / 16), { width: 450, height: 800 })
  })
  it('nằm gọn trong vùng và giữ tỷ lệ trong 1 px', () => {
    for (const ratio of [0.5, 9 / 16, 0.75, 1, 4 / 3, 16 / 9, 2]) {
      for (const [w, h] of [[672, 520], [358, 480], [800, 300], [1100, 700]]) {
        const s = fitBook(w, h, ratio)
        if (!s) continue
        assert.ok(s.width <= w && s.height <= h, `${ratio} ${w}x${h}`)
        assert.ok(Math.abs(s.width / ratio - s.height) <= 1 + 1e-9, `${ratio} ${w}x${h} → ${s.width}x${s.height}`)
      }
    }
  })
  it('tỷ lệ không hợp lệ → null', () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(fitBook(500, 500, bad), null)
  })
})

describe('minStageHeight', () => {
  it('3:4 và ngang dùng sàn 176 px; dọc dài cần cao hơn để khung rộng ≥ 120 px', () => {
    assert.equal(minStageHeight(0.75), 176)
    assert.equal(minStageHeight(16 / 9), 176)
    assert.equal(minStageHeight(0.5), 240)
    assert.ok(fitBook(600, minStageHeight(0.5), 0.5) !== null, 'ở sàn vẫn dựng được sách')
    assert.ok(fitBook(600, minStageHeight(9 / 16), 9 / 16) !== null)
  })
  it('đầu vào xấu → sàn mặc định', () => {
    assert.equal(minStageHeight(0), 176)
    assert.equal(minStageHeight(Number.NaN), 176)
  })
})
