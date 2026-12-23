import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { StoryPage } from '../../types/story.ts'
import { coverProblem, pageImageRefs } from './coverRules.ts'

const pages: StoryPage[] = [
  { pageNumber: 1, blocks: [{ id: 'a', type: 'text', content: 'x', sortOrder: 0 }, { id: 'b', type: 'image', imageUrl: 'sb:uploads/in.webp', alt: '', sortOrder: 1 }] },
  { pageNumber: 2, blocks: [{ id: 'c', type: 'image', imageUrl: '/illustrations/s1-1.svg', alt: '', sortOrder: 0 }, { id: 'd', type: 'image', imageUrl: 'idb:abc', alt: '', sortOrder: 1 }] },
]

describe('coverRules', () => {
  it('pageImageRefs: chỉ ảnh tải lên (sb:/idb:), bỏ ảnh tĩnh và khối chữ', () => {
    assert.deepEqual([...pageImageRefs(pages)].sort(), ['idb:abc', 'sb:uploads/in.webp'])
  })
  it('bìa là ảnh có trong truyện → ổn', () => {
    assert.equal(coverProblem('sb:uploads/in.webp', pages), null)
    assert.equal(coverProblem('idb:abc', pages), null)
  })
  it('bìa là ảnh tĩnh của ứng dụng → luôn ổn (bé xem được)', () => {
    assert.equal(coverProblem('/illustrations/s1-cover.svg', pages), null)
    assert.equal(coverProblem('/illustrations/s1-cover.svg', []), null)
  })
  it('bìa là ảnh tải lên nhưng KHÔNG có trong truyện → báo vấn đề (bé sẽ không xem được)', () => {
    assert.match(coverProblem('sb:uploads/khac.webp', pages) ?? '', /không nằm trong truyện/)
    assert.match(coverProblem('sb:uploads/in.webp', []) ?? '', /không nằm trong truyện/)
  })
})
