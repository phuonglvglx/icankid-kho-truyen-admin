import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { extractPdf } from './extractPdf.ts'
import { PdfExtractionError } from './pdfErrors.ts'
import type { EncodedImage, ImageCandidate, PageContent, PdfDocumentSource, PdfPageSource, RawTextItem } from './types.ts'

const enc = (fingerprint = 'f', size = 100, blank = false): EncodedImage => ({
  blob: new Blob([new Uint8Array(size)], { type: 'image/webp' }),
  mimeType: 'image/webp',
  width: 100,
  height: 80,
  fingerprint,
  blank,
})
const cand = (key: string, y: number): ImageCandidate => ({ key, x: 50, y, width: 300, height: 200, pixelWidth: 600, pixelHeight: 400 })
const text = (y: number, str: string): RawTextItem => ({ str, x: 50, y, width: str.length * 6, fontSize: 12, hasEOL: true })

interface FakePage {
  items?: RawTextItem[]
  images?: ImageCandidate[]
  painted?: boolean
  fingerprints?: Record<string, string>
  snapshot?: EncodedImage | null
  failWith?: Error
  encodeFails?: boolean
}

function fakeDoc(pages: FakePage[]) {
  const log = { snapshots: 0, released: 0, encoded: 0 }
  const doc: PdfDocumentSource = {
    pageCount: pages.length,
    async getPage(n) {
      const p = pages[n - 1]
      if (p.failWith) throw p.failWith
      const source: PdfPageSource = {
        width: 600,
        height: 800,
        getTextItems: async () => p.items ?? [],
        inspectContent: async (): Promise<PageContent> => ({
          images: p.images ?? [],
          hasPaintedContent: p.painted ?? (p.images?.length ?? 0) > 0,
        }),
        encodeImage: async (c) => {
          log.encoded++
          return p.encodeFails ? null : enc(p.fingerprints?.[c.key] ?? `fp-${n}-${c.key}`)
        },
        renderSnapshot: async () => {
          log.snapshots++
          return p.snapshot === undefined ? enc(`snap-${n}`) : p.snapshot
        },
        release: () => {
          log.released++
        },
      }
      return source
    },
    destroy: async () => undefined,
  }
  return { doc, log }
}

