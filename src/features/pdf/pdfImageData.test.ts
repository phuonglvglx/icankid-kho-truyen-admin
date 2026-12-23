import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { toRgba } from './pdfImageData.ts'

describe('toRgba', () => {
  it('RGB 24 bit → RGBA có alpha 255', () => {
    const out = toRgba({ width: 2, height: 1, kind: 2, data: [1, 2, 3, 4, 5, 6] })
    assert.deepEqual([...(out ?? [])], [1, 2, 3, 255, 4, 5, 6, 255])
  })
  it('RGBA 32 bit giữ nguyên', () => {
    assert.deepEqual([...(toRgba({ width: 1, height: 1, kind: 3, data: [9, 8, 7, 6] }) ?? [])], [9, 8, 7, 6])
  })
  it('xám 1 bit: bit 1 = trắng, mỗi hàng đệm tới byte, bỏ bit thừa', () => {
    // 3 điểm/hàng, 2 hàng: hàng 0 = 101 (+đệm), hàng 1 = 010
    const out = toRgba({ width: 3, height: 2, kind: 1, data: [0b10100000, 0b01000000] })
    const r = [...(out ?? [])].filter((_, i) => i % 4 === 0)
    assert.deepEqual(r, [255, 0, 255, 0, 255, 0])
  })
  it('dữ liệu thiếu / kích thước hỏng / kind lạ → null (không ném lỗi, không đọc ngoài biên)', () => {
    assert.equal(toRgba({ width: 2, height: 2, kind: 2, data: [1, 2, 3] }), null)
    assert.equal(toRgba({ width: 0, height: 2, kind: 2, data: [] }), null)
    assert.equal(toRgba({ width: 1, height: 1, kind: 9, data: [1, 2, 3, 4] }), null)
    assert.equal(toRgba({ width: 1, height: 1 }), null)
  })
})
