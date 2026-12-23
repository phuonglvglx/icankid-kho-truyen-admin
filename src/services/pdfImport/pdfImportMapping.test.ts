import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ExtractedPage, ExtractionReport } from '../../features/pdf/types.ts'
import {
  buildExtractionRecord,
  chooseCover,
  DEFAULT_COVER_IMAGE,
  describeUploadFailure,
  imageFileName,
  isValidStoryId,
  parseExtractionRecord,
  pagesFromExtraction,
  pdfObjectPath,
  sanitizeOriginalName,
  slugify,
  storyIdCandidates,
} from './pdfImportMapping.ts'

const report = (over: Partial<ExtractionReport> = {}): ExtractionReport => ({
  pageCount: 2, textPages: 1, scanPages: 1, emptyPages: 0, textBlocks: 1, imageCount: 1, skippedImages: 0,
  repeatedImagesRemoved: 0, droppedPageNumbers: 0, isScanned: false, warnings: ['cảnh báo'], durationMs: 12.6, ...over,
})

describe('slugify / storyIdCandidates', () => {
  it('bỏ dấu tiếng Việt, đ→d, ký tự lạ thành gạch nối', () => {
    assert.equal(slugify('Thỏ con & củ cà rốt vàng!'), 'tho-con-cu-ca-rot-vang')
    assert.equal(slugify('  Đêm Trung Thu  '), 'dem-trung-thu')
    assert.equal(slugify('!!!'), 'truyen')
    assert.equal(slugify(''), 'truyen')
  })
  it('cắt tối đa 60 ký tự và không để gạch nối ở cuối', () => {
    const slug = slugify('a '.repeat(80))
    assert.ok(slug.length <= 60)
    assert.ok(!slug.endsWith('-'))
  })
  it('mọi id đề xuất hợp lệ với CHECK của bảng stories; id đầu là slug sạch; không trùng nhau', () => {
    let n = 0
    const ids = storyIdCandidates('Thỏ con', () => `x${++n}ab9`, 5)
    assert.equal(ids[0], 'tho-con')
    assert.equal(new Set(ids).size, ids.length)
    assert.ok(ids.length >= 4)
    for (const id of ids) assert.ok(isValidStoryId(id), id)
    assert.ok(ids.every((id) => id.length <= 80))
  })
  it('random trả chuỗi rỗng/ký tự lạ không làm hỏng id', () => {
    const ids = storyIdCandidates('Truyện', () => '!!!', 3)
    assert.deepEqual(ids, ['truyen'])
  })
  it('isValidStoryId từ chối id sai khuôn', () => {
    for (const bad of ['', '-a', 'A', 'a b', 'a/b', 'a'.repeat(81)]) assert.equal(isValidStoryId(bad), false, bad)
  })
})

describe('pagesFromExtraction', () => {
  const pages: ExtractedPage[] = [
    { pageNumber: 1, kind: 'text', textChars: 10, warnings: [], blocks: [{ type: 'text', content: 'Xin chào' }, { type: 'image', imageId: 'p1-i1', alt: 'hình một' }] },
    { pageNumber: 2, kind: 'empty', textChars: 0, warnings: [], blocks: [] },
    { pageNumber: 3, kind: 'scan', textChars: 0, warnings: [], blocks: [{ type: 'image', imageId: 'p3-snapshot', alt: 'Ảnh chụp trang 3' }] },
  ]
  const refs = new Map([['p1-i1', 'sb:uploads/a.webp'], ['p3-snapshot', 'sb:uploads/b.webp']])
  let counter = 0
  const makeId = (prefix: string) => `${prefix}-${++counter}`

  it('giữ nguyên số trang và thứ tự; trang trống vẫn là trang trống; sortOrder liên tục', () => {
    const { pages: out, droppedImages } = pagesFromExtraction(pages, refs, makeId)
    assert.equal(droppedImages, 0)
    assert.deepEqual(out.map((p) => p.pageNumber), [1, 2, 3])
    assert.deepEqual(out[0].blocks.map((b) => [b.type, b.sortOrder]), [['text', 0], ['image', 1]])
    assert.equal(out[1].blocks.length, 0)
    const image = out[2].blocks[0]
    assert.equal(image.type === 'image' && image.imageUrl, 'sb:uploads/b.webp')
    assert.equal(new Set(out.flatMap((p) => p.blocks.map((b) => b.id))).size, 3, 'id khối không trùng')
  })
  it('ảnh chưa có tham chiếu bị bỏ và được đếm', () => {
    const { pages: out, droppedImages } = pagesFromExtraction(pages, new Map(), makeId)
    assert.equal(droppedImages, 2)
    assert.deepEqual(out[0].blocks.map((b) => b.type), ['text'])
  })
  it('không có trang nào → một trang trống (editor luôn có trang 1)', () => {
    assert.deepEqual(pagesFromExtraction([], refs, makeId).pages, [{ pageNumber: 1, blocks: [] }])
  })
})

describe('chooseCover', () => {
  const refs = new Map([['p1-i1', 'sb:uploads/a.webp']])
  it('ảnh nhúng đầu tiên nếu có; ngược lại ảnh mặc định', () => {
    assert.equal(chooseCover('p1-i1', refs), 'sb:uploads/a.webp')
    assert.equal(chooseCover(null, refs), DEFAULT_COVER_IMAGE)
    assert.equal(chooseCover('khong-co', refs), DEFAULT_COVER_IMAGE)
  })
})

