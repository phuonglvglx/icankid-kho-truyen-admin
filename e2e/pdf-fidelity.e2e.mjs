// KIỂM THỬ TRÌNH DUYỆT (Chrome thật) cho việc nhập PDF theo thiết kế "ảnh toàn trang + chữ riêng cho giọng đọc":
//  - c1–c5: những gì MẮT THẤY khi mở PDF (chữ vector trắng, stencil, lớp phủ trong suốt, annotation, trang ít chữ) phải có trong ảnh trang;
//  - e1: chữ in chồng chỉ đọc một lần; chữ giống nhau ở hai vị trí được giữ;
//  - trang có chữ không bao giờ bị coi là trắng; trang trắng thật vẫn là trống;
//  - toàn bộ quy trình lưu (importPdfAsStory, kho ảnh cục bộ): ảnh lưu KHÔNG bị nén lần hai, chữ nhỏ vẫn rõ, ảnh bìa là trang 1;
//  - tài nguyên PDF.js (font, cmap, wasm) được phục vụ cùng nguồn.
// Không dùng Supabase, không mạng ngoài. PDF được tạo trong bộ nhớ (src/features/pdf/testing). Chạy:  node e2e/pdf-fidelity.e2e.mjs
import { createRunner, launch } from './lib/harness.mjs'
import { localEnv, startVite } from './lib/servers.mjs'

