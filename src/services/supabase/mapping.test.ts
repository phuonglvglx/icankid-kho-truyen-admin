import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StoryPage } from '../../types/story.ts'
import {
  contentFingerprint,
  contentOf,
  imagePathToRef,
  pagesToRpcPayload,
  refToImagePath,
  rowToAdminStory,
  rowToReaderStory,
  type StoryRow,
  type VersionRow,
} from './mapping.ts'

const version = (kind: 'draft' | 'published', title: string, texts: string[][]): VersionRow => ({
  kind,
  title,
  description: 'mô tả',
  published_at: kind === 'published' ? '2026-12-01T00:00:00Z' : null,
  updated_at: '2026-12-02T00:00:00Z',
  story_pages: texts.map((blocks, pi) => ({
    page_number: pi + 1,
    story_blocks: blocks.map((content, bi) => ({
      id: `${kind}-${pi}-${bi}`, // id hàng KHÁC nhau giữa nháp và xuất bản
      sort_order: bi,
      type: 'text' as const,
      content,
      image_path: null,
      alt: '',
    })),
  })),
})

const row = (versions: VersionRow[], status: StoryRow['status'] = 'draft'): StoryRow => ({
  id: 'truyen-1',
  category: 'animals',
  cover_image: '/illustrations/s1-cover.svg',
  status,
  story_versions: versions,
})

test('đường dẫn ảnh: ảnh tĩnh giữ nguyên, ảnh Storage có tiền tố sb: và đảo ngược được', () => {
  assert.equal(imagePathToRef('/illustrations/a.svg'), '/illustrations/a.svg')
  assert.equal(imagePathToRef('uploads/x.webp'), 'sb:uploads/x.webp')
  assert.equal(refToImagePath('sb:uploads/x.webp'), 'uploads/x.webp')
  assert.equal(refToImagePath('/illustrations/a.svg'), '/illustrations/a.svg')
})

test('ảnh đang nằm trong trình duyệt (idb:) KHÔNG được lưu lên Supabase', () => {
  assert.throws(() => refToImagePath('idb:img-1'), /chưa được tải lên Supabase/)
  const pages: StoryPage[] = [{ pageNumber: 1, blocks: [{ id: 'b', type: 'image', imageUrl: 'idb:img-1', alt: '', sortOrder: 0 }] }]
  assert.throws(() => pagesToRpcPayload(pages))
})

test('sắp xếp trang và khối theo page_number / sort_order dù hàng về lộn xộn', () => {
  const v = version('draft', 'T', [['a', 'b'], ['c']])
  v.story_pages = [v.story_pages![1], v.story_pages![0]]
  v.story_pages[1].story_blocks!.reverse()
  const c = contentOf(v)
  assert.deepEqual(
    c.pages.map((p) => p.blocks.map((b) => (b.type === 'text' ? b.content : '?'))),
    [['a', 'b'], ['c']],
  )
  assert.deepEqual(c.pages.map((p) => p.pageNumber), [1, 2])
  assert.deepEqual(c.pages[0].blocks.map((b) => b.sortOrder), [0, 1])
})

test('AdminStory lấy nội dung từ BẢN NHÁP, kèm cờ so với bản xuất bản', () => {
  const admin = rowToAdminStory(row([version('draft', 'Tên nháp', [['mới']]), version('published', 'Tên cũ', [['cũ']])], 'published'))
  assert.equal(admin.title, 'Tên nháp')
  assert.equal(admin.pages[0].blocks[0].type === 'text' && admin.pages[0].blocks[0].content, 'mới')
  assert.equal(admin.hasPublished, true)
  assert.equal(admin.publishedAt, '2026-12-01T00:00:00Z')
  assert.equal(admin.hasUnpublishedChanges, true)
  assert.equal(admin.status, 'published')
})

test('hasUnpublishedChanges = false khi nội dung giống hệt dù id hàng khác nhau', () => {
  const admin = rowToAdminStory(row([version('draft', 'T', [['x', 'y']]), version('published', 'T', [['x', 'y']])], 'published'))
  assert.equal(admin.hasUnpublishedChanges, false)
})

test('truyện chưa xuất bản: không có cờ xuất bản', () => {
  const admin = rowToAdminStory(row([version('draft', 'T', [['x']])]))
  assert.deepEqual([admin.hasPublished, admin.publishedAt, admin.hasUnpublishedChanges], [false, null, false])
})

test('truyện chưa có bản nháp (hàng lỗi) vẫn dựng được, không văng lỗi', () => {
  const admin = rowToAdminStory(row([]))
  assert.equal(admin.title, 'Chưa đặt tên')
  assert.deepEqual(admin.pages, [])
})

test('bản xem của BÉ chỉ lấy từ BẢN XUẤT BẢN; chưa xuất bản thì không có gì', () => {
  const both = row([version('draft', 'Nháp', [['nháp']]), version('published', 'Xuất bản', [['xuất bản']])], 'published')
  const story = rowToReaderStory(both)
  assert.equal(story?.title, 'Xuất bản')
  assert.equal(story?.status, 'published')
  assert.ok(story && !JSON.stringify(story).includes('nháp'), 'nội dung nháp bị lẫn vào bản của bé')
  assert.equal(rowToReaderStory(row([version('draft', 'Nháp', [['nháp']])])), null)
})

test('payload RPC: giữ thứ tự khối, chỉ gửi đường dẫn (không URL), không gửi id', () => {
  const pages: StoryPage[] = [
    {
      pageNumber: 1,
      blocks: [
        { id: 'zzz', type: 'text', content: 'B', sortOrder: 1 },
        { id: 'aaa', type: 'image', imageUrl: 'sb:uploads/u.webp', alt: 'hình', sortOrder: 0 },
      ],
    },
    { pageNumber: 2, blocks: [] },
  ]
  const payload = pagesToRpcPayload(pages)
  assert.deepEqual(payload, [
    { blocks: [{ type: 'image', image_path: 'uploads/u.webp', alt: 'hình' }, { type: 'text', content: 'B' }] },
    { blocks: [] },
  ])
  assert.ok(!JSON.stringify(payload).includes('http'), 'payload chứa URL')
  assert.ok(!JSON.stringify(payload).includes('sb:'), 'payload chứa tiền tố nội bộ')
})

test('dấu vân tay nội dung phân biệt thay đổi nhỏ nhưng bỏ qua id', () => {
  const a = contentOf(version('draft', 'T', [['x']]))
  const b = contentOf(version('published', 'T', [['x']]))
  const c = contentOf(version('draft', 'T', [['x ']]))
  assert.equal(contentFingerprint(a), contentFingerprint(b))
  assert.notEqual(contentFingerprint(a), contentFingerprint(c))
})