describe('extractPdf', () => {
  it('trang có chữ + hình: MỘT ảnh trang đứng trước, rồi các đoạn chữ (riêng cho giọng đọc); hình nhúng không lấy riêng; ảnh trang 1 là ảnh bìa', async () => {
    const { doc, log } = fakeDoc([
      {
        items: [...[100, 116].map((y, i) => text(y, i === 0 ? 'Thỏ con đi tìm bạn' : 'trong rừng xanh.')), text(450, 'Thỏ gặp gấu.')],
        images: [cand('img', 200)],
      },
    ])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'text')
    assert.deepEqual(r.pages[0].blocks.map((b) => b.type), ['image', 'text', 'text'], 'ảnh trang trước, rồi chữ')
    assert.equal(r.pages[0].blocks[1].type === 'text' && r.pages[0].blocks[1].content, 'Thỏ con đi tìm bạn trong rừng xanh.')
    assert.equal(r.images.length, 1)
    assert.equal(r.images[0].source, 'page-snapshot')
    assert.equal(r.coverImageId, r.images[0].id)
    assert.equal(log.snapshots, 1, 'mọi trang có nội dung đều được render, kể cả trang có chữ')
    assert.equal(log.encoded, 0, 'không giải mã ảnh nhúng riêng')
    assert.equal(r.report.textPages, 1)
    assert.equal(r.report.isScanned, false)
  })

  it('trang quét (không có chữ, có nội dung vẽ): ảnh chụp trang + cảnh báo rõ ràng, không giả vờ có chữ', async () => {
    const { doc, log } = fakeDoc([{ painted: true, images: [cand('scan', 0)] }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'scan')
    assert.equal(r.pages[0].textChars, 0)
    assert.equal(r.pages[0].blocks.length, 1)
    assert.equal(r.images[0].source, 'page-snapshot')
    assert.equal(log.snapshots, 1)
    assert.equal(r.report.isScanned, true)
    assert.equal(r.report.scanPages, 1)
    assert.match(r.report.warnings.join('\n'), /không có lớp văn bản/)
    assert.match(r.report.warnings.join('\n'), /KHÔNG tự nhận dạng chữ/)
    assert.equal(r.coverImageId, r.images[0].id, 'ảnh trang đầu là ảnh bìa mặc định')
  })

  it('tệp hỗn hợp: mọi trang có nội dung đều có ảnh trang; chỉ trang không có lớp văn bản bị cảnh báo giọng đọc', async () => {
    const { doc, log } = fakeDoc([{ items: [text(100, 'Trang một có chữ rõ ràng.')] }, { painted: true }, { items: [text(100, 'Trang ba cũng có chữ.')] }])
    const r = await extractPdf(doc)
    assert.deepEqual(r.pages.map((p) => p.kind), ['text', 'scan', 'text'])
    assert.equal(log.snapshots, 3)
    assert.equal(r.report.isScanned, false)
    assert.match(r.report.warnings.join('\n'), /Trang 2 không có lớp văn bản/)
  })

  it('trang chỉ có số trang (đã bỏ khỏi chữ đọc) và nội dung vẽ được xem là không có lớp văn bản, vẫn có ảnh trang', async () => {
    const { doc } = fakeDoc([{ items: [{ ...text(780, '12'), y: 780 }], painted: true }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'scan')
    assert.equal(r.report.droppedPageNumbers, 1)
  })

  it('trang trắng (không vẽ gì, hoặc ảnh chụp toàn trắng) → empty, không thêm ảnh', async () => {
    const { doc } = fakeDoc([{ painted: false }, { painted: true, snapshot: enc('b', 100, true) }])
    const r = await extractPdf(doc)
    assert.deepEqual(r.pages.map((p) => p.kind), ['empty', 'empty'])
    assert.equal(r.images.length, 0)
    assert.match(r.report.warnings.join('\n'), /trống/)
  })

  it('không tạo được ảnh trang → cảnh báo nêu trang, trang trống, không ném lỗi', async () => {
    const { doc } = fakeDoc([{ painted: true, snapshot: null }])
    const r = await extractPdf(doc)
    assert.equal(r.pages[0].kind, 'empty')
    assert.match(r.report.warnings.join('\n'), /Trang 1: không tạo được ảnh trang/)
  })

  it('một trang lỗi không làm hỏng cả tệp', async () => {
    const { doc, log } = fakeDoc([{ items: [text(100, 'Trang một ổn.')] }, { failWith: new Error('hỏng') }, { items: [text(100, 'Trang ba ổn.')] }])
    const r = await extractPdf(doc)
    assert.deepEqual(r.pages.map((p) => p.kind), ['text', 'empty', 'text'])
    assert.match(r.report.warnings.join('\n'), /Không đọc được trang 2/)
    assert.equal(log.released, 2, 'trang đã mở phải được giải phóng')
  })

  it('hình nhúng (kể cả nhỏ, lặp lại hay không giải mã được) KHÔNG còn bị lọc hay giải mã riêng: ảnh trang đã gồm tất cả', async () => {
    const tiny: ImageCandidate = { key: 'icon', x: 1, y: 1, width: 20, height: 20, pixelWidth: 20, pixelHeight: 20 }
    const pages: FakePage[] = [1, 2, 3, 4].map((n) => ({
      items: [text(100, `Nội dung trang số ${n}.`)],
      images: [cand('logo', 20), cand('own', 300), tiny],
      fingerprints: { logo: 'LOGO', own: `own-${n}` },
      encodeFails: true,
    }))
    const { doc, log } = fakeDoc(pages)
    const r = await extractPdf(doc)
    assert.equal(log.encoded, 0)
    assert.equal(r.images.length, 4, 'đúng một ảnh trang mỗi trang (logo lặp cũng nằm trong ảnh trang, không bị loại)')
    assert.equal(r.report.repeatedImagesRemoved, 0)
    assert.equal(r.report.skippedImages, 0)
    for (const p of r.pages) assert.equal(p.blocks.filter((b) => b.type === 'image').length, 1)
  })

  it('đạt giới hạn số ảnh / dung lượng → các ảnh còn lại bị bỏ, có cảnh báo', async () => {
    const pages: FakePage[] = [1, 2, 3].map((n) => ({ items: [text(100, `Trang ${n} có chữ.`)], images: [cand('a', 300)], fingerprints: { a: `u${n}` } }))
    const r = await extractPdf(fakeDoc(pages).doc, { maxImages: 2 })
    assert.equal(r.images.length, 2)
    assert.match(r.report.warnings.join('\n'), /Trang 3: không lưu được ảnh trang \(đã đạt giới hạn ảnh/)
    const bySize = await extractPdf(fakeDoc(pages).doc, { maxTotalImageBytes: 150 })
    assert.equal(bySize.images.length, 1)
  })

  it('toàn bộ PDF không có chữ → isScanned, báo rõ không OCR', async () => {
    const r = await extractPdf(fakeDoc([{ painted: true }, { painted: true }]).doc)
    assert.equal(r.report.isScanned, true)
    assert.equal(r.report.scanPages, 2)
    assert.equal(r.report.textPages, 0)
  })

  it('PDF toàn trang trắng cũng được báo là không có chữ', async () => {
    const r = await extractPdf(fakeDoc([{ painted: false }]).doc)
    assert.equal(r.report.isScanned, true)
    assert.match(r.report.warnings.join('\n'), /thêm nội dung thủ công/)
  })

  it('báo tiến trình theo từng trang', async () => {
    const seen: number[] = []
    await extractPdf(fakeDoc([{}, {}, {}]).doc, { onProgress: (p) => seen.push(p.pageNumber) })
    assert.deepEqual(seen, [1, 2, 3])
  })

  it('hủy giữa chừng → PdfExtractionError cancelled', async () => {
    const controller = new AbortController()
    const { doc } = fakeDoc([{ items: [text(100, 'Trang một.')] }, { items: [text(100, 'Trang hai.')] }])
    await assert.rejects(
      extractPdf(doc, { signal: controller.signal, onProgress: (p) => p.pageNumber === 2 && controller.abort() }),
      (e: unknown) => e instanceof PdfExtractionError && e.code === 'cancelled',
    )
  })

  it('quá thời gian → PdfExtractionError timeout', async () => {
    let t = 0
    await assert.rejects(
      extractPdf(fakeDoc([{}, {}]).doc, { maxDurationMs: 1000, now: () => (t += 600) }),
      (e: unknown) => e instanceof PdfExtractionError && e.code === 'timeout',
    )
  })

  it('kết quả không chứa nội dung nhạy cảm ngoài chữ/ảnh của truyện; báo cáo chỉ là số liệu và cảnh báo', async () => {
    const r = await extractPdf(fakeDoc([{ items: [text(100, 'Nội dung.')] }]).doc)
    assert.deepEqual(Object.keys(r.report).sort(), [
      'droppedPageNumbers', 'durationMs', 'emptyPages', 'imageCount', 'isScanned', 'pageCount', 'repeatedImagesRemoved',
      'scanPages', 'skippedImages', 'textBlocks', 'textPages', 'warnings',
    ])
    assert.doesNotMatch(JSON.stringify(r.report), /Nội dung\./)
  })
})
