// KIỂM THỬ TRÌNH DUYỆT cho LÕI PDF (Chrome thật): phần cần canvas + worker pdf.js — mọi trang thành MỘT ảnh toàn trang (+ chữ riêng cho giọng đọc),
// trang không có chữ, trang trắng, thu nhỏ ảnh theo ngân sách, logo lặp vẫn nằm trong ảnh trang, PDF hỏng. (Độ giống PDF gốc: xem pdf-fidelity.e2e.mjs.) Không dùng Supabase, không mạng ngoài. Chạy:  node e2e/pdf-core.e2e.mjs
import { createRunner, launch } from './lib/harness.mjs'
import { localEnv, startVite } from './lib/servers.mjs'

const server = await startVite({ port: 5183, env: localEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Lõi PDF trong trình duyệt thật')
const page = await browser.newPage()
t.watch(page, 'pdf-core')
page.on('response', (r) => r.status() >= 400 && t.state.problems.push('HTTP ' + r.status() + ' ' + r.url()))

const pending = []
/** Ghi nhận một phép kiểm tra (đồng bộ); kết quả được in khi gọi flush(). */
const chk = (name, passed, detail = '') => pending.push({ name, passed, detail })
const flush = async () => {
  for (const c of pending) {
    await t.step(c.name + (c.detail ? ` [${String(c.detail).slice(0, 160)}]` : ''), async () => {
      if (!c.passed) throw new Error('điều kiện không đạt')
    })
  }
}

try {
  await page.goto(`${APP}/`)
  // chạy trong trang; thử lại nếu Vite vừa tối ưu phụ thuộc và tải lại trang
  async function inPage(fn, arg) {
    for (let i = 0; i < 4; i++) {
      try { return await page.evaluate(fn, arg) } catch (e) {
        if (!/Execution context was destroyed|navigation/.test(e.message)) throw e
        await page.waitForLoadState('load'); await page.waitForTimeout(1500)
      }
    }
    throw new Error('không chạy được trong trang')
  }

  const result = await inPage(async () => {
    const { extractPdfFile } = await import('/src/features/pdf/extractPdfFile.ts')
    const { buildPdf } = await import('/src/features/pdf/testing/pdfFixtures.ts')
    const run = async (pages, options = {}, name = 'truyen.pdf') => {
      const bytes = buildPdf(pages)
      const file = new File([bytes], name, { type: 'application/pdf' })
      const out = await extractPdfFile(file, options)
      return {
        size: bytes.length,
        source: out.source,
        report: out.extraction.report,
        cover: out.extraction.coverImageId,
        pages: out.extraction.pages.map((p) => ({ n: p.pageNumber, kind: p.kind, chars: p.textChars, blocks: p.blocks.map((b) => (b.type === 'text' ? 'T' : `I:${b.imageId}`)) })),
        images: await Promise.all(out.extraction.images.map(async (i) => {
          const bmp = await createImageBitmap(i.blob)
          return { id: i.id, source: i.source, mime: i.mimeType, bytes: i.blob.size, w: i.width, h: i.height, bw: bmp.width, bh: bmp.height }
        })),
      }
    }
    const out = {}
    // 1. hỗn hợp: trang chữ+ảnh, trang chỉ có hình tô màu (không chữ), trang trắng, trang chữ
    out.mixed = await run([
      { texts: [{ x: 50, y: 100, text: 'Tho con di tim ban.' }, { x: 50, y: 700, text: 'Het trang mot.' }], images: [{ x: 100, y: 200, width: 300, height: 250, pixelWidth: 600, pixelHeight: 500 }] },
      { rect: { x: 40, y: 40, width: 520, height: 700, color: [0.9, 0.2, 0.2] } },
      {},
      { texts: [{ x: 50, y: 100, text: 'Trang bon chi co chu.' }] },
    ])
    // 2. ảnh rất lớn → phải thu nhỏ ≤ 1600 và ≤ 4 MB
    out.big = await run([{ texts: [{ x: 50, y: 60, text: 'Anh lon.' }], images: [{ x: 50, y: 100, width: 500, height: 375, pixelWidth: 2400, pixelHeight: 1800 }] }])
    // 3. ngân sách rất chặt (30 KB) → ảnh vẫn nằm trong ngân sách hoặc bị bỏ kèm cảnh báo
    out.tight = await run([{ texts: [{ x: 50, y: 60, text: 'Ngan sach chat.' }], images: [{ x: 50, y: 100, width: 500, height: 375, pixelWidth: 800, pixelHeight: 600 }] }], { budget: { maxBytes: 30 * 1024, maxDimension: 1600 } })
    out.impossible = await run([{ texts: [{ x: 50, y: 60, text: 'Khong the nen.' }], images: [{ x: 50, y: 100, width: 500, height: 375, pixelWidth: 800, pixelHeight: 600 }] }], { budget: { maxBytes: 50, maxDimension: 1600 } })
    // 4. nhiều trang cùng một logo → vẫn nằm trong ảnh trang
    out.logo = await run([1, 2, 3, 4].map((n) => ({ texts: [{ x: 50, y: 100, text: `Trang ${n} co chu.` }], images: [{ x: 20, y: 20, width: 80, height: 60, pixelWidth: 80, pixelHeight: 60, color: [10, 200, 30] }, { x: 100, y: 300, width: 300, height: 200, pixelWidth: 120 + n * 10, pixelHeight: 80 + n * 5, color: [30 * n, 100, 200] }] })))
    // 5. PDF toàn trang quét
    out.scan = await run([{ rect: { x: 0, y: 0, width: 600, height: 800, color: [0.3, 0.6, 0.3] } }, { rect: { x: 0, y: 0, width: 600, height: 800, color: [0.8, 0.5, 0.1] } }])
    // 6. worker thật: không cảnh báo, và tài liệu hỏng → lỗi rõ ràng
    const { PdfExtractionError } = await import('/src/features/pdf/pdfErrors.ts')
    const bad = new File([new TextEncoder().encode('%PDF-1.4\nrác\n%%EOF')], 'hong.pdf', { type: 'application/pdf' })
    out.badCode = await extractPdfFile(bad).then(() => 'ok', (e) => (e instanceof PdfExtractionError ? e.code : String(e)))
    return out
  })

  const m = result.mixed
  chk('Worker thật chạy: PDF 4 trang được đọc', m.report.pageCount === 4)
  chk('Trang 1 (có chữ + ảnh): kind text, thứ tự ảnh trang → chữ → chữ (chữ chỉ cho giọng đọc)', m.pages[0].kind === 'text' && m.pages[0].blocks.map((b) => b[0]).join('') === 'ITT', JSON.stringify(m.pages[0].blocks))
  chk('Trang 1: render CẢ trang thành đúng 1 ảnh (source=page-snapshot), không lấy ảnh nhúng riêng', m.images.filter((i) => i.id.startsWith('p1-')).length === 1 && m.images[0].source === 'page-snapshot')
  chk('Ảnh trang đúng kích thước thật (không bị méo) và là WebP/JPEG', m.images[0].bw === m.images[0].w && /webp|jpeg/.test(m.images[0].mime), `${m.images[0].mime} ${m.images[0].w}x${m.images[0].h} ${m.images[0].bytes}B`)
  chk('Ảnh bìa = ảnh trang đầu', m.cover === 'p1-snapshot', String(m.cover))
  chk('Trang 2 (không chữ, có hình tô màu): kind scan, 1 ảnh chụp trang (page-snapshot)', m.pages[1].kind === 'scan' && m.images.find((i) => i.id === 'p2-snapshot')?.source === 'page-snapshot')
  const snap = m.images.find((i) => i.id === 'p2-snapshot')
  chk('Ảnh chụp trang đúng tỷ lệ trang 600x800 và ≤ 1600px', snap && Math.abs(snap.w / snap.h - 0.75) < 0.02 && Math.max(snap.w, snap.h) <= 1600, snap ? `${snap.w}x${snap.h} ${snap.bytes}B` : '')
  chk('Trang 3 (trắng hoàn toàn): empty, không thêm ảnh', m.pages[2].kind === 'empty' && !m.images.some((i) => i.id.startsWith('p3-')))
  chk('Trang 4 (chỉ chữ): text, vẫn có ảnh trang (render cả trang) và chữ riêng', m.pages[3].kind === 'text' && m.images.some((i) => i.id === 'p4-snapshot') && m.pages[3].blocks.map((b) => b[0]).join('') === 'IT', JSON.stringify(m.pages[3].blocks))
  chk('Báo cáo: 2 trang chữ, 1 trang quét, 1 trang trống; có cảnh báo trang 2', m.report.textPages === 2 && m.report.scanPages === 1 && m.report.emptyPages === 1 && m.report.warnings.some((w) => /Trang 2/.test(w)), m.report.warnings.join(' | '))

  const big = result.big
  chk('Ảnh trang chứa ảnh lớn 2400×1800: cạnh dài ≤ 1600, giữ tỷ lệ trang 3:4', big.images[0] && Math.max(big.images[0].w, big.images[0].h) <= 1600 && Math.abs(big.images[0].w / big.images[0].h - 0.75) < 0.01, big.images[0] ? `${big.images[0].w}x${big.images[0].h}` : 'không có ảnh')
  chk('Ảnh lớn xuất ra ≤ 4 MB (ngân sách trước khi tải Storage; bucket 10 MB)', big.images[0] && big.images[0].bytes <= 4 * 1024 * 1024, big.images[0] ? `${big.images[0].bytes}B` : '')

  const tight = result.tight
  chk('Ngân sách 30 KB: ảnh xuất ra ≤ 30 KB (đã giảm chất lượng/kích thước)', tight.images[0] && tight.images[0].bytes <= 30 * 1024, tight.images[0] ? `${tight.images[0].bytes}B ${tight.images[0].w}x${tight.images[0].h}` : 'không có ảnh')
  const imp = result.impossible
  chk('Ngân sách 50 byte (bất khả thi): không tạo được ảnh trang → cảnh báo nêu trang, chữ cho giọng đọc vẫn còn, không ném lỗi', imp.images.length === 0 && imp.report.skippedImages >= 1 && imp.pages[0].blocks.join('') === 'T' && imp.report.warnings.some((w) => /Trang 1: không tạo được ảnh trang/.test(w)), imp.report.warnings.join(' | '))

  const logo = result.logo
  chk('Logo lặp ở 4/4 trang nằm trong ảnh trang (không bị loại); mỗi trang đúng một ảnh', logo.report.repeatedImagesRemoved === 0 && logo.images.length === 4, `đã bỏ ${logo.report.repeatedImagesRemoved}, còn ${logo.images.length} ảnh`)

  const scan = result.scan
  chk('PDF toàn trang quét: isScanned, 2 ảnh chụp trang, cảnh báo "KHÔNG tự nhận dạng chữ"', scan.report.isScanned && scan.report.scanPages === 2 && scan.images.length === 2 && scan.report.warnings.some((w) => /KHÔNG tự nhận dạng chữ/.test(w)), scan.report.warnings.join(' | ').slice(0, 120))
  chk('PDF quét: ảnh bìa mặc định = ảnh trang đầu', scan.cover === 'p1-snapshot', String(scan.cover))
  chk('SHA-256 và kích thước tệp được tính', /^[0-9a-f]{64}$/.test(m.source.sha256) && m.source.size === m.size)
  chk('PDF hỏng có chữ ký %PDF- → mã lỗi invalid', result.badCode === 'invalid', result.badCode)


  await flush()
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
