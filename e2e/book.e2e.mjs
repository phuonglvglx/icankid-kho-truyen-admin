// KIỂM THỬ TRÌNH DUYỆT cho sách lật 3D của trình đọc (Giai đoạn 2), chế độ Supabase với backend GIẢ LẬP, React 19 + StrictMode (bản dev).
// Chứng minh HÀNH VI: nút Trước/Sau + phím, vuốt chuột/cảm ứng (nhanh, chậm, ngắn, dọc, chéo), chạm/click KHÔNG lật, cuộn dọc trong trang dài,
// vuốt ngang trên trang có vùng cuộn, đổi cỡ giữ nguyên trang, giảm chuyển động, không tràn ngang, cửa sổ nội dung ±2, a11y (aria-hidden/inert),
// StoryEnd + chỉ số trang, tải lười chunk sách, Admin Preview không đổi.
// KHÔNG thay thế việc thử trên thiết bị thật (Safari iOS, Android Chrome, cảm ứng thật). Chạy: node e2e/book.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { makePng } from './lib/bookStory.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5185
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Sách lật 3D của trình đọc (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Ảnh PNG thật 3:4 (dọc). Sách của bé CHỈ hiển thị ảnh nên truyện thử có 8 trang ảnh 3:4 (mỗi trang một ảnh + chữ chỉ dùng cho giọng đọc);
// phần cuộn dọc trong trang dài chỉ còn ở truyện KHÔNG có ảnh nào (giữ trang chữ), nên có truyện toàn chữ riêng (TEXT_STORY) cho mục C.
const PNG = makePng(600, 800)
const N = 8
const LONG_INDEX = 2 // trang thứ 3 rất dài → có cuộn dọc
const longText = Array.from({ length: 60 }, (_, i) => `Đoạn dài số ${i + 1}: chú thỏ nhỏ chạy qua cánh đồng xanh bên bờ suối.`)
const STORY = {
  id: 'truyen-sach',
  title: 'Truyện thử sách lật',
  pages: Array.from({ length: N }, (_, i) => [{ type: 'image', path: 'uploads/a.png', alt: `Ảnh trang ${i + 1}` }, { type: 'text', content: `Nội dung trang ${i + 1}.` }]),
  images: { 'uploads/a.png': { type: 'image/png', body: PNG, width: 600, height: 800 } },
}
// Truyện KHÔNG có ảnh nào: giữ trang chữ (trang thứ 3 rất dài → có cuộn dọc).
const TEXT_STORY = {
  id: 'truyen-chu',
  title: 'Truyện thử trang chữ',
  pages: Array.from({ length: N }, (_, i) =>
    i === LONG_INDEX ? longText.map((content) => ({ type: 'text', content })) : [{ type: 'text', content: `Nội dung trang ${i + 1}.` }],
  ),
  images: {},
}

const PHONE = { width: 390, height: 844 }
// Reader hiện HAI trang từ 700×480 trở lên (book/spread.ts; kiểm riêng ở book-spread.e2e.mjs). Bộ này kiểm chế độ MỘT trang nên mọi khung nhìn "lớn" ở đây hẹp hơn ngưỡng đó.
const DESKTOP = { width: 690, height: 800 }

/** Mở trình đọc ở viewport/tuỳ chọn cho trước. Trả về page, ctx và danh sách request module BookViewer. */
async function openReader(tag, { viewport = DESKTOP, touch = false, reducedMotion = 'no-preference', story = STORY } = {}) {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, reducedMotion })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  const page = await ctx.newPage()
  const chunkRequests = []
  page.on('request', (r) => {
    if (/BookViewer/.test(r.url())) chunkRequests.push(r.url())
  })
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/])
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  return { ctx, page, backend, chunkRequests }
}