const server = await startVite({ port: 5201, env: localEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Nhập PDF: ảnh toàn trang giữ nguyên cái mắt thấy, chữ riêng cho giọng đọc')
const page = await browser.newPage()
t.watch(page, 'pdf-fidelity')
page.on('response', (r) => r.status() >= 400 && !/\/pdfjs\//.test(r.url()) && t.state.problems.push('HTTP ' + r.status() + ' ' + r.url()))

const pending = []
const chk = (name, passed, detail = '') => pending.push({ name, passed, detail })
const flush = async () => {
  for (const c of pending) {
    await t.step(c.name + (c.detail ? ` [${String(c.detail).slice(0, 220)}]` : ''), async () => {
      if (!c.passed) throw new Error('điều kiện không đạt')
    })
  }
}

try {
  await page.goto(`${APP}/`)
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
    const fx = await import('/src/features/pdf/testing/pdfRawFixtures.ts')
    const { extractPdfFile } = await import('/src/features/pdf/extractPdfFile.ts')
    const pdfFile = (bytes) => new File([bytes], 'x.pdf', { type: 'application/pdf' })
    const sampleAt = async (blob, rx, ry) => {
      const bmp = await createImageBitmap(blob)
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height
      const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0)
      const px = Math.min(bmp.width - 3, Math.max(0, Math.round(rx * bmp.width) - 1)), py = Math.min(bmp.height - 3, Math.max(0, Math.round(ry * bmp.height) - 1))
      const d = x.getImageData(px, py, 3, 3).data; const sum = [0, 0, 0]
      for (let i = 0; i < 9; i++) for (let k = 0; k < 3; k++) sum[k] += d[i * 4 + k]
      return { rgb: sum.map((v) => Math.round(v / 9)), w: bmp.width, h: bmp.height }
    }
    const summarize = async (bytes, probe) => {
      const out = await extractPdfFile(pdfFile(bytes))
      const p = out.extraction.pages[0]
      const imgBlocks = p.blocks.filter((b) => b.type === 'image')
      const pageImage = out.extraction.images.find((i) => i.source === 'page-snapshot' && imgBlocks.some((b) => b.imageId === i.id))
      const r = { kind: p.kind, blockTypes: p.blocks.map((b) => b.type), texts: p.blocks.filter((b) => b.type === 'text').map((b) => b.content), imageCount: out.extraction.images.length, warnings: out.extraction.report.warnings, cover: out.extraction.coverImageId, pageImage: null, probeRGB: null, bgRGB: null }
      if (pageImage) {
        r.pageImage = { id: pageImage.id, w: pageImage.width, h: pageImage.height, mime: pageImage.mimeType, bytes: pageImage.blob.size }
        if (probe) {
          r.probeRGB = (await sampleAt(pageImage.blob, probe[0] / 600, probe[1] / 800)).rgb
          r.bgRGB = (await sampleAt(pageImage.blob, 130 / 600, 130 / 800)).rgb
        }
      }
      return r
    }
    const out = { cases: {} }
    for (const [name, c] of Object.entries(fx.FIDELITY_CASES)) out.cases[name] = await summarize(fx.buildFidelityCase(name), c.probe)
    out.overprint = await summarize(fx.overprintedTextPdf())
    out.repeated = await summarize(fx.repeatedLinesPdf())
    out.whiteOnWhite = await summarize(fx.whiteOnWhitePdf())
    out.blank = await summarize(fx.blankPdf())
    out.expected = Object.fromEntries(Object.entries(fx.FIDELITY_CASES).map(([k, c]) => [k, { expected: c.expected, label: c.label }]))
    out.photo = fx.PHOTO_COLOR

    // c7: ảnh quét RẤT LỚN (6000×6000 = 36 triệu điểm ảnh, vượt mức 25 triệu cũ): PDF.js từng LOẠI ảnh này khỏi trang → trang ra trắng
    {
      const side = 6000
      const gray = new Uint8Array(side * side).fill(100)
      const cs = new CompressionStream('deflate')
      const compressed = new Uint8Array(await new Response(new Blob([gray]).stream().pipeThrough(cs)).arrayBuffer())
      const big = fx.buildRawPdf({
        1: '<< /Type /Catalog /Pages 2 0 R >>',
        2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 5 0 R /Resources << /XObject << /Im 4 0 R >> >> >>',
        4: fx.pdfStream(`/Type /XObject /Subtype /Image /Width ${side} /Height ${side} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, compressed),
        5: fx.pdfStream('', 'q 600 0 0 800 0 0 cm /Im Do Q'),
      })
      out.largeImage = await summarize(big, [300, 400])
    }

    // ───── quy trình lưu thật (chế độ local): importPdfAsStory → kho ảnh IndexedDB → đọc lại ─────
    const { importPdfAsStory } = await import('/src/services/pdfImportService.ts')
    const { getStory, discardStory } = await import('/src/services/storyService.ts')
    const { resolveImage } = await import('/src/services/imageService.ts')
    const bytes = fx.richPagePdf()
    const file = pdfFile(bytes)
    const analysis = await extractPdfFile(file)
    const ex = analysis.extraction
    const outcome = await importPdfAsStory({ title: 'Kiem tra anh trang', description: '', category: 'animals', file, extraction: ex, source: analysis.source })
    const story = await getStory(outcome.storyId)
    const blocks = story.pages[0].blocks
    const imageBlock = blocks.find((b) => b.type === 'image')
    const resolved = await resolveImage(imageBlock.imageUrl)
    const storedBlob = await (await fetch(resolved.url)).blob()
    const extracted = ex.images[0]
    // độ rõ chữ nhỏ so với bản vẽ ở độ phân giải rất cao (4800px), thu nhỏ về đúng kích thước ảnh lưu
    const { loadPdfjs } = await import('/src/features/pdf/loadPdfjs.ts')
    const lib = await loadPdfjs()
    const task = lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
    const doc = await task.promise
    const pg = await doc.getPage(1)
    const base = pg.getViewport({ scale: 1 }); const vp = pg.getViewport({ scale: 4800 / Math.max(base.width, base.height) })
    const truth = document.createElement('canvas'); truth.width = Math.round(vp.width); truth.height = Math.round(vp.height)
    await pg.render({ canvas: truth, viewport: vp, background: 'rgb(255,255,255)' }).promise
    const bmp = await createImageBitmap(storedBlob)
    const cv = document.createElement('canvas'); cv.width = bmp.width; cv.height = bmp.height
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0)
    const ref = document.createElement('canvas'); ref.width = bmp.width; ref.height = bmp.height
    const rx = ref.getContext('2d', { willReadFrequently: true }); rx.imageSmoothingQuality = 'high'; rx.drawImage(truth, 0, 0, bmp.width, bmp.height)
    const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    const ink = {}
    fx.RICH_PAGE_TEXT_SIZES.forEach((s, i) => {
      const sx = bmp.width / 595, sy = bmp.height / 842
      const y0 = Math.round((842 - (fx.RICH_PAGE_FIRST_LINE_Y - i * 40) - s) * sy), hh = Math.max(2, Math.round(s * 1.3 * sy)), x0 = Math.round(50 * sx), ww = Math.round(480 * sx)
      const a = cx.getImageData(x0, y0, ww, hh).data, b = rx.getImageData(x0, y0, ww, hh).data
      let inkA = 0, inkB = 0
      for (let p = 0; p < a.length; p += 4) { inkA += 255 - lum(a, p); inkB += 255 - lum(b, p) }
      ink[s] = +(inkA / inkB).toFixed(3)
    })
    await task.destroy()
    // lần nhập thứ hai với ảnh trang lớn hơn 1600 px (cạnh dài 2400): nếu còn nén lại ở bước lưu thì ảnh sẽ bị thu về 1600 px
    const analysisBig = await extractPdfFile(file, { budget: { maxBytes: 4 * 1024 * 1024, maxDimension: 2400 } })
    const outcomeBig = await importPdfAsStory({ title: 'Kiem tra anh lon', description: '', category: 'animals', file, extraction: analysisBig.extraction, source: analysisBig.source })
    const storyBig = await getStory(outcomeBig.storyId)
    const resolvedBig = await resolveImage(storyBig.pages[0].blocks.find((b) => b.type === 'image').imageUrl)
    const storedBig = await (await fetch(resolvedBig.url)).blob()
    const bmpBig = await createImageBitmap(storedBig)
    out.pipelineBig = { extracted: { bytes: analysisBig.extraction.images[0].blob.size, w: analysisBig.extraction.images[0].width, h: analysisBig.extraction.images[0].height }, stored: { bytes: storedBig.size, w: bmpBig.width, h: bmpBig.height } }
    await discardStory(outcomeBig.storyId)
    out.pipeline = {
      pageBlockTypes: blocks.map((b) => b.type), sortOrders: blocks.map((b) => b.sortOrder), alt: imageBlock.alt,
      cover: story.coverImage, imageRef: imageBlock.imageUrl,
      extracted: { bytes: extracted.blob.size, w: extracted.width, h: extracted.height, mime: extracted.mimeType },
      stored: { bytes: storedBlob.size, w: bmp.width, h: bmp.height, mime: storedBlob.type },
      resolvedDims: { w: resolved.width, h: resolved.height }, ink,
      textInStory: blocks.filter((b) => b.type === 'text').map((b) => b.content),
    }
    await discardStory(outcome.storyId)

    // ───── tài nguyên PDF.js phục vụ cùng nguồn (không rơi vào SPA fallback trả HTML) ─────
    const probeAsset = async (path) => { const r = await fetch(path); return { status: r.status, type: r.headers.get('content-type') ?? '', bytes: (await r.arrayBuffer()).byteLength } }
    out.assets = {
      font: await probeAsset('/pdfjs/standard_fonts/LiberationSans-Regular.ttf'),
      cmap: await probeAsset('/pdfjs/cmaps/Adobe-Japan1-UCS2.bcmap'),
      wasm: await probeAsset('/pdfjs/wasm/openjpeg.wasm'),
    }
    return out
  })

  const near = (a, b, tol = 40) => a && a.every((v, i) => Math.abs(v - b[i]) <= tol)
  const photo = result.photo
  for (const [name, c] of Object.entries(result.cases)) {
    const meta = result.expected[name]
    chk(`${name}: ${meta.label}: có MỘT ảnh toàn trang (source page-snapshot) đứng đầu, tỷ lệ 3:4`, c.pageImage && c.blockTypes[0] === 'image' && c.blockTypes.filter((b) => b === 'image').length === 1 && Math.abs(c.pageImage.w / c.pageImage.h - 0.75) < 0.01 && c.imageCount === 1, JSON.stringify({ types: c.blockTypes, images: c.imageCount, img: c.pageImage }))
    chk(`${name}: điểm kiểm tra trong ảnh có đúng màu MẮT THẤY ${JSON.stringify(meta.expected)} (không phải màu ảnh nền)`, near(c.probeRGB, meta.expected), `ảnh: ${JSON.stringify(c.probeRGB)}`)
    chk(`${name}: ảnh nền vẫn còn (tranh xanh không bị mất)`, near(c.bgRGB, photo, 30), `nền: ${JSON.stringify(c.bgRGB)}`)
  }
  const c1 = result.cases.c1_vector_white_on_photo
  chk('c1: chữ TTS riêng, đúng nội dung, đứng sau ảnh', c1.blockTypes.join() === 'image,text' && c1.texts[0] === 'Caption of the picture.', JSON.stringify(c1.texts))
  const c5 = result.cases.c5_few_characters_page
  chk('c5: trang chỉ 2 ký tự có cấu trúc [ảnh, chữ] giống trang nhiều chữ (không dựa ngưỡng 5 ký tự)', c5.blockTypes.join() === 'image,text' && c5.texts[0] === 'Hi' && c5.kind === 'text', JSON.stringify(c5.blockTypes))
  chk('Ảnh bìa mặc định = ảnh trang đầu', c1.cover === c1.pageImage?.id, String(c1.cover))

  const li = result.largeImage
  chk('c7: ảnh quét 36 triệu điểm ảnh (vượt mức 25 triệu cũ) vẫn được vẽ — trang KHÔNG ra trắng (xám 100)', li.pageImage && near(li.probeRGB, [100, 100, 100], 25), JSON.stringify({ img: li.pageImage, probe: li.probeRGB, warnings: li.warnings }))

  const count = (list, s) => list.join('\n').split(s).length - 1
  chk('e1 (trình duyệt thật): chữ in chồng chỉ được đọc MỘT lần', count(result.overprint.texts, 'Hello brave little rabbit.') === 1, JSON.stringify(result.overprint.texts))
  chk('e1: hai dòng giống nhau ở hai vị trí được giữ cả hai', count(result.repeated.texts, 'La la la, sing along.') === 2, JSON.stringify(result.repeated.texts))

  const w = result.whiteOnWhite
  chk('Trang chỉ có chữ trắng trên nền trắng: KHÔNG bị bỏ — giữ ảnh + chữ + cảnh báo "ảnh gần như trắng"', w.blockTypes.join() === 'image,text' && w.warnings.some((x) => /Trang 1 có chữ nhưng ảnh trang gần như trắng/.test(x)), JSON.stringify({ types: w.blockTypes, warnings: w.warnings }))
  const b = result.blank
  chk('Trang trắng thật: trống, không có ảnh', b.kind === 'empty' && b.imageCount === 0, JSON.stringify({ kind: b.kind, images: b.imageCount }))

  const p = result.pipeline
  chk('Lưu: trang truyện = [ảnh sortOrder 0, chữ sortOrder 1…]; alt "Trang 1" không chứa chữ truyện', p.pageBlockTypes[0] === 'image' && p.pageBlockTypes.every((x, i) => i === 0 || x === 'text') && p.sortOrders.every((s, i) => s === i) && /^Trang 1\b/.test(p.alt), JSON.stringify({ types: p.pageBlockTypes, alt: p.alt }))
  chk('Lưu: ảnh bìa truyện = ảnh trang 1 (một ảnh có trong truyện)', p.cover === p.imageRef, `${p.cover} vs ${p.imageRef}`)
  chk('Dung lượng ảnh trang nặng (tranh nhiễu A4) nằm trong ngân sách ≤ 4 MB', p.extracted.bytes > 300 * 1024 && p.extracted.bytes <= 4 * 1024 * 1024, `${p.extracted.bytes}B`)
  chk('Lưu: ảnh sau khi lưu GIỐNG HỆT ảnh trích xuất (không nén kép): cùng dung lượng, kích thước, định dạng', p.stored.bytes === p.extracted.bytes && p.stored.w === p.extracted.w && p.stored.h === p.extracted.h && p.stored.mime === p.extracted.mime, JSON.stringify({ extracted: p.extracted, stored: p.stored }))
  const pb = result.pipelineBig
  chk('Lưu: ảnh trang lớn hơn 1600 px (cạnh dài 2400) cũng được giữ NGUYÊN (không bị thu về 1600 và nén lại ở bước lưu)', pb.extracted.h === 2400 && pb.stored.h === pb.extracted.h && pb.stored.w === pb.extracted.w && pb.stored.bytes === pb.extracted.bytes, JSON.stringify(pb))
  chk('Lưu: cạnh dài ảnh ≤ 1600 px', Math.max(p.stored.w, p.stored.h) <= 1600, `${p.stored.w}x${p.stored.h}`)
  chk('Lưu: chữ nhỏ 5–16 pt vẫn rõ sau toàn bộ quy trình (độ giữ mực 0,9–1,2 so với bản vẽ độ phân giải cao)', Object.values(p.ink).every((v) => v >= 0.9 && v <= 1.2), JSON.stringify(p.ink))
  chk('Lưu: chữ TTS được lưu riêng', p.textInStory.length > 0 && p.textInStory.join(' ').includes('quick brown fox'), JSON.stringify(p.textInStory).slice(0, 120))

  const a = result.assets
  chk('Tài nguyên PDF.js cùng nguồn: font chuẩn, cmap, wasm trả về tệp nhị phân thật (không phải HTML)', [a.font, a.cmap, a.wasm].every((x) => x.status === 200 && !/html/.test(x.type) && x.bytes > 100), JSON.stringify(a))

  await flush()
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
