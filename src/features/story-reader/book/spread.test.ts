import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { clampStart, isLiveInSpread, lastStart, spreadStart, stepFor, visiblePages, wantsSpread } from './spread.ts'

describe('wantsSpread (theo kích thước khung nhìn thật)', () => {
  it('bảng thiết bị bắt buộc', () => {
    assert.equal(wantsSpread(390, 844), false) // điện thoại dọc
    assert.equal(wantsSpread(667, 375), false) // điện thoại ngang
    assert.equal(wantsSpread(768, 1024), true) // tablet dọc
    assert.equal(wantsSpread(1024, 768), true) // tablet ngang
    assert.equal(wantsSpread(1440, 900), true) // desktop
  })
  it('các ca biên', () => {
    assert.equal(wantsSpread(699, 900), false)
    assert.equal(wantsSpread(700, 480), true)
    assert.equal(wantsSpread(700, 479), false)
    assert.equal(wantsSpread(932, 430), false) // iPhone Pro Max ngang
    assert.equal(wantsSpread(1440, 450), false) // cửa sổ desktop rất thấp
  })
})

describe('stepFor / spreadStart / lastStart / clampStart', () => {
  it('một trang: không đổi gì', () => {
    assert.equal(stepFor(false), 1)
    assert.equal(spreadStart(5, false), 5)
    assert.equal(lastStart(7, false), 6)
    assert.equal(clampStart(99, 7, false), 6)
    assert.equal(clampStart(-3, 7, false), 0)
  })
  it('hai trang: luôn là chỉ số chẵn của trang trái', () => {
    assert.equal(stepFor(true), 2)
    assert.equal(spreadStart(0, true), 0)
    assert.equal(spreadStart(1, true), 0)
    assert.equal(spreadStart(5, true), 4)
    assert.equal(clampStart(5, 8, true), 4)
  })
  it('trang chẵn: spread cuối là [n-2, n-1]; trang lẻ: trang cuối đứng một mình', () => {
    assert.equal(lastStart(8, true), 6)
    assert.equal(lastStart(7, true), 6)
    assert.equal(lastStart(1, true), 0)
    assert.equal(lastStart(2, true), 0)
    assert.equal(clampStart(99, 7, true), 6)
    assert.equal(clampStart(99, 8, true), 6)
  })
  it('chưa có trang: về 0', () => {
    assert.equal(lastStart(0, true), 0)
    assert.equal(lastStart(0, false), 0)
  })
})

describe('visiblePages', () => {
  it('một trang', () => assert.deepEqual(visiblePages(3, 8, false), [3]))
  it('hai trang', () => assert.deepEqual(visiblePages(2, 8, true), [2, 3]))
  it('trang lẻ cuối không có trang đôi (không trang giả)', () => assert.deepEqual(visiblePages(6, 7, true), [6]))
  it('ngoài phạm vi', () => {
    assert.deepEqual(visiblePages(7, 7, true), [])
    assert.deepEqual(visiblePages(0, 0, false), [])
  })
})

describe('isLiveInSpread', () => {
  const live = (start: number, spread: boolean) => Array.from({ length: 14 }, (_, i) => i).filter((i) => isLiveInSpread(i, start, spread, 2))
  it('một trang: trang hiện tại ± 2', () => assert.deepEqual(live(6, false), [4, 5, 6, 7, 8]))
  it('hai trang: từ start-2 tới start+3 (đủ trang cho cả hai chiều lật)', () => assert.deepEqual(live(6, true), [4, 5, 6, 7, 8, 9]))
})
