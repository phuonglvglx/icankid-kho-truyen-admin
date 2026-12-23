import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isEditableTarget, pageTurnForKey, type KeyEventLike } from './readerKeys.ts'
import { isPinchZoomedScale, PINCH_ZOOM_THRESHOLD } from './book/usePinchZoom.ts'

const press = (over: Partial<KeyEventLike> = {}): KeyEventLike => ({
  key: 'ArrowRight',
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  repeat: false,
  defaultPrevented: false,
  isComposing: false,
  target: { tagName: 'BODY' },
  ...over,
})

describe('pageTurnForKey: phím mũi tên trần', () => {
  it('→ lật tới (+1), ← lật lùi (−1)', () => {
    assert.equal(pageTurnForKey(press({ key: 'ArrowRight' })), 1)
    assert.equal(pageTurnForKey(press({ key: 'ArrowLeft' })), -1)
  })
  it('target là nút, liên kết, vùng sách hay không có target đều vẫn lật', () => {
    for (const target of [{ tagName: 'BUTTON' }, { tagName: 'A' }, { tagName: 'DIV', isContentEditable: false }, null, undefined]) {
      assert.equal(pageTurnForKey(press({ target })), 1)
    }
  })
  it('phím khác không phải việc của trình đọc', () => {
    for (const key of ['ArrowUp', 'ArrowDown', 'Enter', ' ', 'Tab', 'PageDown', 'a', 'Home', 'End']) assert.equal(pageTurnForKey(press({ key })), 0, key)
  })
})

describe('pageTurnForKey: không giành phím tắt của trình duyệt/hệ điều hành', () => {
  for (const key of ['ArrowRight', 'ArrowLeft']) {
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey'] as const) {
      it(`${modifier} + ${key} không lật`, () => assert.equal(pageTurnForKey(press({ key, [modifier]: true })), 0))
    }
  }
  it('tổ hợp nhiều phím bổ trợ cũng không lật', () => {
    assert.equal(pageTurnForKey(press({ altKey: true, shiftKey: true })), 0)
    assert.equal(pageTurnForKey(press({ ctrlKey: true, metaKey: true })), 0)
  })
})

describe('pageTurnForKey: giữ phím, bộ gõ, sự kiện đã xử lý', () => {
  it('repeat = true không lật (giữ phím không lật hàng loạt)', () => {
    assert.equal(pageTurnForKey(press({ repeat: true })), 0)
    assert.equal(pageTurnForKey(press({ key: 'ArrowLeft', repeat: true })), 0)
  })
  it('đang gõ bằng bộ gõ (isComposing) không lật', () => assert.equal(pageTurnForKey(press({ isComposing: true })), 0))
  it('sự kiện đã bị nơi khác xử lý (defaultPrevented) không lật', () => assert.equal(pageTurnForKey(press({ defaultPrevented: true })), 0))
  it('isComposing không có (undefined) được coi là false', () => assert.equal(pageTurnForKey(press({ isComposing: undefined })), 1))
})

describe('pageTurnForKey: ô nhập liệu giữ mũi tên của mình', () => {
  it('input, textarea, select (không phân biệt hoa/thường) không bị trình đọc chiếm', () => {
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT', 'input', 'textarea', 'select']) {
      assert.equal(pageTurnForKey(press({ target: { tagName } })), 0, tagName)
      assert.equal(pageTurnForKey(press({ key: 'ArrowLeft', target: { tagName } })), 0, tagName)
    }
  })
  it('contenteditable (kể cả phần tử con DIV/SPAN) không bị chiếm', () => {
    assert.equal(pageTurnForKey(press({ target: { tagName: 'DIV', isContentEditable: true } })), 0)
    assert.equal(pageTurnForKey(press({ target: { tagName: 'SPAN', isContentEditable: true } })), 0)
  })
  it('isEditableTarget: đầu vào lạ không ném lỗi', () => {
    for (const target of [null, undefined, 0, 'input', {}, { tagName: 5 }, { isContentEditable: 'true' }]) assert.equal(isEditableTarget(target), false)
  })
})

describe('isPinchZoomedScale', () => {
  it('chỉ coi là đang phóng to khi vượt ngưỡng; nhiễu quanh 1 thì không', () => {
    assert.equal(isPinchZoomedScale(1), false)
    assert.equal(isPinchZoomedScale(1.01), false)
    assert.equal(isPinchZoomedScale(PINCH_ZOOM_THRESHOLD), false)
    assert.equal(isPinchZoomedScale(1.1), true)
    assert.equal(isPinchZoomedScale(3), true)
  })
  it('giá trị không hợp lệ không bị coi là đang phóng to', () => {
    for (const scale of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) assert.equal(isPinchZoomedScale(scale), false)
  })
})
