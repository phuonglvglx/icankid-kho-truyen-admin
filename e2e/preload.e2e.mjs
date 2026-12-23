// KIỂM THỬ TRÌNH DUYỆT cho preload ảnh của trình đọc (Giai đoạn 1), chế độ Supabase với backend GIẢ LẬP.
// Chứng minh HÀNH VI GIAO DIỆN: màn chờ + tiến độ theo trang, chỉ cho đọc khi đủ ảnh, đường fetch→blob, đường dự phòng Image() khi
// fetch bị chặn CORS, lỗi → không cho đọc + thử lại, rời truyện thì hủy và thu hồi blob:, Preview Editor của admin không đổi.
// KHÔNG chứng minh CORS/Storage/Edge Function THẬT (mock chỉ mô phỏng). Không nối tới Supabase thật. Chạy: node e2e/preload.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5184
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Preload ảnh của trình đọc (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// PNG 1×1 thật (đủ để trình duyệt decode)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const imagePath = (n) => `uploads/img${n}.png`
const imagesOf = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [imagePath(i + 1), { type: 'image/png', body: PNG, width: 1, height: 1 }]))
const img = (n) => ({ type: 'image', path: imagePath(n) })
const txt = (content) => ({ type: 'text', content })

/** 4 trang gốc, 6 ảnh duy nhất; img1 xuất hiện ở trang 2 và trang 4; trang 1 không có ảnh. Sách chỉ hiển thị ảnh: 7 trang ảnh (img1, img2 | img3 | img1, img4, img5, img6), chữ chỉ dùng cho giọng đọc. */
const STORY = {
  id: 'truyen-preload',
  title: 'Truyện nhiều hình',
  pages: [
    [txt('Trang một chỉ có chữ.')],
    [txt('Trang hai có hai hình.'), img(1), img(2)],
    [img(3), txt('Trang ba có một hình.')],
    [img(1), img(4), img(5), img(6), txt('Trang bốn có hình lặp lại.')],
  ],
  images: imagesOf(6),
}

