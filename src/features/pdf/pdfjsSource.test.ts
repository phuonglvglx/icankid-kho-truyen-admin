import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { extractPdf } from './extractPdf.ts'
import { extractPdfFile } from './extractPdfFile.ts'
import { PdfExtractionError } from './pdfErrors.ts'
import { openPdfjsDocument, type PdfjsModule } from './pdfjsSource.ts'
import { buildPdf } from './testing/pdfFixtures.ts'
import type { EncodedImage, PdfDocumentSource, PdfPageSource } from './types.ts'

/**
 * Kiểm thử bộ đọc PDF.js THẬT trên PDF sinh sẵn, chạy trong Node (bản "legacy" của PDF.js, không worker thật).
 * Phần cần canvas (giải mã/nén ảnh, chụp trang) KHÔNG chạy được ở Node: được kiểm bằng trình duyệt thật (xem báo cáo Bước 6B).
 */
let lib: PdfjsModule
before(async () => {
  lib = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfjsModule
})

const open = (bytes: Uint8Array) => openPdfjsDocument(lib, bytes)

// Trong Node không có canvas: ghép nguồn thật nhưng thay các hàm cần canvas bằng bản giả để chạy được toàn bộ luồng.
function withFakeCanvas(doc: PdfDocumentSource): PdfDocumentSource {
  const fake = (fingerprint: string): EncodedImage => ({ blob: new Blob([new Uint8Array(50)], { type: 'image/webp' }), mimeType: 'image/webp', width: 64, height: 64, fingerprint })
  return {
    pageCount: doc.pageCount,
    destroy: () => doc.destroy(),
    async getPage(n) {
      const page = await doc.getPage(n)
      const wrapped: PdfPageSource = {
        width: page.width,
        height: page.height,
        getTextItems: () => page.getTextItems(),
        inspectContent: () => page.inspectContent(),
        encodeImage: async (c) => fake(`img-${n}-${c.key}`),
        renderSnapshot: async () => fake(`snap-${n}`),
        release: () => page.release(),
      }
      return wrapped
    },
  }
}

const ascii = (s: string) => s

describe('PDF.js thật: văn bản', () => {
  it('đọc số trang và tách chữ từng trang theo thứ tự, thành đoạn đúng', async () => {
    const bytes = buildPdf([
      {
        texts: [
          { x: 50, y: 100, text: ascii('Tho con di tim ban trong khu rung xanh.') },
          { x: 50, y: 116, text: ascii('Tho gap gau nau o ben suoi.') },
          { x: 50, y: 220, text: ascii('Gau moi tho an mat ong.') },
        ],
      },
      { texts: [{ x: 50, y: 100, text: ascii('Trang hai co mot doan van ngan.') }] },
    ])
    const doc = await open(bytes)
    assert.equal(doc.pageCount, 2)
    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.deepEqual(r.pages.map((p) => p.kind), ['text', 'text'])
    const texts = r.pages[0].blocks.flatMap((b) => (b.type === 'text' ? [b.content] : []))
    assert.deepEqual(texts, ['Tho con di tim ban trong khu rung xanh. Tho gap gau nau o ben suoi.', 'Gau moi tho an mat ong.'])
    assert.equal(r.report.textPages, 2)
    assert.equal(r.report.isScanned, false)
  })

  it('PDF không có chữ (chỉ hình tô màu) → không bịa ra chữ; trang được đánh dấu là quét + cảnh báo', async () => {
    const doc = await open(buildPdf([{ rect: { x: 0, y: 0, width: 600, height: 800 } }]))
    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.equal(r.pages[0].textChars, 0)
    assert.equal(r.pages[0].kind, 'scan')
    assert.equal(r.report.isScanned, true)
    assert.match(r.report.warnings.join('\n'), /KHÔNG tự nhận dạng chữ/)
  })

  it('trang hoàn toàn trống (không chữ, không hình) → empty', async () => {
    const doc = await open(buildPdf([{}]))
    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.equal(r.pages[0].kind, 'empty')
  })

  it('số trang ở mép dưới bị bỏ và được báo', async () => {
    const doc = await open(buildPdf([{ texts: [{ x: 50, y: 100, text: ascii('Mot doan van du dai de qua nguong.') }, { x: 290, y: 780, text: '12' }] }]))
    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.equal(r.report.droppedPageNumbers, 1)
    assert.equal(r.pages[0].blocks.filter((b) => b.type === 'text').length, 1, 'số trang không nằm trong chữ cho giọng đọc')
    assert.equal(r.pages[0].blocks[0].type, 'image', 'ảnh trang (vẫn chứa số trang) đứng trước chữ')
  })
})

