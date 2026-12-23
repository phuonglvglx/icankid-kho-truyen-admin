import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { childImageRef, parseChildStory, parseChildStoryList } from './childMapping.ts'

const summary = { id: 's1', title: 'Thỏ', description: 'd', coverImage: '/illustrations/a.svg', category: 'animals', publishedAt: '2026-01-02T00:00:00Z' }

describe('childMapping', () => {
  it('ảnh tĩnh giữ nguyên, ảnh trong bucket thêm tiền tố sb:', () => {
    assert.equal(childImageRef('/illustrations/a.svg'), '/illustrations/a.svg')
    assert.equal(childImageRef('uploads/x.webp'), 'sb:uploads/x.webp')
  })

  it('danh sách: bỏ phần tử sai hình dạng, luôn là bản xuất bản và chưa có trang', () => {
    const list = parseChildStoryList({ stories: [summary, null, { id: 'x' }, { ...summary, id: 's2', category: 'khac' }] })
    assert.equal(list.length, 1)
    assert.equal(list[0].status, 'published')
    assert.deepEqual(list[0].pages, [])
  })

  it('danh sách: phản hồi lạ → mảng rỗng', () => {
    assert.deepEqual(parseChildStoryList(null), [])
    assert.deepEqual(parseChildStoryList({ stories: 'x' }), [])
  })

  it('truyện: sắp trang theo pageNumber, khối theo sortOrder, đánh số lại', () => {
    const story = parseChildStory({
      story: {
        ...summary,
        pages: [
          { pageNumber: 5, blocks: [{ id: 'b2', type: 'text', content: 'B', sortOrder: 2 }, { id: 'b1', type: 'image', imagePath: 'uploads/x.webp', alt: 'ảnh', sortOrder: 1 }] },
          { pageNumber: 2, blocks: [{ id: 'b0', type: 'text', content: 'A', sortOrder: 0 }] },
        ],
      },
    })
    assert.ok(story)
    assert.deepEqual(story.pages.map((p) => p.pageNumber), [1, 2])
    assert.equal(story.pages[0].blocks[0].type, 'text')
    const second = story.pages[1].blocks
    assert.equal(second[0].type, 'image')
    assert.equal(second[0].type === 'image' && second[0].imageUrl, 'sb:uploads/x.webp')
    assert.deepEqual(second.map((b) => b.sortOrder), [0, 1])
  })

  it('truyện: thiếu story hoặc sai hình dạng → null; khối ảnh không có đường dẫn bị bỏ', () => {
    assert.equal(parseChildStory({}), null)
    assert.equal(parseChildStory({ story: { id: 's' } }), null)
    const story = parseChildStory({ story: { ...summary, pages: [{ pageNumber: 1, blocks: [{ id: 'b', type: 'image', alt: 'x' }] }] } })
    assert.deepEqual(story?.pages[0].blocks, [])
  })
})