const gotoStory = async (page, story = STORY) => {
  await page.goto(`${APP}/story/${story.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
}
const indicator = async (page) => {
  const text = (await page.getByText(/^Trang \d+\/\d+$/).first().textContent()).trim()
  return Number(text.match(/^Trang (\d+)\//)[1]) - 1
}
const frameAttr = (page, name) => page.locator('.book-frame').getAttribute(name)
/** Các trang đang được hiển thị (display ≠ none) — khi đã nghỉ phải đúng MỘT trang. */
const visiblePages = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage)))
/** Chờ sách nghỉ ở đúng trang idx: chỉ số trang, thư viện và trang hiển thị đều khớp. */
const settled = async (page, idx, timeout = 4000) => {
  await page.waitForFunction(
    (i) => {
      const f = document.querySelector('.book-frame')
      const shown = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
      return f && Number(f.dataset.bookPageIndex) === i && shown.length === 1 && shown[0] === i && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === i)
    },
    idx,
    { timeout },
  )
}
const expectAt = async (page, idx, msg) => {
  await settled(page, idx).catch(async () => {
    throw new Error(`${msg}: mong đợi trang ${idx}, chỉ số=${await indicator(page)}, thư viện=${await frameAttr(page, 'data-book-lib-page')}, hiển thị=${await visiblePages(page)}`)
  })
  eq(await indicator(page), idx, `${msg} (chỉ số trang)`)
}
const next = (page) => page.getByRole('button', { name: 'Trang tiếp theo' })
const prev = (page) => page.getByRole('button', { name: 'Trang trước' })
const goForward = async (page, n) => {
  const start = await indicator(page)
  for (let i = 1; i <= n; i++) {
    await next(page).click()
    await settled(page, start + i)
  }
}
const goBackToStart = async (page) => {
  while ((await indicator(page)) > 0) {
    const i = await indicator(page)
    await prev(page).click()
    await settled(page, i - 1)
  }
}
const frameBox = async (page) => {
  const b = await page.locator('.book-frame').boundingBox()
  return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 }
}

/** Vuốt chuột: start→(dx,dy) trong `steps` bước, mỗi bước chờ `delay` ms. */
async function mouseDrag(page, dx, dy, { steps = 6, delay = 8, fromX, fromY } = {}) {
  const b = await frameBox(page)
  const x0 = fromX ?? b.cx
  const y0 = fromY ?? b.cy
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(x0 + (dx * i) / steps, y0 + (dy * i) / steps)
    if (delay) await sleep(delay)
  }
  await page.mouse.up()
}

/** Cảm ứng thật qua CDP (Input.dispatchTouchEvent). */
async function touchDrag(cdp, x0, y0, dx, dy, { steps = 8, delay = 10 } = {}) {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] })
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + (dx * i) / steps, y: y0 + (dy * i) / steps }] })
    if (delay) await sleep(delay)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
const touchTap = async (cdp, x, y) => {
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await sleep(40)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}
// Vùng cuộn thật của trang đang xem: trang chữ có vùng chữ cuộn riêng (ScrollableText, data-reader-scroll); trang khác cuộn ngay trong .book-page__scroll.
const scrollerOfCurrent = "(document.querySelector('.book-page:not([aria-hidden]) [data-reader-scroll]') ?? document.querySelector('.book-page:not([aria-hidden]) .book-page__scroll'))"
const scrollTopOfCurrent = (page) => page.evaluate(`${scrollerOfCurrent}.scrollTop`)
const overflowX = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, document.body.scrollWidth - document.documentElement.clientWidth))

try {
  // ───────────────────────── A. Desktop: cấu trúc, điều khiển, a11y, cửa sổ nội dung ─────────────────────────
  t.section('A. Desktop 1280×800: cấu trúc, nút Trước/Sau, phím, rapid, a11y, cửa sổ ±2, tải lười')
  {
    const { ctx, page, chunkRequests } = await openReader('A')
    await t.step('Tải lười: chưa mở truyện thì chưa tải chunk sách; mở truyện mới tải', async () => {
      eq(chunkRequests.length, 0, 'chunk BookViewer đã bị tải ở Thư viện')
      await gotoStory(page)
      ok(chunkRequests.length >= 1, 'mở truyện phải tải chunk BookViewer')
    })
    await t.step('Khung 3:4, chế độ MỘT trang (chỉ 1 trang hiển thị), bắt đầu ở trang 1/8, không có iframe/PDF viewer', async () => {
      const b = await frameBox(page)
      ok(Math.abs(b.height / b.width - 4 / 3) < 0.02, `tỉ lệ khung ${b.width}x${b.height}`)
      ok(b.width < 1280 / 1.5, `chế độ một trang: khung không được rộng gấp đôi (${b.width})`)
      eq(await visiblePages(page), [0], 'trang hiển thị')
      eq(await indicator(page), 0, 'chỉ số')
      await page.waitForFunction(() => document.querySelector('.book-page:not([aria-hidden]) img')?.complete === true, null, { timeout: 10000 })
      eq(await page.locator('.book-stage').getByText('Nội dung trang 1.').count(), 0, 'chữ của truyện không được hiển thị trong sách')
      eq(await page.locator('iframe, embed, object').count(), 0, 'không có PDF viewer')
      eq(await frameAttr(page, 'data-book-reduced-motion'), 'false', 'reduced motion mặc định')
    })
    await t.step('Cửa sổ nội dung: chỉ trang hiện tại ±2 có nội dung thật, các trang khác là khung rỗng giữ cấu trúc', async () => {
      const real = (p) => p.evaluate(() => [...document.querySelectorAll('.book-page')].filter((e) => e.querySelector('[data-book-scroll]')).map((e) => Number(e.dataset.bookPage)))
      eq(await page.locator('.book-page').count(), N, 'đủ 8 khung trang')
      eq(await real(page), [0, 1, 2], 'ở trang 1: nội dung thật ở 0..2')
      await goForward(page, 4)
      eq(await real(page), [2, 3, 4, 5, 6], 'ở trang 5: nội dung thật ở 2..6')
      eq(await page.locator('.book-page').count(), N, 'vẫn đủ 8 khung trang')
      await goBackToStart(page)
      eq(await real(page), [0, 1, 2], 'quay về trang 1')
    })
    await t.step('A11y: chỉ trang hiện tại truy cập được (trang khác aria-hidden + inert); có vùng đọc có tên; thông báo "Trang X trên N"', async () => {
      const info = await page.evaluate(() =>
        [...document.querySelectorAll('.book-page')].map((e) => ({ i: Number(e.dataset.bookPage), hidden: e.getAttribute('aria-hidden'), inert: e.inert })),
      )
      eq(info.filter((p) => p.hidden !== 'true' && !p.inert).map((p) => p.i), [0], 'chỉ trang 0 tương tác được')
      ok(info.filter((p) => p.i !== 0).every((p) => p.hidden === 'true' && p.inert), 'trang khác phải aria-hidden + inert')
      eq(await page.getByRole('region', { name: /Nội dung trang/ }).count(), 1, 'đúng một vùng nội dung trong cây trợ năng')
      eq(await page.getByRole('status').filter({ hasText: 'Trang 1 trên 8' }).count(), 1, 'thông báo trang cho trình đọc màn hình')
      eq(await page.getByRole('group', { name: 'Sách truyện' }).count(), 1, 'nhóm sách')
    })
    await t.step('Nút Sau/Trước: lật theo hiệu ứng ~600 ms, chỉ số trang khớp thư viện; Trước bị khóa ở trang 1', async () => {
      ok(await prev(page).isDisabled(), 'Trước phải khóa ở trang 1')
      const ms = await page.evaluate(async () => {
        // Đo từ lúc bấm tới lúc chỉ còn MỘT trang hiển thị (trang mới) sau khi đã thấy 2 trang cùng hiện (đang lật).
        const shown = () => [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
        const t0 = performance.now()
        ;[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Trang tiếp theo').click()
        let sawTwo = false
        while (performance.now() - t0 < 3000) {
          await new Promise((r) => requestAnimationFrame(r))
          const s = shown()
          if (s.length > 1) sawTwo = true
          if (sawTwo && s.length === 1 && s[0] === 1) break
        }
        return sawTwo ? performance.now() - t0 : -1
      })
      ok(ms >= 450 && ms <= 1500, `thời gian lật phải ~600 ms, đo được ${Math.round(ms)} ms`)
      await expectAt(page, 1, 'sau Sau')
      await prev(page).click()
      await expectAt(page, 0, 'sau Trước')
    })
    await t.step('Phím ←/→ lật trang; giữ nguyên ở biên', async () => {
      await page.keyboard.press('ArrowLeft')
      await expectAt(page, 0, 'ArrowLeft ở trang 1 không đổi')
      await page.keyboard.press('ArrowRight')
      await expectAt(page, 1, 'ArrowRight')
      await page.keyboard.press('ArrowLeft')
      await expectAt(page, 0, 'ArrowLeft')
    })
    await t.step('Bấm liên tiếp rất nhanh: không hỏng trạng thái, không mất lượt bấm hợp lệ (5 lần Sau → trang 6)', async () => {
      await page.evaluate(async () => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Trang tiếp theo')
        for (let i = 0; i < 5; i++) {
          btn.click()
          await new Promise((r) => setTimeout(r, 25))
        }
      })
      await expectAt(page, 5, '5 lần Sau liên tiếp')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowLeft')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
      await expectAt(page, 3, '← ← → ← liên tiếp (5→3→4→3 → còn 3... tính: 5-1-1+1-1)')
      // hai lượt bấm cùng một nhịp (gộp batch) → vẫn đúng +2
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Trang tiếp theo')
        btn.click()
        btn.click()
      })
      await expectAt(page, 5, '2 lần bấm cùng nhịp')
      await goBackToStart(page)
    })
    await t.step('Trang cuối: có StoryEnd + Trang N/N; Sau bị khóa; "Đọc lại" về trang 1', async () => {
      eq(await page.getByText('Hết truyện rồi!').count(), 0, 'StoryEnd không hiện ở trang đầu')
      await goForward(page, N - 1)
      await page.getByText('Hết truyện rồi!').waitFor()
      ok(await next(page).isDisabled(), 'Sau phải khóa ở trang cuối')
      await page.getByText(`Trang ${N}/${N}`).waitFor()
      await page.getByRole('button', { name: /Đọc lại/ }).click()
      await expectAt(page, 0, 'Đọc lại')
      eq(await page.getByText('Hết truyện rồi!').count(), 0, 'StoryEnd biến mất')
    })
    await t.step('Ảnh không kéo-thả được (dragstart bị chặn), ảnh không có draggable mặc định gây hủy chuỗi chuột', async () => {
      await goForward(page, 1)
      await page.locator('.book-page:not([aria-hidden]) img').first().waitFor()
      const prevented = await page.evaluate(() => {
        const img = document.querySelector('.book-page:not([aria-hidden]) img')
        const ev = new DragEvent('dragstart', { bubbles: true, cancelable: true })
        img.dispatchEvent(ev)
        return ev.defaultPrevented
      })
      ok(prevented, 'dragstart trên ảnh phải bị preventDefault')
      await goBackToStart(page)
    })
    await t.step('Không tràn ngang trong lúc lật (trang web và sách)', async () => {
      let max = 0
      const sampler = (async () => {
        for (let i = 0; i < 30; i++) {
          max = Math.max(max, await overflowX(page))
          await sleep(30)
        }
      })()
      await next(page).click()
      await sampler
      await expectAt(page, 1, 'sau lật')
      eq(max <= 0, true, `trang web bị tràn ngang ${max}px khi lật`)
      eq(await page.evaluate(() => document.querySelector('.book-stage').scrollLeft), 0, 'vùng sách không cuộn ngang')
      await goBackToStart(page)
    })
    await ctx.close()
  }

  // ───────────────────────── B. Desktop: vuốt bằng chuột ─────────────────────────
  t.section('B. Desktop: vuốt chuột (nhanh, chậm, ngắn, dọc, chéo), click không lật')
  {
    const { ctx, page } = await openReader('B')
    await gotoStory(page)
    await t.step('Vuốt trái nhanh → trang kế; vuốt phải nhanh → trang trước', async () => {
      await mouseDrag(page, -140, 0)
      await expectAt(page, 1, 'vuốt trái')
      await mouseDrag(page, 140, 0)
      await expectAt(page, 0, 'vuốt phải')
    })
    await t.step('Kéo CHẬM (≥ 48 px trong ~1 giây) vẫn lật khi nhả', async () => {
      await mouseDrag(page, -70, 0, { steps: 10, delay: 100 })
      await expectAt(page, 1, 'kéo chậm trái')
      await mouseDrag(page, 70, 0, { steps: 10, delay: 100 })
      await expectAt(page, 0, 'kéo chậm phải')
    })
    await t.step('Vuốt ngắn & chậm (30 px) KHÔNG lật; vuốt ngắn nhưng nhanh (30 px) có lật', async () => {
      await mouseDrag(page, -30, 0, { steps: 6, delay: 80 })
      await sleep(900)
      await expectAt(page, 0, 'ngắn + chậm')
      await mouseDrag(page, -30, 0, { steps: 3, delay: 0 })
      await expectAt(page, 1, 'ngắn + nhanh')
      await prev(page).click()
      await expectAt(page, 0, 'về trang 1')
    })
    await t.step('Click / chạm giữ nguyên chỗ / rung 5 px KHÔNG lật trang', async () => {
      const b = await frameBox(page)
      await page.mouse.click(b.cx, b.cy)
      await page.mouse.click(b.x + b.width - 10, b.y + b.height - 10) // góc phải dưới (nơi thư viện vốn lật khi click)
      await page.mouse.click(b.x + 10, b.y + b.height - 10) // góc trái dưới
      await mouseDrag(page, 5, 3, { steps: 2, delay: 0 })
      await sleep(900)
      await expectAt(page, 0, 'click/tap')
    })
    await t.step('Vuốt DỌC hoặc CHÉO nhiều hơn ngang KHÔNG lật', async () => {
      await mouseDrag(page, 4, -120, { steps: 6, delay: 5 })
      await mouseDrag(page, 70, 70, { steps: 6, delay: 5 })
      await mouseDrag(page, -60, 80, { steps: 6, delay: 5 })
      await sleep(900)
      await expectAt(page, 0, 'dọc/chéo')
    })
    await t.step('Vuốt ngang từ trong ảnh (kéo-thả ảnh mặc định bị chặn) vẫn lật bình thường', async () => {
      await goForward(page, 1)
      const imgBox = await page.locator('.book-page:not([aria-hidden]) img').first().boundingBox()
      await mouseDrag(page, -140, 0, { fromX: imgBox.x + imgBox.width / 2 + 40, fromY: imgBox.y + imgBox.height / 2 })
      await expectAt(page, 2, 'vuốt từ trong ảnh')
      await goBackToStart(page)
    })
    await ctx.close()
  }

  // ───────────────────────── C. Phone: cảm ứng thật, trang dài, cuộn ─────────────────────────
  t.section('C. Phone 390×844 (truyện không có ảnh → trang chữ): cảm ứng, chạm, cuộn dọc trang dài, vuốt ngang trên trang có vùng cuộn')
  {
    const { ctx, page } = await openReader('C', { viewport: PHONE, touch: true, story: TEXT_STORY })
    const cdp = await ctx.newCDPSession(page)
    await gotoStory(page, TEXT_STORY)
    await t.step('Khung 3:4 vừa màn hình điện thoại, một trang, không tràn ngang', async () => {
      const b = await frameBox(page)
      ok(Math.abs(b.height / b.width - 4 / 3) < 0.02, `tỉ lệ ${b.width}x${b.height}`)
      ok(b.width <= PHONE.width, `khung (${b.width}) rộng hơn màn hình`)
      eq(await visiblePages(page), [0], 'trang hiển thị')
      eq((await overflowX(page)) <= 0, true, 'trang web tràn ngang')
    })
    await t.step('Vuốt cảm ứng trái → trang kế, phải → trang trước', async () => {
      const b = await frameBox(page)
      await touchDrag(cdp, b.cx + 90, b.cy, -180, 0)
      await expectAt(page, 1, 'chạm vuốt trái')
      await touchDrag(cdp, b.cx - 90, b.cy, 180, 0)
      await expectAt(page, 0, 'chạm vuốt phải')
    })
    await t.step('Vuốt cảm ứng CHẬM (≥ 48 px) vẫn lật; chạm (tap) KHÔNG lật', async () => {
      const b = await frameBox(page)
      await touchDrag(cdp, b.cx + 40, b.cy, -80, 0, { steps: 12, delay: 90 })
      await expectAt(page, 1, 'vuốt cảm ứng chậm')
      await touchTap(cdp, b.cx, b.cy)
      await touchTap(cdp, b.x + b.width - 8, b.y + b.height - 8)
      await touchTap(cdp, b.x + 8, b.y + b.height - 8)
      await sleep(900)
      await expectAt(page, 1, 'tap')
      await prev(page).click()
      await expectAt(page, 0, 'về trang 1')
    })
    await t.step('Trang DÀI: vuốt dọc cuộn nội dung trong trang, KHÔNG lật', async () => {
      await goForward(page, LONG_INDEX)
      const sh = await page.evaluate(() => {
        const s = document.querySelector('.book-page:not([aria-hidden]) [data-reader-scroll]') ?? document.querySelector('.book-page:not([aria-hidden]) .book-page__scroll')
        return { scroll: s.scrollHeight, client: s.clientHeight }
      })
      ok(sh.scroll > sh.client * 2, `trang dài phải có vùng cuộn (${sh.scroll} > ${sh.client})`)
      const b = await frameBox(page)
      const before = await scrollTopOfCurrent(page)
      await touchDrag(cdp, b.cx, b.cy + 120, 0, -200, { steps: 10, delay: 16 })
      await sleep(600)
      const after = await scrollTopOfCurrent(page)
      ok(after > before + 40, `vuốt dọc phải cuộn nội dung trang (scrollTop ${before} → ${after})`)
      await expectAt(page, LONG_INDEX, 'vuốt dọc không lật')
      eq(await page.evaluate(() => window.scrollY), 0, 'trang web không bị cuộn theo')
    })
    await t.step('Trang dài (có vùng cuộn): vuốt NGANG vẫn lật; vùng cuộn không bị cuộn ngang', async () => {
      const b = await frameBox(page)
      const top = await scrollTopOfCurrent(page)
      await touchDrag(cdp, b.cx + 90, b.cy, -180, 4)
      await expectAt(page, LONG_INDEX + 1, 'vuốt ngang trên trang dài')
      await touchDrag(cdp, b.cx - 90, b.cy, 180, -4)
      await expectAt(page, LONG_INDEX, 'vuốt ngang ngược')
      ok((await scrollTopOfCurrent(page)) >= top - 1, 'vị trí cuộn dọc giữ nguyên')
      eq(await page.evaluate(`${scrollerOfCurrent}.scrollLeft`), 0, 'không cuộn ngang trong trang')
      eq((await overflowX(page)) <= 0, true, 'trang web tràn ngang')
    })
    await t.step('Vuốt chéo (nghiêng dọc) trên trang dài KHÔNG lật', async () => {
      const b = await frameBox(page)
      await touchDrag(cdp, b.cx + 20, b.cy + 100, -70, -90, { steps: 8, delay: 12 })
      await sleep(900)
      await expectAt(page, LONG_INDEX, 'vuốt chéo')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Đổi kích thước giữ trang ─────────────────────────
  t.section('D. Đổi kích thước/xoay màn hình giữ nguyên trang')
  {
    const { ctx, page } = await openReader('D')
    await gotoStory(page)
    await t.step('Thu nhỏ rồi mở rộng cửa sổ: dựng lại khung đúng cỡ, vẫn đúng trang 4/8, nội dung trang còn đó, trang đã lật vẫn lật tiếp được', async () => {
      await goForward(page, 3)
      const before = await frameBox(page)
      await page.setViewportSize({ width: 640, height: 560 })
      await page.waitForFunction((w) => Math.abs(document.querySelector('.book-frame')?.getBoundingClientRect().width - w) > 20, before.width, { timeout: 5000 })
      await page.waitForSelector('[data-book-ready="true"]')
      const small = await frameBox(page)
      ok(small.width < before.width, `khung phải nhỏ lại (${before.width} → ${small.width})`)
      ok(Math.abs(small.height / small.width - 4 / 3) < 0.02, 'vẫn 3:4')
      await expectAt(page, 3, 'sau thu nhỏ')
      await page.waitForFunction(() => document.querySelector('.book-page:not([aria-hidden]) img')?.complete === true, null, { timeout: 10000 })
      await page.setViewportSize({ width: 390, height: 844 }) // như điện thoại
      await page.waitForFunction((w) => Math.abs(document.querySelector('.book-frame')?.getBoundingClientRect().width - w) > 20, small.width, { timeout: 5000 })
      await page.waitForSelector('[data-book-ready="true"]')
      await expectAt(page, 3, 'sau xoay/đổi sang điện thoại')
      await next(page).click()
      await expectAt(page, 4, 'lật tiếp sau khi dựng lại')
      eq((await overflowX(page)) <= 0, true, 'tràn ngang sau đổi cỡ')
    })
    await t.step('Đổi cỡ ngay giữa lúc đang lật: không mất trang đích', async () => {
      await next(page).click()
      await page.setViewportSize({ width: 690, height: 700 })
      await page.waitForFunction(() => document.querySelector('[data-book-ready="true"]') !== null, null, { timeout: 5000 })
      await sleep(900)
      await settled(page, 5, 6000)
      eq(await indicator(page), 5, 'chỉ số sau đổi cỡ giữa lúc lật')
    })
    await ctx.close()
  }

  // ───────────────────────── E. Giảm chuyển động ─────────────────────────
  t.section('E. prefers-reduced-motion: reduce → không có hiệu ứng lật')
  {
    const { ctx, page } = await openReader('E', { reducedMotion: 'reduce' })
    await gotoStory(page)
    await t.step('Sách nhận biết reduce; bấm Sau chuyển trang tức thì (< 200 ms, không animation 600 ms)', async () => {
      eq(await frameAttr(page, 'data-book-reduced-motion'), 'true', 'cờ reduced motion')
      const ms = await page.evaluate(async () => {
        const f = document.querySelector('.book-frame')
        const t0 = performance.now()
        ;[...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Trang tiếp theo').click()
        while (Number(f.dataset.bookLibPage) !== 1 && performance.now() - t0 < 3000) await new Promise((r) => requestAnimationFrame(r))
        return performance.now() - t0
      })
      ok(ms < 250, `reduced motion phải chuyển tức thì, đo ${Math.round(ms)} ms`)
      await expectAt(page, 1, 'sau Sau (reduce)')
    })
    await t.step('Vuốt, phím và nhảy nhiều trang vẫn đúng khi giảm chuyển động', async () => {
      await mouseDrag(page, -140, 0)
      await expectAt(page, 2, 'vuốt (reduce)')
      await page.keyboard.press('ArrowLeft')
      await expectAt(page, 1, 'phím (reduce)')
      await goForward(page, 2)
      await goBackToStart(page)
    })
    await ctx.close()
  }

  // ───────────────────────── F. Admin Preview không đổi ─────────────────────────
  t.section('F. Admin Preview Editor không bị ảnh hưởng')
  {
    const { ctx, page } = await openReader('F')
    await t.step('Preview Editor hiển thị trang bằng StoryPage như cũ: không có sách lật, không tải chunk BookViewer', async () => {
      const chunks = []
      page.on('request', (r) => /BookViewer/.test(r.url()) && chunks.push(r.url()))
      await page.goto(`${APP}/admin/login`)
      await page.getByLabel('Email').fill(ADMIN.email)
      await page.getByLabel('Mật khẩu').fill(ADMIN.password)
      await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
      await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
      await page.goto(`${APP}/admin/stories/${STORY.id}/preview`)
      await page.getByText('Nội dung trang 1.').first().waitFor({ timeout: 20000 })
      eq(await page.locator('.book-frame, .book-stage, .stf__parent').count(), 0, 'Preview Editor không được có sách lật')
      eq(chunks.length, 0, 'Preview Editor không được tải chunk sách')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
const passed = t.finish()
process.exit(passed ? 0 : 1)