describe('PDF.js thật: hình ảnh (vị trí và thứ tự; giải mã cần trình duyệt)', () => {
  it('nhận ra ảnh nhúng, vị trí trên trang đúng (gốc trên-trái); kết quả nhập: ảnh trang đứng trước, rồi các đoạn chữ theo thứ tự luồng', async () => {
    const bytes = buildPdf([
      {
        texts: [
          { x: 50, y: 100, text: ascii('Doan van o phia tren hinh anh.') },
          { x: 50, y: 600, text: ascii('Doan van o phia duoi hinh anh.') },
        ],
        images: [{ x: 100, y: 200, width: 300, height: 250, pixelWidth: 60, pixelHeight: 50 }],
      },
    ])
    const doc = await open(bytes)
    const page = await doc.getPage(1)
    const content = await page.inspectContent()
    page.release()
    assert.equal(content.images.length, 1)
    const [img] = content.images
    assert.ok(Math.abs(img.x - 100) < 1 && Math.abs(img.y - 200) < 1, `vị trí: ${img.x}, ${img.y}`)
    assert.ok(Math.abs(img.width - 300) < 1 && Math.abs(img.height - 250) < 1, `kích thước: ${img.width}x${img.height}`)
    assert.equal(img.pixelWidth, 60)
    assert.equal(img.pixelHeight, 50)
    assert.equal(content.hasPaintedContent, true)

    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.deepEqual(r.pages[0].blocks.map((b) => b.type), ['image', 'text', 'text'], 'ảnh trang trước, rồi chữ trên, chữ dưới (chữ chỉ cho giọng đọc)')
    assert.equal(r.images.length, 1, 'ảnh nhúng không được lấy riêng: đã nằm trong ảnh trang')
    assert.equal(r.coverImageId, r.images[0].id)
  })

  it('ảnh nhúng nhỏ (biểu tượng) không tạo thêm ảnh riêng: chỉ có ảnh trang', async () => {
    const doc = await open(buildPdf([{ texts: [{ x: 50, y: 100, text: ascii('Co chu va mot bieu tuong nho.') }], images: [{ x: 10, y: 10, width: 20, height: 20 }] }]))
    const r = await extractPdf(withFakeCanvas(doc))
    await doc.destroy()
    assert.equal(r.images.length, 1)
    assert.equal(r.images[0].source, 'page-snapshot')
    assert.equal(r.report.skippedImages, 0)
  })
})

describe('extractPdfFile: kiểm tra đầu vào', () => {
  const file = (bytes: Uint8Array, name = 'truyen.pdf', type = 'application/pdf') => new File([new Uint8Array(bytes)], name, { type })
  const deps = { openDocument: async (b: Uint8Array) => withFakeCanvas(await open(b)) }
  const code = async (p: Promise<unknown>) => {
    try {
      await p
      return 'ok'
    } catch (e) {
      return e instanceof PdfExtractionError ? e.code : `lỗi lạ: ${String(e)}`
    }
  }

  it('PDF hợp lệ: trả về trích xuất + thông tin nguồn (tên, dung lượng, SHA-256, số trang)', async () => {
    const bytes = buildPdf([{ texts: [{ x: 50, y: 100, text: ascii('Noi dung truyen thieu nhi.') }] }])
    const result = await extractPdfFile(file(bytes), {}, deps)
    assert.equal(result.source.name, 'truyen.pdf')
    assert.equal(result.source.size, bytes.length)
    assert.equal(result.source.pageCount, 1)
    assert.match(result.source.sha256, /^[0-9a-f]{64}$/)
    assert.equal(result.extraction.report.textPages, 1)
    const again = await extractPdfFile(file(bytes), {}, deps)
    assert.equal(again.source.sha256, result.source.sha256, 'SHA-256 ổn định')
  })

  it('đuôi .pdf nhưng nội dung không phải PDF → not-pdf', async () => {
    assert.equal(await code(extractPdfFile(file(new TextEncoder().encode('đây là tệp văn bản, không phải PDF')), {}, deps)), 'not-pdf')
  })
  it('sai loại tệp → not-pdf; tệp rỗng → empty', async () => {
    assert.equal(await code(extractPdfFile(file(new Uint8Array([1, 2]), 'anh.png', 'image/png'), {}, deps)), 'not-pdf')
    assert.equal(await code(extractPdfFile(file(new Uint8Array(0)), {}, deps)), 'empty')
  })
  it('quá 20 MB → too-large (kiểm tra theo dung lượng khai báo, trước khi đọc nội dung)', async () => {
    const big = { name: 'a.pdf', type: 'application/pdf', size: 20 * 1024 * 1024 + 1, arrayBuffer: async () => { throw new Error('không được đọc tệp quá lớn') } } as unknown as File
    assert.equal(await code(extractPdfFile(big, {}, deps)), 'too-large')
  })
  it('có chữ ký %PDF- nhưng nội dung hỏng → invalid', async () => {
    const bad = new TextEncoder().encode('%PDF-1.4\nđây không phải cấu trúc PDF thật\n%%EOF')
    assert.equal(await code(extractPdfFile(file(bad), {}, { openDocument: open })), 'invalid')
  })
  it('quá 60 trang → too-many-pages (không xử lý, không cắt cụt âm thầm)', async () => {
    const pages = Array.from({ length: 61 }, () => ({ texts: [{ x: 50, y: 100, text: 'x' }] }))
    assert.equal(await code(extractPdfFile(file(buildPdf(pages)), {}, deps)), 'too-many-pages')
  })
  it('đúng 60 trang vẫn được xử lý', async () => {
    const pages = Array.from({ length: 60 }, (_, i) => ({ texts: [{ x: 50, y: 100, text: `Trang so ${i + 1} co chu.` }] }))
    const r = await extractPdfFile(file(buildPdf(pages)), {}, deps)
    assert.equal(r.source.pageCount, 60)
    assert.equal(r.extraction.report.textPages, 60)
  })
})
