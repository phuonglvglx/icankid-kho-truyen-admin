import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { StoryBlock } from '../../../types/story.ts'
import { buildPreloadPlan, computeProgress, type RefStatus } from './preloadPlan.ts'

const text = (id: string, sortOrder = 0): StoryBlock => ({ id, type: 'text', content: 'chữ', sortOrder })
const image = (id: string, imageUrl: string, sortOrder = 0): StoryBlock => ({ id, type: 'image', imageUrl, alt: '', sortOrder })
const pageOf = (...blocks: StoryBlock[]) => ({ blocks })

describe('buildPreloadPlan', () => {
  it('trang không có ảnh → mảng rỗng; truyện chỉ có chữ → không có ảnh nào', () => {
    const plan = buildPreloadPlan([pageOf(text('t1')), pageOf(), pageOf(text('t2'))])
    assert.deepEqual(plan.refs, [])
    assert.deepEqual(plan.pageRefs, [[], [], []])
  })

  it('bỏ ảnh trùng giữa các trang và trong một trang, giữ thứ tự xuất hiện đầu tiên', () => {
    const plan = buildPreloadPlan([
      pageOf(image('a', 'sb:uploads/1.webp'), image('b', 'sb:uploads/2.webp', 1), image('c', 'sb:uploads/1.webp', 2)),
      pageOf(text('t')),
      pageOf(image('d', 'sb:uploads/2.webp'), image('e', '/illustrations/x.svg', 1)),
    ])
    assert.deepEqual(plan.refs, ['sb:uploads/1.webp', 'sb:uploads/2.webp', '/illustrations/x.svg'])
    assert.deepEqual(plan.pageRefs, [['sb:uploads/1.webp', 'sb:uploads/2.webp'], [], ['sb:uploads/2.webp', '/illustrations/x.svg']])
  })

  it('đọc khối theo sortOrder (giống StoryPage), không theo thứ tự mảng', () => {
    const plan = buildPreloadPlan([pageOf(image('b', 'sb:uploads/b.webp', 2), image('a', 'sb:uploads/a.webp', 1))])
    assert.deepEqual(plan.refs, ['sb:uploads/a.webp', 'sb:uploads/b.webp'])
  })

  it('bỏ qua khối ảnh có tham chiếu rỗng', () => {
    const plan = buildPreloadPlan([pageOf(image('a', ''), image('b', '   ', 1), image('c', 'sb:uploads/c.webp', 2))])
    assert.deepEqual(plan.refs, ['sb:uploads/c.webp'])
  })
})

describe('computeProgress (theo trang)', () => {
  const plan = buildPreloadPlan([
    pageOf(image('a', 'sb:a')), // trang 1: một ảnh
    pageOf(text('t')), // trang 2: không ảnh
    pageOf(image('b', 'sb:a'), image('c', 'sb:b', 1), image('d', 'sb:c', 2)), // trang 3: ba ảnh, dùng chung sb:a
  ])
  const st = (a: RefStatus, b: RefStatus, c: RefStatus) => new Map<string, RefStatus>([['sb:a', a], ['sb:b', b], ['sb:c', c]])

  it('trang không có ảnh được tính hoàn tất ngay từ đầu', () => {
    const p = computeProgress(plan, new Map())
    assert.equal(p.pagesTotal, 3)
    assert.equal(p.pagesDone, 1)
    assert.equal(p.imagesTotal, 3)
    assert.equal(p.imagesDone, 0)
  })

  it('trang nhiều ảnh chỉ hoàn tất khi TẤT CẢ ảnh của trang đã xong', () => {
    assert.equal(computeProgress(plan, st('done', 'done', 'loading')).pagesDone, 2) // trang 3 chưa xong vì sb:c
    assert.equal(computeProgress(plan, st('done', 'done', 'done')).pagesDone, 3)
  })

  it('ảnh dùng chung: một lần tải xong hoàn tất mọi trang chỉ phụ thuộc vào nó', () => {
    const p = computeProgress(plan, st('done', 'pending', 'pending'))
    assert.equal(p.pagesDone, 2) // trang 1 + trang 2; trang 3 còn chờ sb:b, sb:c
    assert.equal(p.imagesDone, 1)
  })

  it('đếm trang và ảnh bị lỗi', () => {
    const p = computeProgress(plan, st('done', 'failed', 'done'))
    assert.equal(p.pagesDone, 2)
    assert.equal(p.pagesFailed, 1)
    assert.equal(p.imagesFailed, 1)
    assert.equal(p.pagesTotal - p.pagesDone, 1) // "còn 1 trang chưa tải xong"
  })
})
