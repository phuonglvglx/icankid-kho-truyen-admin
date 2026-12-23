import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { pagesFromExtraction } from '../../services/pdfImport/pdfImportMapping.ts'
import { buildReaderPages, readerPageAccessibleText } from '../story-reader/readerPages.ts'
import { extractPdf } from './extractPdf.ts'
import { openPdfjsDocument, type PdfjsModule } from './pdfjsSource.ts'
import { overprintedTextPdf, repeatedLinesPdf } from './testing/pdfRawFixtures.ts'
import type { EncodedImage, ImageCandidate, PageContent, PdfDocumentSource, PdfPageSource, RawTextItem } from './types.ts'

/**
 * Hợp đồng của bộ nhập PDF theo thiết kế "ảnh toàn trang + chữ riêng cho giọng đọc":
 *  - MỌI trang có nội dung đều được render thành MỘT ảnh hoàn chỉnh (không phụ thuộc số ký tự);
 *  - chữ trích xuất lưu RIÊNG làm khối chữ đứng SAU ảnh (chỉ dùng cho giọng đọc); không còn lấy ảnh nhúng riêng lẻ;
 *  - ảnh bìa là ảnh của trang đầu tiên;
 *  - không âm thầm bỏ trang hay ảnh: mọi trường hợp mất mát đều có cảnh báo cụ thể.
 */

const image = (fingerprint = 'f', size = 100, blank = false): EncodedImage => ({
  blob: new Blob([new Uint8Array(size)], { type: 'image/webp' }),
  mimeType: 'image/webp',
  width: 1131,
  height: 1600,
  fingerprint,
  blank,
})
const line = (y: number, str: string, x = 50): RawTextItem => ({ str, x, y, width: str.length * 6, fontSize: 12, hasEOL: true })
const embedded = (key: string, y: number): ImageCandidate => ({ key, x: 50, y, width: 300, height: 200, pixelWidth: 600, pixelHeight: 400 })

interface FakePage {
  items?: RawTextItem[]
  painted?: boolean
  embeddedImages?: ImageCandidate[]
  snapshot?: EncodedImage | null
}

function fakeDoc(pages: FakePage[]) {
  const log = { snapshots: [] as number[], encoded: 0 }
  const doc: PdfDocumentSource = {
    pageCount: pages.length,
    async getPage(n) {
      const p = pages[n - 1]
      const source: PdfPageSource = {
        width: 600,
        height: 800,
        getTextItems: async () => p.items ?? [],
        inspectContent: async (): Promise<PageContent> => ({ images: p.embeddedImages ?? [], hasPaintedContent: p.painted ?? true }),
        encodeImage: async () => {
          log.encoded++
          return image('embedded')
        },
        renderSnapshot: async () => {
          log.snapshots.push(n)
          return p.snapshot === undefined ? image(`page-${n}`) : p.snapshot
        },
        release: () => undefined,
      }
      return source
    },
    destroy: async () => undefined,
  }
  return { doc, log }
}

const types = (blocks: ReadonlyArray<{ type: string }>) => blocks.map((b) => b.type)
const warningsOf = (r: { report: { warnings: string[] } }) => r.report.warnings.join('\n')

