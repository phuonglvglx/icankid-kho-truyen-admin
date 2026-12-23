// KIỂM THỬ TRÌNH DUYỆT cho trang truyện thích ứng tỷ lệ ảnh (Giai đoạn A), chế độ Supabase với backend GIẢ LẬP, React 19 + StrictMode (bản dev).
// Chứng minh bằng SỐ ĐO trong trình duyệt thật: trang chỉ có một ảnh (không chữ) → ảnh CHÍNH LÀ trang: khung sách theo tỷ lệ ảnh (ngang/dọc/vuông,
// trung vị khi gần nhau ≤ 3%), ảnh lấp đầy khung bằng object-fit: contain (không cắt, không méo), không nền giấy/viền/bo góc/padding; trang chữ,
// chữ + ảnh, nhiều ảnh, trống vẫn là giấy như cũ; truyện không có trang ảnh giữ 3:4; kích thước lấy từ ảnh đã decode (không tin số liệu DB sai);
// ma trận điện thoại dọc/ngang thấp/tablet/desktop; lật bằng nút/phím/vuốt, focus, pinch-zoom, giảm chuyển động, đổi cỡ giữ trang, preload
// (blob:) và đường dự phòng URL ký; Admin Preview không đổi.
// Truyện trộn dọc/ngang đổi khung theo từng trang (Giai đoạn B1): kiểm chi tiết ở book-flip-ratio.e2e.mjs; ở đây chỉ kiểm khung và ảnh đúng ở ba trang đầu.
// KHÔNG chứng minh: thiết bị thật (Safari iOS, Android Chrome, cảm ứng thật, pinch thật). Chạy: node e2e/book-aspect.e2e.mjs
import { buildStory, expectImagePage, imgs, measure, mouseSwipe, touchPoint, touchSwipe } from './lib/bookStory.mjs'
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5190
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Trang truyện thích ứng tỷ lệ ảnh (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// PNG thật, dựng truyện, đo hình học và cử chỉ vuốt: xem lib/bookStory.mjs.

const STORIES = {
  ngang: buildStory('ngang', imgs(4, 800, 450)), // 16:9
  doc: buildStory('doc', imgs(4, 450, 800)), // 9:16
  vuong: buildStory('vuong', imgs(3, 600, 600)), // 1:1
  ganNhau: buildStory('gan-nhau', [[{ img: [800, 600] }], [{ img: [780, 600] }], [{ img: [810, 600] }], [{ img: [800, 600] }]]), // 4:3 ± 2.5%
  // Mọi ảnh đều đi kèm chữ: sách chỉ hiển thị ảnh (chữ chỉ dùng cho giọng đọc), trang gốc chỉ chữ không hiển thị, trang gốc nhiều ảnh → mỗi ảnh một trang.
  chuAnh: buildStory('chu-anh', [[{ img: [800, 450] }, 'Chữ dưới ảnh.'], ['Chỉ có chữ.'], [{ img: [800, 450] }, 'Chú thích dưới ảnh.'], [{ img: [800, 450] }, 'Ảnh thứ hai.', { img: [800, 450] }, 'Ảnh thứ ba.']]),
  tronTrang: buildStory('tron-trang', [
    [{ img: [800, 450] }], // 0 ảnh
    [{ img: [800, 450] }], // 1 ảnh
    ['Trang chỉ có chữ, không hiển thị (chữ gắn vào ảnh liền trước để đọc).'], // 2 ẩn
    [{ img: [800, 450] }, 'Chú thích.'], // 3 ảnh (chữ chỉ để đọc)
    [{ img: [800, 450] }, { img: [800, 450] }], // 4–5 hai ảnh → mỗi ảnh một trang ảnh
    [], // 6 trống: ẩn
    ['   \n  ', { img: [800, 450] }, ''], // 7 ảnh (chữ chỉ có khoảng trắng)
    [{ img: [800, 450] }], // 8 ảnh
  ]),
  cucNgang: buildStory('cuc-ngang', imgs(3, 1500, 150)), // 10:1 → kẹp 2:1
  cucDoc: buildStory('cuc-doc', imgs(3, 150, 1500)), // 1:10 → kẹp 1:2
  tronHuong: buildStory('tron-huong', [[{ img: [800, 450] }], [{ img: [450, 800] }], [{ img: [800, 450] }], [{ img: [450, 800] }], [{ img: [800, 450] }]]),
  dbSai: buildStory('db-sai', imgs(3, 800, 450), { dbDims: [100, 100] }), // số liệu DB sai (1:1) nhưng ảnh thật 16:9
}

const VIEWPORTS = [
  { name: 'điện thoại dọc 390×844', width: 390, height: 844, touch: true },
  { name: 'điện thoại ngang thấp 844×390', width: 844, height: 390, touch: true },
  { name: 'tablet hẹp 690×1000 (một trang)', width: 690, height: 1000, touch: true },
  { name: 'cửa sổ hẹp 690×800 (một trang)', width: 690, height: 800, touch: false },
]
const DESKTOP = VIEWPORTS[3]
const PHONE = VIEWPORTS[0]

async function openStory(tag, story, { viewport = DESKTOP, reducedMotion = 'no-preference', faults, allow = [] } = {}) {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  if (faults) Object.assign(backend.faults, faults)
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: viewport.touch, isMobile: viewport.touch, reducedMotion })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/, ...allow])
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  await page.goto(`${APP}/story/${story.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(450) // chờ ResizeObserver (debounce 150 ms) và bố cục lắng
  return { ctx, page, backend }
}

const idx = (page) => page.locator('.book-frame').getAttribute('data-book-page-index').then(Number)
const settled = (page, i, timeout = 4000) =>
  page.waitForFunction(
    (target) => {
      const f = document.querySelector('.book-frame')
      const shown = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
      return f && Number(f.dataset.bookPageIndex) === target && shown.length === 1 && shown[0] === target && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === target)
    },
    i,
    { timeout },
  )
const stays = async (page, i, why) => {
  await sleep(950)
  eq(await idx(page), i, why)
}
const next = (page) => page.locator('[data-reader-action="next"]')
const goForward = async (page, n) => {
  const start = await idx(page)
  for (let i = 1; i <= n; i++) {
    await next(page).click()
    await settled(page, start + i)
  }
}

const RATIOS = { ngang: 16 / 9, doc: 9 / 16, vuong: 1 }

try {
  // ───────────────────────── A. Ma trận: ảnh ngang / dọc / vuông × bốn cỡ màn hình ─────────────────────────
  t.section('A. Ảnh ngang → khung ngang, ảnh dọc → khung dọc, ảnh vuông → khung vuông; ảnh = trang; trên 4 cỡ màn hình')
  for (const vp of VIEWPORTS) {
    for (const key of ['ngang', 'doc', 'vuong']) {
      const { ctx, page } = await openStory(`A-${key}-${vp.name}`, STORIES[key], { viewport: vp })
      await t.step(`${vp.name} · truyện ${key}: khung ${RATIOS[key].toFixed(2)}, ảnh lấp đầy trang (không giấy/viền/bo/padding), contain, ảnh preload`, async () => {
        const m = await expectImagePage(page, RATIOS[key], { label: `${key}@${vp.name}` })
        ok(m.frame.w >= 100 && m.frame.h >= 100, `khung quá nhỏ ${m.frame.w}x${m.frame.h}`)
        eq(m.img.natW / m.img.natH > 1, RATIOS[key] > 1, 'hướng ảnh gốc')
      })
      await t.step(`${vp.name} · truyện ${key}: trang kế vẫn đúng khung và ảnh (lật bằng nút), khung không đổi cỡ`, async () => {
        const before = await measure(page)
        await goForward(page, 1)
        const after = await expectImagePage(page, RATIOS[key], { label: `${key}@${vp.name} trang 2` })
        ok(Math.abs(after.frame.w - before.frame.w) <= 1 && Math.abs(after.frame.h - before.frame.h) <= 1, 'khung đổi cỡ khi lật')
      })
      await ctx.close()
    }
  }

  // ───────────────────────── B. Ảnh gần tỷ lệ nhau, số liệu DB sai, tỷ lệ cực đoan ─────────────────────────
  t.section('B. Dung sai 3% (trung vị), kích thước lấy từ ảnh đã decode, tỷ lệ cực đoan bị kẹp')
  {
    const { ctx, page } = await openStory('B-gan', STORIES.ganNhau)
    await t.step('Ảnh lệch ≤ 3% (780×600, 800×600, 810×600): khung = trung vị 4:3; mọi trang ảnh hiện đủ, dải trống ≤ 3%', async () => {
      for (let i = 0; i < 4; i++) {
        await expectImagePage(page, 4 / 3, { maxBars: 0.03, label: `gần nhau trang ${i + 1}` })
        if (i < 3) await goForward(page, 1)
      }
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('B-db', STORIES.dbSai)
    await t.step('Số liệu DB sai (100×100) nhưng ảnh thật 16:9: khung theo kích thước ảnh đã decode (16:9), không theo DB', async () => {
      await expectImagePage(page, 16 / 9, { label: 'DB sai' })
    })
    await ctx.close()
  }
  for (const [key, ratio, name] of [['cucNgang', 2, 'ngang 10:1 → kẹp 2:1'], ['cucDoc', 0.5, 'dọc 1:10 → kẹp 1:2']]) {
    const { ctx, page } = await openStory(`B-${key}`, STORIES[key])
    await t.step(`Tỷ lệ cực đoan ${name}: sách vẫn được dựng, khung đúng tỷ lệ đã kẹp, ảnh hiện đủ (contain, có dải trống), không méo`, async () => {
      const m = await measure(page)
      eq(m.kind, 'image', 'loại trang')
      ok(Math.abs(m.frame.w / m.frame.h / ratio - 1) < 0.02, `tỷ lệ khung ${(m.frame.w / m.frame.h).toFixed(3)} ≠ ${ratio}`)
      ok(m.frame.w >= 120, `khung rộng ${m.frame.w} < 120`)
      eq(m.img.fit, 'contain', 'object-fit')
      ok(m.img.fill > 0.1 && m.img.fill < 0.6, `dải trống phải lớn vì ảnh cực đoan (fill=${m.img.fill})`)
      ok(!m.hOverflow, 'tràn ngang')
      eq(m.page.border, '0px', 'viền')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Trang không phải trang ảnh giữ giao diện giấy ─────────────────────────
  t.section('C. Chữ, chữ + ảnh, nhiều ảnh, trống, chữ chỉ có khoảng trắng')
  {
    const { ctx, page } = await openStory('C-chu-anh', STORIES.chuAnh)
    await t.step('Truyện ảnh ngang + chữ + trang chỉ chữ: sách CHỈ có trang ảnh (4 trang gốc → 4 trang ảnh: trang chỉ chữ ẩn, trang nhiều ảnh tách mỗi ảnh một trang); khung 16:9 theo ảnh, không có chữ trong sách', async () => {
      eq(await page.locator('.book-page').count(), 4, '4 trang gốc → 4 trang ảnh')
      eq(await page.evaluate(() => [...document.querySelectorAll('.book-page')].map((e) => e.dataset.bookPageKind)), Array(4).fill('image'), 'loại trang')
      eq(await page.evaluate(() => document.querySelectorAll('.book-stage p, .book-stage [data-reader-layout]').length), 0, 'không có chữ/bố cục chữ trong sách')
      for (let i = 0; i < 4; i++) {
        await expectImagePage(page, 16 / 9, { label: `ảnh + chữ trang ${i + 1}` })
        if (i < 3) await goForward(page, 1)
      }
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('C-tron', STORIES.tronTrang)
    const expected = Array(7).fill('image')
    await t.step('Truyện trộn (ảnh / chữ / ảnh + chữ / hai ảnh / trống / khoảng trắng + ảnh): sách chỉ có 7 trang ảnh (trang chữ và trang trống ẩn); khung ngang 16:9', async () => {
      const kinds = await page.evaluate(() => [...document.querySelectorAll('.book-page')].map((e) => e.dataset.bookPageKind))
      eq(kinds, expected, 'loại của 7 trang hiển thị')
      const frame = await page.locator('.book-frame').boundingBox()
      ok(Math.abs(frame.width / frame.height - 16 / 9) < 0.03, `tỷ lệ ${frame.width / frame.height}`)
    })
    await t.step('Đi qua cả 7 trang: mọi trang là trang ảnh đúng hình học (không giấy/viền/padding, không chữ, không tràn ngang)', async () => {
      for (let i = 0; i < 7; i++) {
        await expectImagePage(page, 16 / 9, { label: `trộn trang ${i + 1}` })
        if (i < 6) await goForward(page, 1)
      }
      await page.getByText('Hết truyện rồi!').waitFor()
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('C-huong', STORIES.tronHuong)
    await t.step('Truyện trộn ngang/dọc: mỗi trang có khung riêng (Giai đoạn B1) — trang ngang 16:9, sang trang dọc khung đổi 9:16 và ảnh lấp đầy khung, không còn dải trống (chi tiết: book-flip-ratio.e2e.mjs)', async () => {
      await expectImagePage(page, 16 / 9, { label: 'trộn hướng trang 1 (ngang)' })
      await goForward(page, 1)
      const m = await expectImagePage(page, 9 / 16, { label: 'trộn hướng trang 2 (dọc)' })
      ok(Math.abs(m.img.natH / m.img.natW - 800 / 450) < 0.01, 'kích thước gốc của ảnh dọc')
      await goForward(page, 1)
      await expectImagePage(page, 16 / 9, { label: 'trộn hướng trang 3 (ngang)' })
    })
    await ctx.close()
  }

  // ───────────────────────── D. Tương tác: lật, bàn phím, focus, vuốt, pinch-zoom, reduced motion, đổi cỡ ─────────────────────────
  t.section('D. Giữ nguyên lật trang, bàn phím, focus, pinch-zoom, giảm chuyển động, đổi cỡ trên trang ảnh')
  {
    const { ctx, page } = await openStory('D-desktop', STORIES.ngang)
    await t.step('Nút Tiếp/Trước, phím ←/→, đủ 4 trang; chỉ báo "Trang X/N" và thông báo trợ năng đúng; trang không phải trang hiện tại là aria-hidden + inert', async () => {
      await goForward(page, 1)
      await page.keyboard.press('ArrowRight')
      await settled(page, 2)
      await page.keyboard.press('ArrowLeft')
      await settled(page, 1)
      await page.getByText('Trang 2/4').first().waitFor()
      eq(await page.locator('p[role="status"].sr-only').textContent().then((s) => s.trim()), 'Trang 2 trên 4', 'thông báo')
      const info = await page.evaluate(() => [...document.querySelectorAll('.book-page')].map((e) => ({ i: Number(e.dataset.bookPage), hidden: e.getAttribute('aria-hidden'), inert: e.inert })))
      eq(info.filter((p) => p.hidden !== 'true' && !p.inert).map((p) => p.i), [1], 'chỉ trang hiện tại tương tác được')
    })
    await t.step('Hiệu ứng lật trang vẫn chạy trên trang ảnh: thấy hai trang cùng hiện lúc lật, kéo dài khoảng 600 ms (không phải chuyển tức thì)', async () => {
      await page.keyboard.press('ArrowLeft')
      await settled(page, 0)
      const ms = await page.evaluate(async () => {
        const shown = () => [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
        const t0 = performance.now()
        document.querySelector('[data-reader-action="next"]').click()
        let sawTwo = false
        while (performance.now() - t0 < 3000) {
          await new Promise((r) => requestAnimationFrame(r))
          const s = shown()
          if (s.length > 1) sawTwo = true
          if (sawTwo && s.length === 1 && s[0] === 1) break
        }
        return sawTwo ? performance.now() - t0 : -1
      })
      ok(ms >= 450 && ms <= 1500, `thời gian lật trang ảnh phải ~600 ms, đo ${Math.round(ms)} ms (-1 = không thấy hiệu ứng)`)
      await settled(page, 1)
    })
    await t.step('Focus: vùng trang ảnh nhận focus bằng bàn phím (có vòng focus), phím mũi tên khi đang focus ở đó vẫn lật; "Đọc lại" trả focus về nút Tiếp', async () => {
      const region = page.locator('.book-page:not([aria-hidden]) [data-book-scroll]')
      await region.focus()
      eq(await page.evaluate(() => document.activeElement?.matches('.book-page:not([aria-hidden]) [data-book-scroll]')), true, 'focus ở vùng trang')
      const outline = await region.evaluate((el) => getComputedStyle(el).outlineStyle)
      ok(outline !== 'none', `vòng focus: ${outline}`)
      await page.keyboard.press('ArrowRight')
      await settled(page, 2)
      await goForward(page, 1)
      await page.getByText('Hết truyện rồi!').waitFor()
      await page.getByRole('button', { name: /Đọc lại/ }).click()
      await settled(page, 0)
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-reader-action') === 'next', null, { timeout: 3000 })
    })
    await t.step('Vuốt chuột trái/phải lật; click và chạm giữ nguyên chỗ trên ảnh KHÔNG lật', async () => {
      await mouseSwipe(page, -140)
      await settled(page, 1)
      await mouseSwipe(page, 140)
      await settled(page, 0)
      const b = await page.locator('.book-frame').boundingBox()
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
      await page.mouse.click(b.x + b.width - 8, b.y + b.height - 8)
      await stays(page, 0, 'click làm đổi trang')
    })
    await t.step('Đổi kích thước cửa sổ: khung giữ tỷ lệ 16:9, giữ nguyên trang đang xem, ảnh vẫn lấp đầy', async () => {
      await goForward(page, 2)
      const before = await page.locator('.book-frame').boundingBox()
      await page.setViewportSize({ width: 640, height: 560 })
      await page.waitForFunction((w) => Math.abs(document.querySelector('.book-frame')?.getBoundingClientRect().width - w) > 20, before.width, { timeout: 5000 })
      await page.waitForSelector('[data-book-ready="true"]')
      await settled(page, 2)
      const m = await expectImagePage(page, 16 / 9, { label: 'sau đổi cỡ' })
      ok(m.frame.w < before.width, 'khung phải nhỏ lại')
      await next(page).click()
      await settled(page, 3)
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('D-phone', STORIES.ngang, { viewport: PHONE })
    const cdp = await ctx.newCDPSession(page)
    await t.step('Điện thoại: vuốt cảm ứng trái/phải lật; chạm (tap) không lật', async () => {
      await touchSwipe(cdp, page, -180)
      await settled(page, 1)
      await touchSwipe(cdp, page, 180)
      await settled(page, 0)
      const b = await page.locator('.book-frame').boundingBox()
      await touchPoint(cdp, 'touchStart', [[b.x + b.width / 2, b.y + b.height / 2]])
      await sleep(40)
      await touchPoint(cdp, 'touchEnd', [])
      await stays(page, 0, 'tap làm đổi trang')
    })
    await t.step('Pinch-zoom: mọi phần tử tổ tiên của ảnh cho phép pinch-zoom; phóng to thì cờ data-book-zoomed bật và vuốt một ngón KHÔNG lật; về cỡ thường lật lại được', async () => {
      const chain = await page.evaluate(() => {
        const out = []
        for (let el = document.querySelector('.book-page:not([aria-hidden]) img'); el; el = el.parentElement) out.push([el.tagName, getComputedStyle(el).touchAction])
        return out
      })
      const bad = chain.filter(([, v]) => !(v === 'auto' || v === 'manipulation' || v.includes('pinch-zoom')))
      eq(bad, [], 'phần tử chặn pinch-zoom')
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
      await page.waitForFunction(() => document.querySelector('.book-frame')?.getAttribute('data-book-zoomed') === 'true', null, { timeout: 3000 })
      eq(await page.evaluate(() => getComputedStyle(document.querySelector('.book-page:not([aria-hidden]) [data-book-scroll]')).touchAction), 'auto', 'touch-action khi phóng to')
      const pt = await page.evaluate(() => {
        const r = document.querySelector('.book-frame').getBoundingClientRect()
        const v = window.visualViewport
        return { x: (r.left + r.width / 2 - v.offsetLeft) * v.scale, y: (r.top + r.height / 2 - v.offsetTop) * v.scale, vw: window.innerWidth, vh: window.innerHeight }
      })
      const sx = Math.min(Math.max(pt.x, 120), pt.vw - 120)
      const sy = Math.min(Math.max(pt.y, 120), pt.vh - 120)
      await touchPoint(cdp, 'touchStart', [[sx + 80, sy]])
      for (let i = 1; i <= 8; i++) {
        await touchPoint(cdp, 'touchMove', [[sx + 80 - i * 20, sy]])
        await sleep(10)
      }
      await touchPoint(cdp, 'touchEnd', [])
      await stays(page, 0, 'vuốt khi đang phóng to làm lật trang')
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
      await page.waitForFunction(() => !document.querySelector('.book-frame')?.hasAttribute('data-book-zoomed'), null, { timeout: 3000 })
      await page.waitForTimeout(300)
      await touchSwipe(cdp, page, -180)
      await settled(page, 1)
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('D-reduce', STORIES.doc, { reducedMotion: 'reduce' })
    await t.step('prefers-reduced-motion: reduce: chuyển trang tức thì (< 250 ms), ảnh vẫn đúng khung dọc', async () => {
      await expectImagePage(page, 9 / 16, { label: 'reduce trang 1' })
      const ms = await page.evaluate(async () => {
        const f = document.querySelector('.book-frame')
        const t0 = performance.now()
        document.querySelector('[data-reader-action="next"]').click()
        while (Number(f.dataset.bookLibPage) !== 1 && performance.now() - t0 < 3000) await new Promise((r) => requestAnimationFrame(r))
        return performance.now() - t0
      })
      ok(ms < 250, `reduce phải tức thì, đo ${Math.round(ms)} ms`)
      await settled(page, 1)
      await expectImagePage(page, 9 / 16, { label: 'reduce trang 2' })
    })
    await ctx.close()
  }

  // ───────────────────────── E. Preload / signed URL / Admin Preview ─────────────────────────
  t.section('E. Đường dự phòng URL ký (CORS chặn fetch) và Admin Preview')
  {
    const { ctx, page, backend } = await openStory('E-fallback', STORIES.ngang, { faults: { signedDownload: { noCors: true } }, allow: [/CORS/, /net::ERR_FAILED/] })
    await t.step('fetch bị CORS chặn → trang ảnh dùng URL ký trực tiếp (PreloadedImage), vẫn tải được và đúng khung/hình học, không có blob:', async () => {
      const m = await measure(page)
      eq(m.kind, 'image', 'loại trang')
      ok(m.img.src.startsWith('https://mock-project.supabase.test/storage/'), `src: ${m.img.src}`)
      ok(m.img.complete && m.img.natW > 0, 'ảnh phải tải xong')
      ok(Math.abs(m.frame.w / m.frame.h / (16 / 9) - 1) < 0.02, 'tỷ lệ khung')
      eq(m.img.fit, 'contain', 'object-fit')
      eq(m.page.border, '0px', 'viền')
      eq(m.corners, 4, 'bốn góc là ảnh')
      void backend
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('E-admin', STORIES.ngang)
    await t.step('Admin Preview Editor không đổi: không có sách lật, ảnh vẫn dùng StoryBlock (bo góc, max-h-[50vh]), không trang ảnh', async () => {
      await page.goto(`${APP}/admin/login`)
      await page.getByLabel('Email').fill(ADMIN.email)
      await page.getByLabel('Mật khẩu').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
      await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
      await page.goto(`${APP}/admin/stories/${STORIES.ngang.id}/preview`)
      await page.waitForFunction(() => [...document.images].some((i) => i.src.includes('/story-images/') && i.complete && i.naturalWidth > 0), null, { timeout: 20000 })
      eq(await page.locator('.book-frame, .book-stage, .book-page, .stf__parent').count(), 0, 'Preview Editor không được có sách lật')
      // Trang Preview còn có ảnh thu nhỏ ở danh sách trang: chỉ cần có ảnh nội dung dùng đúng lớp cũ của StoryBlock.
      const classes = await page.evaluate(() => [...document.images].filter((i) => i.src.includes('/story-images/')).map((i) => i.className))
      ok(classes.some((c) => /max-h-\[50vh\]/.test(c) && /rounded-3xl/.test(c)), `ảnh Preview phải giữ lớp cũ của StoryBlock: ${classes.join(' | ')}`)
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