describe('buildExtractionRecord', () => {
  const pages: ExtractedPage[] = [{ pageNumber: 1, kind: 'text', textChars: 5, warnings: [], blocks: [{ type: 'text', content: 'NỘI DUNG BÍ MẬT' }] }]
  it('chỉ có số liệu và cảnh báo, KHÔNG chứa nội dung truyện', () => {
    const record = buildExtractionRecord(report(), pages)
    assert.doesNotMatch(JSON.stringify(record), /NỘI DUNG BÍ MẬT/)
    assert.equal((record.report as { pageCount: number }).pageCount, 2)
    assert.deepEqual(record.pages, [{ n: 1, kind: 'text', chars: 5, blocks: 1 }])
  })
  it('luôn nằm trong giới hạn của CHECK (≤ 100000 ký tự) kể cả khi quá nhiều cảnh báo/trang', () => {
    const many = Array.from({ length: 500 }, (_, i) => `cảnh báo số ${i} ${'x'.repeat(1000)}`)
    const bigPages: ExtractedPage[] = Array.from({ length: 60 }, (_, i) => ({ pageNumber: i + 1, kind: 'text', textChars: 1, warnings: [], blocks: [] }))
    const record = buildExtractionRecord(report({ warnings: many }), bigPages)
    assert.ok(JSON.stringify(record).length <= 100_000, String(JSON.stringify(record).length))
    assert.ok((record.report as { warnings: string[] }).warnings.every((w) => w.length <= 300))
  })
  it('là object (đúng CHECK jsonb_typeof = object)', () => {
    assert.equal(Array.isArray(buildExtractionRecord(report(), pages)), false)
  })
})

describe('sanitizeOriginalName / imageFileName / pdfObjectPath', () => {
  it('làm sạch tên tệp gốc', () => {
    assert.equal(sanitizeOriginalName('  a\u0000b/c\\d  e.pdf '), 'ab_c_d e.pdf')
    assert.equal(sanitizeOriginalName(''), 'truyen.pdf')
    assert.equal(sanitizeOriginalName('x'.repeat(400)).length, 255)
  })
  it('tên ảnh theo loại', () => {
    assert.equal(imageFileName({ id: 'p2-i1', mimeType: 'image/webp' }), 'pdf-p2-i1.webp')
    assert.equal(imageFileName({ id: 'p2-snapshot', mimeType: 'image/jpeg' }), 'pdf-p2-snapshot.jpg')
  })
  it('đường dẫn PDF khớp khuôn của migration 07', () => {
    assert.equal(pdfObjectPath('0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b'), 'sources/0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf')
    for (const bad of ['', '../x', 'a.b', 'a b', '-a', 'a/b']) assert.throws(() => pdfObjectPath(bad), Error, bad)
  })
})

describe('describeUploadFailure', () => {
  const kind = (e: Parameters<typeof describeUploadFailure>[0]) => describeUploadFailure(e, 'PDF gốc').kind
  it('phân loại theo mã trạng thái và nội dung lỗi', () => {
    assert.equal(kind({ message: 'Failed to fetch' }), 'network')
    assert.equal(kind({ message: 'x', statusCode: '403' }), 'auth')
    assert.equal(kind({ message: 'new row violates row-level security policy' }), 'auth')
    assert.equal(kind({ message: 'The object exceeded the maximum allowed size', statusCode: 413 }), 'too-large')
    assert.equal(kind({ message: 'mime type application/zip is not supported' }), 'type')
    assert.equal(kind({ message: 'The resource already exists', statusCode: '409' }), 'conflict')
    assert.equal(kind({ status: 429 }), 'rate-limit')
    assert.equal(kind({ message: 'boom' }), 'other')
  })
  it('thông báo là tiếng Việt, nêu đối tượng, và không lộ chi tiết kỹ thuật thô', () => {
    const { message } = describeUploadFailure({ message: 'jwt expired: eyJhbGciOi.secret.sig' }, 'PDF gốc')
    assert.match(message, /PDF gốc/)
    assert.doesNotMatch(message, /eyJ|secret/)
  })
})

describe('parseExtractionRecord', () => {
  it('đọc lại đúng bản ghi do buildExtractionRecord tạo', () => {
    const rec = buildExtractionRecord(report({ isScanned: true, scanPages: 2 }), [])
    const parsed = parseExtractionRecord(rec)
    assert.equal(parsed?.scanPages, 2)
    assert.equal(parsed?.isScanned, true)
    assert.deepEqual(parsed?.warnings, ['cảnh báo'])
  })
  it('dữ liệu thiếu/lạ → null hoặc giá trị mặc định, không ném lỗi', () => {
    assert.equal(parseExtractionRecord(null), null)
    assert.equal(parseExtractionRecord([]), null)
    assert.equal(parseExtractionRecord({}), null)
    assert.equal(parseExtractionRecord({ report: 'x' }), null)
    const odd = parseExtractionRecord({ report: { pageCount: 'a', warnings: [1, 'ok'] } })
    assert.equal(odd?.pageCount, 0)
    assert.deepEqual(odd?.warnings, ['ok'])
  })
})