describe('nhập PDF: render TOÀN BỘ từng trang thành ảnh hoàn chỉnh', () => {
  it('trang nhiều chữ VÀ trang chỉ vài ký tự đều được render, cùng một cấu trúc [ảnh, chữ]', async () => {
    const { doc, log } = fakeDoc([
      { items: [line(100, 'Thỏ con đi tìm bạn trong rừng xanh, qua suối và qua đồi.'), line(116, 'Thỏ gặp gấu nâu ở bên bờ suối.')] },
      { items: [line(100, 'Hi')] },
    ])
    const r = await extractPdf(doc)
    assert.deepEqual(log.snapshots, [1, 2], 'cả hai trang đều phải được render, không phụ thuộc ngưỡng 5 ký tự')
    for (const page of r.pages) assert.deepEqual(types(page.blocks), ['image', 'text'], `trang ${page.pageNumber}: ảnh đứng trước, chữ đứng sau`)
    assert.equal(r.images.length, 2)
    assert.ok(r.images.every((i) => i.source === 'page-snapshot'))
  })

  it('không còn lấy ảnh nhúng riêng lẻ (ảnh trang đã gồm tất cả); đúng MỘT ảnh mỗi trang', async () => {
    const { doc, log } = fakeDoc([{ items: [line(100, 'Có chữ và có hình minh họa.')], embeddedImages: [embedded('a', 200), embedded('b', 450)] }])
    const r = await extractPdf(doc)
    assert.equal(log.encoded, 0, 'không giải mã ảnh nhúng riêng')
    assert.equal(types(r.pages[0].blocks).filter((t) => t === 'image').length, 1)
    assert.equal(r.report.imageCount, 1)
  })

  it('chữ trích xuất được lưu RIÊNG, đúng nội dung, nằm SAU ảnh (không xếp theo vị trí trên trang)', async () => {
    const { doc } = fakeDoc([{ items: [line(100, 'Đoạn một nằm trên cùng.'), line(400, 'Đoạn hai nằm ở giữa trang.'), line(700, 'Đoạn ba nằm ở dưới cùng.')] }])
    const r = await extractPdf(doc)
    const blocks = r.pages[0].blocks
    assert.deepEqual(types(blocks), ['image', 'text', 'text', 'text'])
    assert.deepEqual(blocks.filter((b) => b.type === 'text').map((b) => (b.type === 'text' ? b.content : '')), ['Đoạn một nằm trên cùng.', 'Đoạn hai nằm ở giữa trang.', 'Đoạn ba nằm ở dưới cùng.'])
  })

  it('ảnh bìa mặc định là ảnh của trang ĐẦU TIÊN', async () => {
    const { doc } = fakeDoc([{ items: [line(100, 'Trang một có chữ.')] }, { items: [line(100, 'Trang hai có chữ.')] }])
    const r = await extractPdf(doc)
    assert.equal(r.coverImageId, 'p1-snapshot')
    assert.equal(r.images.find((i) => i.id === r.coverImageId)?.pageNumber, 1)
  })

  it('trang chỉ có số trang ở mép: ảnh vẫn được giữ, báo cáo nêu số trang đã bỏ khỏi chữ đọc', async () => {
    const { doc } = fakeDoc([{ items: [line(780, '12')] }])
    const r = await extractPdf(doc)
    assert.deepEqual(types(r.pages[0].blocks), ['image'])
    assert.equal(r.report.droppedPageNumbers, 1)
  })

  it('trang trắng thật (không chữ, không vẽ gì) → trống, không có ảnh', async () => {
    const { doc, log } = fakeDoc([{ painted: false }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'empty')
    assert.equal(r.images.length, 0)
    assert.equal(log.snapshots.length, 0, 'trang không vẽ gì không cần render')
  })
})

describe('nhập PDF: không âm thầm mất trang, ảnh hay chữ', () => {
  it('trang CÓ CHỮ nhưng ảnh render gần như trắng → vẫn giữ ảnh và chữ, kèm cảnh báo (không coi là trang trắng)', async () => {
    const { doc } = fakeDoc([{ items: [line(100, 'Chữ trắng trên nền trắng.')], snapshot: image('white', 100, true) }])
    const r = await extractPdf(doc)
    assert.deepEqual(types(r.pages[0].blocks), ['image', 'text'])
    assert.equal(r.images.length, 1)
    assert.match(warningsOf(r), /Trang 1 có chữ nhưng ảnh trang gần như trắng/)
  })

  it('trang không chữ, có nội dung vẽ nhưng ảnh render gần như trắng → trống, nhưng có cảnh báo nêu rõ', async () => {
    const { doc } = fakeDoc([{ painted: true, snapshot: image('white', 100, true) }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'empty')
    assert.match(warningsOf(r), /Trang 1 có nội dung vẽ nhưng ảnh trang gần như trắng/)
  })

  it('không tạo được ảnh trang → giữ chữ cho giọng đọc, cảnh báo nêu số trang', async () => {
    const { doc } = fakeDoc([{ items: [line(100, 'Chữ vẫn còn.')], snapshot: null }])
    const r = await extractPdf(doc)
    assert.deepEqual(types(r.pages[0].blocks), ['text'])
    assert.match(warningsOf(r), /Trang 1: không tạo được ảnh trang/)
  })

  it('vượt giới hạn tổng số ảnh → cảnh báo NÊU TỪNG TRANG bị mất ảnh (không chỉ một dòng chung)', async () => {
    const { doc } = fakeDoc([1, 2, 3, 4].map((n) => ({ items: [line(100, `Trang ${n} có chữ.`)] })))
    const r = await extractPdf(doc, { maxImages: 2 })
    assert.equal(r.images.length, 2)
    const w = warningsOf(r)
    assert.match(w, /Trang 3: không lưu được ảnh trang/)
    assert.match(w, /Trang 4: không lưu được ảnh trang/)
    assert.deepEqual(types(r.pages[2].blocks), ['text'], 'chữ của trang mất ảnh vẫn còn')
  })

  it('vượt ngân sách dung lượng tổng → cũng cảnh báo từng trang', async () => {
    const { doc } = fakeDoc([1, 2, 3].map((n) => ({ items: [line(100, `Trang ${n} có chữ.`)] })))
    const r = await extractPdf(doc, { maxTotalImageBytes: 150 })
    assert.equal(r.images.length, 1)
    assert.match(warningsOf(r), /Trang 2: không lưu được ảnh trang/)
  })
})

describe('nhập PDF: thông báo trung thực về chữ cho giọng đọc (TTS)', () => {
  it('trang không có lớp văn bản: ảnh trang + cảnh báo rõ giọng đọc không có gì để đọc, không OCR', async () => {
    const { doc } = fakeDoc([{ items: [line(100, 'Trang một có chữ.')] }, { items: [] }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[1].kind, 'scan')
    assert.deepEqual(types(r.pages[1].blocks), ['image'])
    const w = warningsOf(r)
    assert.match(w, /Trang 2 không có lớp văn bản/)
    assert.match(w, /giọng đọc/)
    assert.match(w, /không (tự )?nhận dạng chữ|KHÔNG tự nhận dạng chữ/i)
  })

  it('cảnh báo KHÔNG khẳng định mọi chữ trong ảnh đã được đọc', async () => {
    const { doc } = fakeDoc([{ items: [] }, { items: [line(100, 'Có chữ.')] }])
    const w = warningsOf(await extractPdf(doc))
    assert.doesNotMatch(w, /(đã|sẽ) (đọc|trích xuất) (được )?(hết|toàn bộ|mọi|tất cả)/i)
  })

  it('PDF không trang nào có lớp văn bản → isScanned', async () => {
    const r = await extractPdf(fakeDoc([{ items: [] }, { items: [] }]).doc)
    assert.equal(r.report.isScanned, true)
    assert.equal(r.report.scanPages, 2)
    assert.equal(r.report.textPages, 0)
  })

  it('chữ in chồng bị bỏ được báo trong cảnh báo (minh bạch) và chỉ còn một bản', async () => {
    const dup = line(100, 'Hello brave little rabbit.')
    const { doc } = fakeDoc([{ items: [dup, { ...dup, x: dup.x + 0.3 }] }])
    const r = await extractPdf(doc)
    const [, block] = r.pages[0].blocks
    assert.equal(block.type === 'text' && block.content, 'Hello brave little rabbit.')
    assert.match(warningsOf(r), /chữ in chồng/)
  })
})

describe('chữ in chồng (e1) với PDF.js thật', () => {
  let lib: PdfjsModule
  before(async () => {
    lib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule
  })

  /** Node không có canvas: dùng PDF.js thật cho lớp chữ, giả lập ảnh render. */
  async function textBlocksOf(bytes: Uint8Array): Promise<string[]> {
    const real = await openPdfjsDocument(lib, bytes)
    const wrapped: PdfDocumentSource = {
      pageCount: real.pageCount,
      destroy: () => real.destroy(),
      async getPage(n) {
        const page = await real.getPage(n)
        return { ...page, width: page.width, height: page.height, getTextItems: () => page.getTextItems(), inspectContent: () => page.inspectContent(), encodeImage: page.encodeImage, release: () => page.release(), renderSnapshot: async () => image('page') }
      },
    }
    const r = await extractPdf(wrapped)
    await real.destroy()
    return r.pages[0].blocks.flatMap((b) => (b.type === 'text' ? [b.content] : []))
  }
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

  it('chữ in chồng cùng nội dung, cùng vị trí (lệch 0,3 pt) chỉ được đọc MỘT lần', async () => {
    const all = (await textBlocksOf(overprintedTextPdf())).join('\n')
    assert.equal(count(all, 'Hello brave little rabbit.'), 1, all)
    assert.equal(count(all, 'The rabbit hops home.'), 1, 'dòng khác vẫn còn')
  })

  it('hai dòng giống hệt nhau ở HAI VỊ TRÍ khác nhau phải được giữ nguyên cả hai', async () => {
    const all = (await textBlocksOf(repeatedLinesPdf())).join('\n')
    assert.equal(count(all, 'La la la, sing along.'), 2, all)
  })
})

describe('ảnh toàn trang và chữ TTS lưu riêng, đi qua dữ liệu truyện tới Reader', () => {
  it('mỗi trang PDF thành một trang truyện [ảnh, chữ…]; Reader hiện ảnh, chữ chỉ dành cho giọng đọc, không có trang chữ riêng', async () => {
    const { doc } = fakeDoc([
      { items: [line(100, 'Trang một: thỏ ra khỏi hang.'), line(300, 'Thỏ nhìn thấy mặt trời.')] },
      { items: [] },
      { items: [line(100, 'Trang ba: thỏ về nhà.')] },
    ])
    const extraction = await extractPdf(doc)
    const refs = new Map(extraction.images.map((i) => [i.id, `sb:uploads/${i.id}.webp`]))
    let n = 0
    const { pages, droppedImages } = pagesFromExtraction(extraction.pages, refs, (prefix) => `${prefix}-${++n}`)
    assert.equal(droppedImages, 0)
    assert.deepEqual(pages.map((p) => types(p.blocks)), [['image', 'text', 'text'], ['image'], ['image', 'text']])
    assert.ok(pages[0].blocks.every((b, i) => b.sortOrder === i), 'sortOrder liên tục: ảnh 0, chữ 1…')

    const reader = buildReaderPages(pages, () => null)
    assert.equal(reader.length, 3, 'mỗi trang PDF là một trang Reader, thứ tự giữ nguyên')
    assert.ok(reader.every((p) => p.blocks.length === 1 && p.blocks[0].type === 'image'), 'Reader chỉ hiện ảnh, không có trang/khối chữ')
    assert.deepEqual(reader.map((p) => p.speechText), ['Trang một: thỏ ra khỏi hang.\nThỏ nhìn thấy mặt trời.', '', 'Trang ba: thỏ về nhà.'])
    // mỗi câu chỉ xuất hiện MỘT lần trong toàn bộ chữ đọc
    const spoken = reader.map((p) => p.speechText).join('\n')
    for (const sentence of ['Trang một: thỏ ra khỏi hang.', 'Thỏ nhìn thấy mặt trời.', 'Trang ba: thỏ về nhà.']) assert.equal(spoken.split(sentence).length - 1, 1)
    // chữ cho trình đọc màn hình (ẩn) trùng đúng chữ giọng đọc, không nhân đôi
    assert.deepEqual(readerPageAccessibleText(reader[0]), ['Trang một: thỏ ra khỏi hang.', 'Thỏ nhìn thấy mặt trời.'])
  })
})
