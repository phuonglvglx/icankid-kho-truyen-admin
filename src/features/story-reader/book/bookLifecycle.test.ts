import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createLifecycleGuard } from './bookLifecycle.ts'

/** Hàng đợi hoãn thủ công: chạy được từng tác vụ đúng lúc muốn (mô phỏng microtask). */
function manualDefer() {
  const queue: Array<() => void> = []
  return {
    defer: (task: () => void) => void queue.push(task),
    flush: () => {
      while (queue.length > 0) queue.shift()?.()
    },
    size: () => queue.length,
  }
}

describe('createLifecycleGuard', () => {
  test('StrictMode: cleanup rồi gắn lại trong cùng chu trình → KHÔNG hủy', () => {
    const disposed: string[] = []
    const q = manualDefer()
    const guard = createLifecycleGuard(() => disposed.push('x'), q.defer)
    guard.mount() // lần gắn đầu
    guard.unmount() // StrictMode mô phỏng gỡ
    guard.mount() // và gắn lại ngay
    q.flush()
    assert.deepEqual(disposed, [])
    assert.equal(guard.disposed, false)
  })

  test('gỡ thật → hủy đúng một lần, và chỉ sau khi tác vụ hoãn chạy (không đồng bộ trong cleanup)', () => {
    const disposed: string[] = []
    const q = manualDefer()
    const guard = createLifecycleGuard(() => disposed.push('x'), q.defer)
    guard.mount()
    guard.unmount()
    assert.deepEqual(disposed, [], 'chưa hủy ngay trong cleanup')
    q.flush()
    assert.deepEqual(disposed, ['x'])
    assert.equal(guard.disposed, true)
  })

  test('cleanup nhiều lần vẫn hủy đúng một lần', () => {
    let count = 0
    const q = manualDefer()
    const guard = createLifecycleGuard(() => count++, q.defer)
    guard.mount()
    guard.unmount()
    guard.unmount()
    guard.unmount()
    assert.equal(q.size(), 3)
    q.flush()
    assert.equal(count, 1)
    guard.unmount() // sau khi đã hủy
    q.flush()
    assert.equal(count, 1)
  })

  test('tác vụ hoãn của lần gỡ CŨ không hủy khi đã gắn lại rồi gỡ lần nữa: chỉ lần gỡ mới nhất quyết định', () => {
    let count = 0
    const q = manualDefer()
    const guard = createLifecycleGuard(() => count++, q.defer)
    guard.mount()
    guard.unmount() // tác vụ A
    guard.mount()
    guard.unmount() // tác vụ B
    q.flush() // A bỏ qua (epoch cũ), B hủy
    assert.equal(count, 1)
  })

  test('gắn lại SAU khi tác vụ hoãn đã chạy xong thì instance đã hủy không "sống lại"', () => {
    let count = 0
    const q = manualDefer()
    const guard = createLifecycleGuard(() => count++, q.defer)
    guard.mount()
    guard.unmount()
    q.flush()
    guard.mount()
    guard.unmount()
    q.flush()
    assert.equal(count, 1, 'không hủy lần hai')
  })

  test('hai instance độc lập: gỡ cái cũ không ảnh hưởng cái mới, dù tác vụ hoãn của cái cũ chạy sau khi cái mới đã gắn', () => {
    const log: string[] = []
    const q = manualDefer()
    const oldGuard = createLifecycleGuard(() => log.push('old'), q.defer)
    const newGuard = createLifecycleGuard(() => log.push('new'), q.defer)
    oldGuard.mount()
    newGuard.mount()
    oldGuard.unmount() // hoán đổi: instance cũ bị gỡ, instance mới đang sống
    q.flush()
    assert.deepEqual(log, ['old'])
    assert.equal(newGuard.disposed, false)
    newGuard.unmount()
    q.flush()
    assert.deepEqual(log, ['old', 'new'])
  })

  test('mặc định dùng microtask thật: hủy xảy ra sau khi mã đồng bộ kết thúc, và không hủy nếu gắn lại trước đó', async () => {
    let count = 0
    const guard = createLifecycleGuard(() => count++)
    guard.mount()
    guard.unmount()
    guard.mount()
    await Promise.resolve()
    assert.equal(count, 0)

    guard.unmount()
    assert.equal(count, 0)
    await Promise.resolve()
    assert.equal(count, 1)
  })

  test('dispose ném lỗi → không bị gọi lại', () => {
    let count = 0
    const q = manualDefer()
    const guard = createLifecycleGuard(() => {
      count++
      throw new Error('boom')
    }, q.defer)
    guard.mount()
    guard.unmount()
    assert.throws(() => q.flush(), /boom/)
    guard.unmount()
    assert.doesNotThrow(() => q.flush())
    assert.equal(count, 1)
  })
})
