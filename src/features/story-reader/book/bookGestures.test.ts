import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createSwipeTracker, decideSwipe, resolveAxis } from './bookGestures.ts'

describe('resolveAxis', () => {
  it('chưa quyết định khi di chuyển ≤ 8 px', () => {
    assert.equal(resolveAxis(0, 0), null)
    assert.equal(resolveAxis(8, 0), null)
    assert.equal(resolveAxis(5, 6), null)
  })
  it('trục ngang khi |dx| > 1.2·|dy|', () => {
    assert.equal(resolveAxis(20, 5), 'x')
    assert.equal(resolveAxis(-30, 10), 'x')
  })
  it('trục dọc khi gần dọc hoặc chéo', () => {
    assert.equal(resolveAxis(3, 20), 'y')
    assert.equal(resolveAxis(20, 20), 'y')
    assert.equal(resolveAxis(24, 20), 'y') // 24 <= 1.2*20
  })
})

describe('decideSwipe', () => {
  it('lật khi vuốt ≥ 48 px dù chậm', () => {
    assert.equal(decideSwipe(-48, 2000), 'next')
    assert.equal(decideSwipe(60, 3000), 'prev')
  })
  it('không lật khi < 48 px và chậm', () => {
    assert.equal(decideSwipe(-47, 2000), null)
    assert.equal(decideSwipe(30, 1000), null)
  })
  it('vuốt nhanh chỉ cần 24 px', () => {
    assert.equal(decideSwipe(-30, 50), 'next') // 0.6 px/ms
    assert.equal(decideSwipe(25, 60), 'prev')
  })
  it('dưới 24 px không bao giờ lật', () => {
    assert.equal(decideSwipe(-23, 1), null)
  })
  it('nhanh nhưng chưa đủ tốc độ thì không lật', () => {
    assert.equal(decideSwipe(-30, 200), null) // 0.15 px/ms
  })
})

describe('createSwipeTracker', () => {
  it('chạm/click không di chuyển → không lật', () => {
    const t = createSwipeTracker()
    assert.equal(t.start(1, 'touch', 0, 100, 100, 0), true)
    assert.equal(t.end(1, 100, 100, 80), null)
  })
  it('vuốt ngang trái → next, phải → prev', () => {
    const t = createSwipeTracker()
    t.start(1, 'touch', 0, 200, 100, 0)
    const m = t.move(1, 150, 102)
    assert.equal(m?.axis, 'x')
    assert.equal(m?.lockedHorizontal, true)
    assert.equal(t.move(1, 120, 103)?.lockedHorizontal, false)
    assert.equal(t.end(1, 120, 103, 400), 'next')
    t.start(2, 'touch', 0, 100, 100, 0)
    t.move(2, 160, 101)
    assert.equal(t.end(2, 160, 101, 300), 'prev')
  })
  it('vuốt dọc → không lật dù đi xa', () => {
    const t = createSwipeTracker()
    t.start(1, 'touch', 0, 100, 100, 0)
    assert.equal(t.move(1, 105, 150)?.axis, 'y')
    assert.equal(t.end(1, 160, 300, 200), null) // trục đã khóa dọc
  })
  it('bỏ qua nút chuột phải; con trỏ thứ hai hủy cử chỉ', () => {
    const t = createSwipeTracker()
    assert.equal(t.start(1, 'mouse', 2, 0, 0, 0), false)
    assert.equal(t.isTracking(), false)
    assert.equal(t.start(2, 'touch', 0, 0, 0, 0), true)
    assert.equal(t.start(3, 'touch', 0, 50, 0, 0), false)
    assert.equal(t.isTracking(), false)
  })
  it('pointercancel đặt lại, không lật', () => {
    const t = createSwipeTracker()
    t.start(1, 'touch', 0, 200, 100, 0)
    t.move(1, 100, 100)
    t.cancel(1)
    assert.equal(t.end(1, 100, 100, 100), null)
  })
  it('chỉ theo dõi đúng pointerId', () => {
    const t = createSwipeTracker()
    t.start(1, 'touch', 0, 200, 100, 0)
    assert.equal(t.move(9, 0, 100), null)
    assert.equal(t.end(9, 0, 100, 100), null)
    assert.equal(t.isTracking(), true)
  })
})