/** Mở context của bé: chặn mạng ngoài, gắn backend, ghi lại mọi blob: URL được tạo/thu hồi và việc có từng hiện màn chờ không. */
async function openKid(backend, tag, allow = []) {
  const ctx = await browser.newContext({ viewport: { width: 690, height: 900 } })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  await ctx.addInitScript(() => {
    window.__blobs = { created: [], revoked: [] }
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      window.__blobs.created.push(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      window.__blobs.revoked.push(url)
      return revoke(url)
    }
    window.__sawPreload = false
    const tick = () => {
      if (document.querySelector('[data-testid="preload-progress"]')) window.__sawPreload = true
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/, ...allow])
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  return { ctx, page }
}

const storageGets = (backend, name = '') => backend.state.requests.filter((r) => r.method === 'GET' && r.path.includes('/object/sign/story-images/') && r.path.includes(name))
const issueCalls = (backend) => backend.state.calls.filter((c) => c.name === 'issue-story-image-url')
const blobs = (page) => page.evaluate(() => window.__blobs)
/** Cleanup của React chạy bất đồng bộ ngay sau khi đổi trang: chờ (tối đa 3 s) tới khi mọi blob đã tạo đều được thu hồi. */
const blobsSettled = async (page) => {
  await page.waitForFunction(() => window.__blobs.revoked.length >= window.__blobs.created.length, null, { timeout: 3000 }).catch(() => undefined)
  return blobs(page)
}
const progressText = (page) => page.getByTestId('preload-progress').textContent()
const seeded = (overrides = {}) => {
  const backend = createBackend()
  backend.seedPublishedStory({ ...STORY, ...overrides })
  return backend
}
// Sách lật dựng nội dung cả trang hiện tại ±2 → chỉ đếm/kiểm ảnh của TRANG ĐANG XEM (các trang khác có aria-hidden).
const CURRENT_IMGS = '.book-page:not([aria-hidden]) img'
/** Sách (trình đọc) đã dựng xong: chữ của truyện không còn hiển thị nên dùng cờ này để biết bé đã được vào đọc. */
const READY = '[data-book-ready="true"]'
const readerOpen = (page, timeout = 30000) => page.waitForSelector(READY, { timeout })
const currentSrcs = (page) => page.locator(CURRENT_IMGS).evaluateAll((els) => els.map((e) => e.getAttribute('src')))
/** Bấm "Trang tiếp theo" rồi chờ sách lắng ở trang hiển thị `index` (0-based). */
async function goNext(page, index) {
  await page.getByRole('button', { name: 'Trang tiếp theo' }).click()
  await page.waitForFunction((i) => { const f = document.querySelector('.book-frame'); return f && f.classList.contains('is-ready') && Number(f.dataset.bookPageIndex) === i }, index, { timeout: 15000 })
  await page.waitForTimeout(250)
}
const readerLoaded = (page) =>
  page.waitForFunction(() => document.querySelectorAll('main img').length > 0 && [...document.querySelectorAll('main img')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 15000 })

try {
  // ───────────────────────── A. Đường chính: fetch → blob ─────────────────────────
  t.section('A. Màn chờ, tiến độ theo trang, chỉ đọc khi đủ ảnh (đường fetch → blob)')
  {
    const backend = seeded()
    backend.faults.signedDownload = { delayMs: 700 } // đủ chậm để quan sát màn chờ
    const { ctx, page } = await openKid(backend, 'A')
    const seen = []
    await t.step('Màn chờ hiện tiến độ theo trang; trang chỉ có chữ tính xong ngay; chưa cho đọc', async () => {
      backend.clearCalls()
      await page.goto(`${APP}/story/${STORY.id}`)
      await page.getByTestId('preload-progress').waitFor()
      await page.getByText('Đang chuẩn bị truyện…').waitFor()
      ok(/^\d+\/4 trang$/.test((await progressText(page)).trim()), 'định dạng tiến độ phải là "x/4 trang"')
      await page.getByRole('progressbar', { name: 'Tiến độ chuẩn bị truyện' }).waitFor()
      eq(await page.locator(READY).count(), 0, 'đã cho đọc khi ảnh chưa tải xong')
      eq(await page.getByRole('button', { name: 'Trang tiếp theo' }).count(), 0, 'nút lật trang không được hiện khi đang chờ')
    })
    await t.step('Tiến độ không lùi và đi qua mức trung gian (trang 2–3 xong trước trang 4)', async () => {
      const end = Date.now() + 12000
      while (Date.now() < end) {
        const el = page.getByTestId('preload-progress')
        if ((await el.count()) === 0) break
        const text = (await el.textContent().catch(() => null))?.trim()
        if (text) seen.push(Number(text.split('/')[0]))
        await sleep(120)
      }
      ok(seen.length >= 2, `quan sát được quá ít mức tiến độ: ${seen}`)
      ok(seen.every((v, i) => i === 0 || v >= seen[i - 1]), `tiến độ bị lùi: ${seen}`)
      ok(seen.includes(3), `không thấy mức trung gian 3/4: ${seen}`)
      ok(seen[0] >= 1, 'trang không ảnh phải tính xong ngay (≥ 1/4)')
    })
    await t.step('Sau khi đủ ảnh: vào trình đọc; mọi ảnh là blob:; mỗi ảnh tải đúng MỘT lần (ảnh trùng không tải lại)', async () => {
      await readerOpen(page)
      eq(await page.locator('.book-stage').getByText('Trang một chỉ có chữ.').count(), 0, 'chữ của truyện không được hiển thị trong sách')
      eq(await storageGets(backend).length, 6, 'số lượt tải ảnh (6 ảnh duy nhất, img1 xuất hiện 2 lần)')
      eq(await storageGets(backend, 'img1.png').length, 1, 'ảnh trùng phải chỉ tải một lần')
      const calls = issueCalls(backend)
      ok(calls.length <= 2, `xin URL theo lô, không gọi riêng từng ảnh: ${calls.length} lượt`)
      eq([...new Set(calls.flatMap((c) => c.body.paths))].sort(), Object.keys(STORY.images).sort(), 'các đường dẫn đã xin URL')
      eq((await blobs(page)).created.length, 6, 'mỗi ảnh đúng một blob: URL')
      eq(await page.locator('iframe, embed, object').count(), 0, 'không có PDF viewer')
    })
    await t.step('Lật qua mọi trang: ảnh hiện ngay từ blob:, KHÔNG có thêm yêu cầu tải ảnh/URL ký nào', async () => {
      const getsBefore = storageGets(backend).length
      const issueBefore = issueCalls(backend).length
      // Sách chỉ hiển thị ảnh, mỗi ảnh một trang: [img1] [img2] [img3] [img1] [img4] [img5] [img6] (trang chỉ chữ/chữ không hiện)
      const srcs = [...(await currentSrcs(page))]
      eq(srcs.length, 1, 'trang hiển thị 1 có đúng 1 ảnh')
      for (let i = 1; i < 7; i++) {
        await goNext(page, i)
        const here = await currentSrcs(page)
        eq(here.length, 1, `trang hiển thị ${i + 1} có đúng 1 ảnh (mỗi ảnh một trang)`)
        srcs.push(...here)
      }
      await readerLoaded(page)
      eq(srcs.length, 7, 'tổng số ảnh đã thấy (img1 xuất hiện hai lần)')
      ok(srcs.every((s) => s?.startsWith('blob:')), `ảnh phải đến từ blob: ${srcs}`)
      eq(storageGets(backend).length, getsBefore, 'lật trang không được tải lại ảnh')
      eq(issueCalls(backend).length, issueBefore, 'lật trang không được xin URL ký mới')
    })
    await t.step('Rời truyện (về Thư viện): mọi blob: URL đã tạo đều được thu hồi', async () => {
      await page.getByRole('link', { name: 'Thư viện', exact: true }).first().click()
      await page.waitForURL(`${APP}/library`)
      const b = await blobsSettled(page)
      eq(b.created.length, 6, 'đã tạo 6 blob')
      eq([...b.revoked].sort(), [...b.created].sort(), 'mọi blob: URL phải được thu hồi khi rời truyện')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Đường dự phòng: Image() khi fetch bị chặn CORS ─────────────────────────
  t.section('B. fetch bị CORS chặn → đường dự phòng Image() + decode (không coi là ảnh hỏng)')
  {
    const backend = seeded()
    backend.faults.signedDownload = { noCors: true } // phản hồi không có header CORS: fetch lỗi, <img> vẫn tải được
    const { ctx, page } = await openKid(backend, 'B', [/CORS/, /net::ERR_FAILED/])
    await t.step('Truyện vẫn mở được và đọc được; ảnh dùng URL ký trực tiếp (không blob), không có thông báo lỗi', async () => {
      await page.goto(`${APP}/story/${STORY.id}`)
      await readerOpen(page, 20000)
      eq(await page.getByText('Chưa tải đủ hình cho truyện').count(), 0, 'không được báo lỗi khi đường dự phòng chạy được')
      const srcs = []
      for (const i of [1, 2]) {
        await goNext(page, i)
        srcs.push(...(await currentSrcs(page)))
      }
      ok(srcs.length === 2 && srcs.every((s) => s?.startsWith('https://mock-project.supabase.test/storage/')), `ảnh phải là URL ký trực tiếp: ${srcs}`)
      eq((await blobs(page)).created.length, 0, 'đường dự phòng không tạo blob')
    })
    await t.step('Đường dự phòng đã tải đủ cả 6 ảnh (không bỏ sót ảnh nào)', async () => {
      const paths = new Set(storageGets(backend).map((r) => r.path.split('/').pop()))
      eq([...paths].sort(), Object.keys(STORY.images).map((p) => p.split('/').pop()).sort(), 'ảnh đã được yêu cầu')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Lỗi: không cho đọc, thử lại ─────────────────────────
  t.section('C. Còn ảnh lỗi → không cho đọc; thử tải lại; quay về thư viện')
  {
    const backend = seeded()
    backend.faults.signedDownload = { status: 404, match: 'img3.png' } // 404 = không thử lại tự động → báo lỗi nhanh
    const { ctx, page } = await openKid(backend, 'C')
    await t.step('Ảnh lỗi: báo số trang chưa xong, KHÔNG cho đọc; có nút thử lại và về thư viện', async () => {
      await page.goto(`${APP}/story/${STORY.id}`)
      const alert = page.getByRole('alert')
      await alert.waitFor({ timeout: 20000 })
      ok(/Chưa tải đủ hình cho truyện/.test(await alert.textContent()), 'tiêu đề lỗi')
      ok(/Còn 1 trang chưa tải xong \(1 hình bị lỗi\)/.test(await alert.textContent()), `thông báo số trang chưa xong: ${await alert.textContent()}`)
      eq((await progressText(page)).trim(), '3/4 trang', 'trang 3 chưa hoàn tất, ba trang còn lại đã xong')
      eq(await page.locator(READY).count(), 0, 'không được cho đọc khi còn ảnh lỗi')
      eq(await page.getByRole('button', { name: 'Trang tiếp theo' }).count(), 0, 'không có nút lật trang')
      await page.getByRole('button', { name: 'Thử tải lại các hình lỗi' }).waitFor()
      await page.getByRole('link', { name: 'Về thư viện' }).waitFor()
    })
    await t.step('Thử lại khi lỗi vẫn còn: chỉ ảnh lỗi được tải lại, vẫn không cho đọc', async () => {
      await page.getByRole('button', { name: 'Thử tải lại các hình lỗi' }).click()
      await page.getByRole('alert').waitFor()
      await sleep(500)
      eq(storageGets(backend, 'img3.png').length, 2, 'img3 được thử lại đúng một lần')
      for (const n of [1, 2, 4, 5, 6]) eq(storageGets(backend, `img${n}.png`).length, 1, `img${n} không được tải lại`)
      eq(await page.locator(READY).count(), 0, 'vẫn chưa được đọc')
    })
    await t.step('Hết lỗi → thử lại thành công → vào trình đọc; ảnh khác không bị tải lại', async () => {
      backend.faults.signedDownload = null
      await page.getByRole('button', { name: 'Thử tải lại các hình lỗi' }).click()
      await readerOpen(page, 15000)
      eq(storageGets(backend, 'img3.png').length, 3, 'img3 tải lại lần cuối thành công')
      for (const n of [1, 2, 4, 5, 6]) eq(storageGets(backend, `img${n}.png`).length, 1, `img${n} không được tải lại`)
    })
    await ctx.close()

    const second = await openKid(seededWithFault(), 'C2')
    await t.step('Khi lỗi, "Về thư viện" đưa bé về thư viện', async () => {
      await second.page.goto(`${APP}/story/${STORY.id}`)
      await second.page.getByRole('alert').waitFor({ timeout: 20000 })
      await second.page.getByRole('link', { name: 'Về thư viện' }).click()
      await second.page.waitForURL(`${APP}/library`)
    })
    await second.ctx.close()
  }

  // ───────────────────────── D. Hủy khi rời đi ─────────────────────────
  t.section('D. Rời truyện khi đang tải → hủy, không tải thêm')
  {
    const many = { ...STORY, id: 'truyen-nhieu-hinh', pages: [[txt('Nhiều hình.'), ...Array.from({ length: 10 }, (_, i) => img(i + 1))]], images: imagesOf(10) }
    const backend = seeded(many)
    backend.faults.signedDownload = { delayMs: 6000 } // đủ lâu để máy chậm vẫn kịp rời trước khi đợt ảnh thứ hai bắt đầu
    const { ctx, page } = await openKid(backend, 'D')
    await t.step('Rời khi mới tải một phần: không có thêm yêu cầu ảnh nào sau đó; không còn blob: nào chưa thu hồi', async () => {
      await page.goto(`${APP}/story/${many.id}`)
      await page.getByTestId('preload-progress').waitFor()
      const start = Date.now()
      while (storageGets(backend).length < 4 && Date.now() - start < 10000) await sleep(50)
      const started = storageGets(backend).length
      ok(started >= 1 && started <= 4, `chỉ tối đa 4 ảnh được tải đồng thời (đang là ${started})`)
      await page.getByRole('link', { name: 'Về thư viện' }).click()
      await page.waitForURL(`${APP}/library`)
      await sleep(7000) // quá thời gian trễ của các ảnh đang chờ: nếu không hủy thì ảnh kế tiếp sẽ được xin
      eq(storageGets(backend).length, started, 'sau khi rời không được xin thêm ảnh')
      const b = await blobsSettled(page)
      eq([...b.revoked].sort(), [...b.created].sort(), 'không còn blob: nào chưa thu hồi')
    })
    await ctx.close()
  }

  // ───────────────────────── D2. URL ký hết hạn ─────────────────────────
  t.section('D2. URL ký bị từ chối (hết hạn) → xin URL mới rồi tải lại, không báo lỗi')
  {
    const backend = seeded()
    backend.faults.signedDownload = { status: 403, times: 2 } // hai yêu cầu đầu tiên bị từ chối như URL hết hạn
    const { ctx, page } = await openKid(backend, 'D2')
    await t.step('403 → xin URL mới cho đúng các ảnh đó; bé vẫn đọc được và không thấy lỗi', async () => {
      backend.clearCalls()
      await page.goto(`${APP}/story/${STORY.id}`)
      await readerOpen(page, 20000)
      eq(await page.getByText('Chưa tải đủ hình cho truyện').count(), 0, 'không được báo lỗi')
      const asked = issueCalls(backend).flatMap((c) => c.body.paths)
      ok(asked.length > 6, `phải có xin URL lại sau khi bị từ chối: ${asked.length} đường dẫn được xin`)
      eq((await blobs(page)).created.length, 6, 'cuối cùng cả 6 ảnh đều có blob')
    })
    await ctx.close()
  }

  // ───────────────────────── E. Truyện chỉ có chữ ─────────────────────────
  t.section('E. Truyện chỉ có chữ qua cổng ngay, không tải ảnh')
  {
    const backend = seeded({ id: 'chi-co-chu', title: 'Truyện chỉ có chữ', pages: [[txt('Trang chữ một.')], [txt('Trang chữ hai.')]], images: {} })
    const { ctx, page } = await openKid(backend, 'E')
    await t.step('Đọc được ngay; không hiện màn chờ; không xin URL ảnh nào', async () => {
      backend.clearCalls()
      await page.goto(`${APP}/story/chi-co-chu`)
      await page.getByText('Trang chữ một.').waitFor()
      eq(await page.evaluate(() => window.__sawPreload), false, 'màn chờ không được hiện với truyện không có ảnh')
      eq(issueCalls(backend).length, 0, 'không có ảnh để xin URL')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Preview Editor của admin giữ nguyên ─────────────────────────
  t.section('F. Admin Preview: giữ nguyên đường tải ảnh cũ (không qua preload)')
  {
    // trang đầu phải có ảnh vì editor mở ở trang 1
    const backend = seeded({ pages: [[txt('Trang đầu có hình.'), img(1)]], images: imagesOf(1) })
    const { ctx, page } = await openKid(backend, 'F')
    await t.step('Admin mở Preview Editor: ảnh qua URL ký của admin, không blob:, không có màn chờ', async () => {
      // phiên của bé và phiên admin dùng chung context nhưng khác lưu trữ; đăng nhập admin trong cùng context là hợp lệ cho phép thử này
      await page.goto(`${APP}/admin/login`)
      await page.getByLabel('Email').fill(ADMIN.email)
      await page.getByLabel('Mật khẩu').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
      await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
      await page.goto(`${APP}/admin/stories/${STORY.id}/preview`)
      await page.waitForFunction(() => [...document.images].some((i) => i.src.includes('token=admin') && i.complete && i.naturalWidth > 0), null, { timeout: 20000 })
      const srcs = await page.evaluate(() => [...document.images].map((i) => i.src).filter((s) => s.includes('/story-images/')))
      ok(srcs.length > 0 && srcs.every((s) => s.includes('token=admin') && !s.startsWith('blob:')), `ảnh editor phải dùng URL ký admin: ${srcs}`)
      eq(await page.getByTestId('preload-progress').count(), 0, 'Preview Editor không có màn chờ preload')
      eq((await blobs(page)).created.length, 0, 'Preview Editor không tạo blob: nào')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
const passed = t.finish()
process.exit(passed ? 0 : 1)

function seededWithFault() {
  const backend = seeded()
  backend.faults.signedDownload = { status: 404, match: 'img3.png' }
  return backend
}
