// KIỂM THỬ TRÌNH DUYỆT cho chế độ HAI TRANG (spread) của Reader, chế độ Supabase với backend GIẢ LẬP.
//
// Máy tính bảng/máy tính (khung nhìn rộng ≥ 700 px và cao ≥ 480 px) hiện HAI trang cạnh nhau như sách đang mở; điện thoại hiện MỘT trang (book/spread.ts).
//  A. Bảng thiết bị: 390×844 và 667×375 → 1 trang; 768×1024, 1024×768 và 1440×900 → 2 trang. Ảnh không méo/không cắt, hai trang cùng cỡ, trang trái bên trái trang phải,
//     không tràn ngang, thanh điều khiển nằm dưới sách và không che hình.
//  B. Lật cả spread (nút, phím mũi tên, vuốt): 1–2 → 3–4 → 5–6; Trước/Tiếp khóa đúng ở hai đầu; bộ đếm, tiến trình, thông báo "Trang X và Y trên N".
//  C. Số trang LẺ: spread cuối chỉ có trang lẻ cuối ở bên trái, bên phải trống — KHÔNG trang giả, KHÔNG lặp ảnh. Số trang CHẴN: spread cuối đủ hai trang.
//  D. Truyện ảnh hỗn hợp dọc/ngang: mọi ảnh trong spread đều không méo/không cắt (object-fit: contain), khung spread theo tỷ lệ trang trái.
//  E. Giọng đọc: "Nghe" đọc chữ của CẢ spread (trái rồi phải); lật spread / đổi chế độ / rời Reader → hủy giọng, không tự đọc spread mới. (Web Speech API GIẢ.)
//  F. Đổi kích thước/xoay: 2 trang ↔ 1 trang giữ đúng trang đang đọc (trang lẻ về trang trái của spread), kéo giãn liên tục không lỗi console, không tràn,
//     không để lại instance page-flip thừa (mỗi lúc chỉ một .book-frame / .stf__parent).
// Chạy: node e2e/book-spread.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { buildStory, mouseSwipe } from './lib/bookStory.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5195
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Reader hai trang / một trang (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const P = [600, 800] // dọc 3:4
const L = [850, 600] // ngang 1.417
const withText = (n, spec) => Array.from({ length: n }, (_, i) => [{ img: typeof spec === 'function' ? spec(i) : spec, alt: `Ảnh ${i + 1}` }, `Chữ trang ${i + 1}.`])
const EVEN = buildStory('truyen-chan', withText(6, P))
const ODD = buildStory('truyen-le', withText(7, P))
const MIXED = buildStory('truyen-hon-hop', withText(6, (i) => (i % 2 === 0 ? P : L)))
const LAND = buildStory('truyen-ngang', withText(6, L))

const VIEWS = [
  { name: '390×844 điện thoại dọc', w: 390, h: 844, touch: true, spread: false },
  { name: '667×375 điện thoại ngang', w: 667, h: 375, touch: true, spread: false },
  { name: '768×1024 tablet dọc', w: 768, h: 1024, touch: true, spread: true },
  { name: '1024×768 tablet ngang', w: 1024, h: 768, touch: true, spread: true },
  { name: '1440×900 desktop', w: 1440, h: 900, touch: false, spread: true },
]

/** speechSynthesis GIẢ: ghi lại speak()/cancel(); không phát tiếng. */
function installFakeSpeech() {
  const log = { calls: [], texts: [] }
  let queue = []
  class FakeUtterance {
    constructor(text) {
      this.text = text
      this.lang = ''
      this.voice = null
    }
  }
  const synth = {
    get speaking() {
      return queue.length > 0
    },
    pending: false,
    paused: false,
    speak(u) {
      log.calls.push('speak')
      log.texts.push(u.text)
      queue.push(u)
      setTimeout(() => queue.includes(u) && u.onstart?.({}), 0)
    },
    cancel() {
      log.calls.push('cancel')
      queue = []
    },
    pause() {},
    resume() {},
    getVoices: () => [{ lang: 'en-US', name: 'English giả', localService: true }],
    addEventListener() {},
    removeEventListener() {},
  }
  window.__speech = {
    log,
    count: (n) => log.calls.filter((c) => c === n).length,
    /** Kết thúc MỘT utterance đang đọc (onend → ứng dụng đọc đoạn kế). */
    endOne() {
      const u = queue.shift()
      u?.onend?.({})
    },
  }
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = FakeUtterance
}

async function openReader(story, view, tag) {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  const ctx = await browser.newContext({ viewport: { width: view.w, height: view.h }, hasTouch: view.touch, isMobile: view.touch })
  await ctx.addInitScript(installFakeSpeech)
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/])
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  await page.goto(`${APP}/story/${story.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await settle(page)
  return { ctx, page }
}
/** Chờ sách sẵn sàng rồi để bố cục lắng (ResizeObserver debounce 150 ms, đổi khung/chế độ). */
async function settle(page, ms = 500) {
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 15000 })
  await sleep(ms)
}
async function restAt(page, index) {
  await page.waitForFunction((i) => document.querySelector('.book-frame')?.getAttribute('data-book-rest-page') === String(i), index, { timeout: 8000 })
}

/** Các trang đang hiển thị (không aria-hidden), sắp theo vị trí ngang: chỉ số, hộp trang, ảnh vẽ thật. */
const visible = (page) =>
  page.evaluate(() => {
    const frames = document.querySelectorAll('.book-frame')
    const frame = frames[0]
    const f = frame.getBoundingClientRect()
    const pages = [...frame.querySelectorAll('.book-page:not([aria-hidden])')].map((el) => {
      const img = el.querySelector('img')
      const p = el.getBoundingClientRect()
      const r = img?.getBoundingClientRect()
      let drawn = null
      if (img && img.naturalWidth > 0) {
        const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
        drawn = { w: img.naturalWidth * k, h: img.naturalHeight * k, ratio: img.naturalWidth / img.naturalHeight }
      }
      return {
        index: Number(el.dataset.bookPage),
        page: { l: p.left, r: p.right, t: p.top, b: p.bottom, w: p.width, h: p.height },
        img: r ? { w: r.width, h: r.height, fit: getComputedStyle(img).objectFit, blob: img.src.startsWith('blob:') } : null,
        drawn,
      }
    })
    pages.sort((a, b) => a.page.l - b.page.l)
    const panel = document.querySelector('[data-testid="reader-controls"]').getBoundingClientRect()
    return {
      frames: frames.length,
      spread: frame.getAttribute('data-book-spread') === 'true',
      frame: { l: f.left, r: f.right, t: f.top, b: f.bottom, w: f.width, h: f.height },
      pages,
      panelTop: panel.top,
      vw: window.innerWidth,
      vh: window.innerHeight,
      hOverflow: document.documentElement.scrollWidth > window.innerWidth,
      vOverflow: document.documentElement.scrollHeight > window.innerHeight + 1,
      count: document.querySelector('.rd-count')?.textContent ?? '',
      status: [...document.querySelectorAll('p.sr-only[role="status"]')].map((e) => e.textContent.trim()).join('|'),
      progress: Number(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')),
      prevDisabled: document.querySelector('[data-reader-action="prev"]').getAttribute('aria-disabled') === 'true',
      nextDisabled: document.querySelector('[data-reader-action="next"]').getAttribute('aria-disabled') === 'true',
    }
  })
const indexes = (v) => v.pages.map((p) => p.index)
const next = (page) => page.locator('[data-reader-action="next"]').click()
const prev = (page) => page.locator('[data-reader-action="prev"]').click()
/** Bấm nút đang khóa (aria-disabled): Playwright không bấm được nút khóa nên gửi thẳng sự kiện click để kiểm tra phần xử lý tự bỏ qua ở hai đầu truyện. */
const nextWhenDisabled = (page) => page.locator('[data-reader-action="next"]').dispatchEvent('click')

/** Ảnh không méo (vẽ đúng tỷ lệ gốc), không cắt (nằm trọn trong trang), dùng object-fit: contain và là ảnh đã preload. */
const noDistort = (v, label) => {
  for (const p of v.pages) {
    ok(p.img !== null && p.img.fit === 'contain', `${label}: trang ${p.index + 1} phải dùng object-fit: contain`)
    ok(p.img.blob, `${label}: ảnh trang ${p.index + 1} phải là ảnh đã preload (blob:)`)
    ok(p.img.w <= p.page.w + 1 && p.img.h <= p.page.h + 1, `${label}: ảnh vượt trang ${p.index + 1}`)
    ok(Math.abs(p.drawn.w / p.drawn.h / p.drawn.ratio - 1) < 0.005, `${label}: ảnh trang ${p.index + 1} bị méo`)
    ok(p.drawn.w <= p.page.w + 1 && p.drawn.h <= p.page.h + 1, `${label}: ảnh trang ${p.index + 1} bị cắt`)
  }
}

try {
  // ═════════ A. Bảng thiết bị ═════════
  t.section('A. Số trang theo khung nhìn thật')
  for (const view of VIEWS) {
    await t.step(`${view.name}: ${view.spread ? '2 trang' : '1 trang'}, ảnh không méo/cắt, không tràn, thanh điều khiển dưới sách`, async () => {
      const { ctx, page } = await openReader(EVEN, view, view.name)
      const v = await visible(page)
      eq(v.frames, 1, 'chỉ một .book-frame')
      eq(v.spread, view.spread, 'chế độ spread')
      eq(indexes(v), view.spread ? [0, 1] : [0], 'các trang đang hiển thị (đúng thứ tự trái → phải)')
      noDistort(v, view.name)
      ok(!v.hOverflow, 'không tràn ngang')
      ok(!v.vOverflow, 'không cuộn dọc (sách + thanh điều khiển vừa khít khung nhìn)')
      ok(v.frame.l >= -0.5 && v.frame.r <= v.vw + 0.5, `khung nằm trong khung nhìn (${v.frame.l}…${v.frame.r}/${v.vw})`)
      ok(v.frame.b <= v.panelTop + 1, `thanh điều khiển không che sách (đáy sách ${v.frame.b} > đỉnh thanh ${v.panelTop})`)
      // Nút điều khiển: đủ lớn để chạm (≥ 44×44), nằm trọn trong khung nhìn, không chồng nhau, không che sách.
      const boxes = await page.evaluate(() =>
        ['[data-reader-action="prev"]', '[data-speech-primary]', '[data-reader-action="next"]'].map((sel) => {
          const r = document.querySelector(sel).getBoundingClientRect()
          return { sel, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }
        }),
      )
      for (const b of boxes) {
        ok(b.w >= 44 && b.h >= 44, `nút ${b.sel} nhỏ hơn 44×44 (${b.w.toFixed(0)}×${b.h.toFixed(0)})`)
        ok(b.l >= 0 && b.r <= v.vw && b.t >= v.frame.b - 1 && b.b <= v.vh + 0.5, `nút ${b.sel} ra ngoài khung nhìn hoặc đè lên sách`)
      }
      for (let i = 1; i < boxes.length; i++) ok(boxes[i - 1].r <= boxes[i].l + 0.5, `nút ${boxes[i - 1].sel} chồng nút ${boxes[i].sel}`)
      if (view.spread) {
        const [a, b] = v.pages
        ok(Math.abs(a.page.w - b.page.w) <= 1 && Math.abs(a.page.h - b.page.h) <= 1, 'hai trang cùng cỡ')
        ok(a.page.r <= b.page.l + 1, 'trang trái nằm bên trái trang phải, không chồng nhau')
        ok(Math.abs((a.page.l + b.page.r) / 2 - v.vw / 2) <= 3, 'spread căn giữa khung nhìn')
        eq(v.count, 'Trang 1–2/6', 'bộ đếm')
        eq(v.status, 'Trang 1 và 2 trên 6', 'thông báo cho trình đọc màn hình')
        eq(v.progress, 2, 'tiến trình = trang cuối đang xem')
      } else {
        eq(v.count, 'Trang 1/6', 'bộ đếm')
        eq(v.status, 'Trang 1 trên 6', 'thông báo cho trình đọc màn hình')
        eq(v.progress, 1, 'tiến trình')
      }
      await ctx.close()
    })
  }

  // ═════════ B. Lật spread ═════════
  t.section('B. Lật cả spread (nút, phím, vuốt)')
  await t.step('1440×900, 6 trang: 1–2 → 3–4 → 5–6, Tiếp khóa ở spread cuối, Trước khóa ở spread đầu', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'flip')
    let v = await visible(page)
    ok(v.prevDisabled && !v.nextDisabled, 'đầu truyện: Trước khóa, Tiếp mở')
    await next(page)
    await restAt(page, 2)
    v = await visible(page)
    eq(indexes(v), [2, 3], 'sau Tiếp: trang 3–4')
    eq(v.count, 'Trang 3–4/6', 'bộ đếm 3–4')
    eq(v.status, 'Trang 3 và 4 trên 6', 'thông báo 3–4')
    noDistort(v, '3–4')
    await next(page)
    await restAt(page, 4)
    v = await visible(page)
    eq(indexes(v), [4, 5], 'sau Tiếp lần 2: trang 5–6')
    ok(v.nextDisabled && !v.prevDisabled, 'cuối truyện: Tiếp khóa, Trước mở')
    eq(v.progress, 6, 'tiến trình 6/6')
    await nextWhenDisabled(page) // bị khóa: không đổi gì
    await sleep(300)
    eq(indexes(await visible(page)), [4, 5], 'Tiếp ở spread cuối không làm gì')
    await prev(page)
    await restAt(page, 2)
    eq(indexes(await visible(page)), [2, 3], 'Trước về 3–4')
    await prev(page)
    await restAt(page, 0)
    v = await visible(page)
    eq(indexes(v), [0, 1], 'Trước về 1–2')
    ok(v.prevDisabled, 'về đầu truyện: Trước khóa')
    eq(v.frames, 1, 'không để lại instance page-flip thừa')
    await ctx.close()
  })
  await t.step('phím ←/→ lật cả spread; vuốt chuột lật cả spread; bấm liên tiếp nhanh không mất lượt', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'keys')
    await page.keyboard.press('ArrowRight')
    await restAt(page, 2)
    eq(indexes(await visible(page)), [2, 3], 'ArrowRight → 3–4')
    await page.keyboard.press('ArrowLeft')
    await restAt(page, 0)
    eq(indexes(await visible(page)), [0, 1], 'ArrowLeft → 1–2')
    await mouseSwipe(page, -240)
    await restAt(page, 2)
    eq(indexes(await visible(page)), [2, 3], 'vuốt sang trái → 3–4')
    await mouseSwipe(page, 240)
    await restAt(page, 0)
    eq(indexes(await visible(page)), [0, 1], 'vuốt sang phải → 1–2')
    await next(page)
    await next(page)
    await nextWhenDisabled(page) // thừa: bị chặn ở spread cuối
    await restAt(page, 4)
    eq(indexes(await visible(page)), [4, 5], 'bấm Tiếp liên tiếp 3 lần → dừng đúng ở 5–6')
    await ctx.close()
  })

  // ═════════ C. Số trang lẻ / chẵn ═════════
  t.section('C. Trang lẻ cuối không có trang giả')
  await t.step('7 trang: spread cuối chỉ có trang 7 ở bên trái, bên phải trống; không lặp ảnh', async () => {
    const { ctx, page } = await openReader(ODD, VIEWS[4], 'odd')
    for (const target of [2, 4, 6]) {
      await next(page)
      await restAt(page, target)
    }
    const v = await visible(page)
    eq(indexes(v), [6], 'chỉ trang 7 hiển thị')
    eq(v.count, 'Trang 7/7', 'bộ đếm trang lẻ cuối')
    eq(v.status, 'Trang 7 trên 7', 'thông báo trang lẻ cuối')
    eq(v.progress, 7, 'tiến trình 7/7')
    ok(v.nextDisabled, 'Tiếp khóa ở trang lẻ cuối')
    ok(v.pages[0].page.r <= v.vw / 2 + 3, 'trang lẻ nằm bên TRÁI gáy sách (nửa phải trống)')
    const imgs = await page.evaluate(() => [...document.querySelectorAll('.book-frame .book-page:not([aria-hidden]) img')].map((i) => i.src))
    eq(imgs.length, 1, 'chỉ một ảnh trong spread cuối (không ảnh lặp/trang giả)')
    noDistort(v, 'trang lẻ cuối')
    await prev(page)
    await restAt(page, 4)
    eq(indexes(await visible(page)), [4, 5], 'Trước từ trang lẻ cuối về spread 5–6')
    await ctx.close()
  })
  await t.step('7 trang ở 390×844 (một trang): đi hết 7 trang từng trang một', async () => {
    const { ctx, page } = await openReader(ODD, VIEWS[0], 'odd-phone')
    for (let i = 1; i < 7; i++) {
      await next(page)
      await restAt(page, i)
      eq(indexes(await visible(page)), [i], `trang ${i + 1}`)
    }
    ok((await visible(page)).nextDisabled, 'Tiếp khóa ở trang cuối')
    await ctx.close()
  })

  // ═════════ D. Tỷ lệ ảnh ═════════
  t.section('D. Ảnh dọc / ngang / hỗn hợp')
  await t.step('toàn ảnh ngang: spread 1440×900 và 1024×768 giữ đúng tỷ lệ, không cắt', async () => {
    for (const view of [VIEWS[4], VIEWS[3]]) {
      const { ctx, page } = await openReader(LAND, view, 'land-' + view.w)
      const v = await visible(page)
      eq(indexes(v), [0, 1], `${view.name}: 2 trang`)
      noDistort(v, view.name)
      ok(Math.abs(v.pages[0].page.w / v.pages[0].page.h - 850 / 600) < 0.03, `${view.name}: khung trang theo tỷ lệ ảnh ngang`)
      await ctx.close()
    }
  })
  await t.step('ảnh hỗn hợp dọc/ngang: mọi spread không méo/cắt; khung đổi theo tỷ lệ trang trái; lật xuôi/ngược ổn định', async () => {
    const { ctx, page } = await openReader(MIXED, VIEWS[4], 'mixed')
    for (const target of [2, 4]) {
      noDistort(await visible(page), `hỗn hợp trước ${target}`)
      await next(page)
      await restAt(page, target)
      await settle(page, 700)
      const v = await visible(page)
      eq(indexes(v), [target, target + 1], `spread ${target + 1}–${target + 2}`)
      eq(v.frames, 1, 'một instance sau khi đổi khung')
      noDistort(v, `hỗn hợp ${target}`)
    }
    for (const target of [2, 0]) {
      await prev(page)
      await restAt(page, target)
      await settle(page, 700)
      noDistort(await visible(page), `hỗn hợp lùi ${target}`)
    }
    await ctx.close()
  })

  // ═════════ E. Giọng đọc ═════════
  t.section('E. Giọng đọc theo spread')
  await t.step('Nghe đọc chữ của cả spread (trái rồi phải); lật spread → hủy, không tự đọc spread mới; rời Reader → hủy', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'speech')
    const listen = page.locator('[data-speech-primary]')
    eq(await page.evaluate(() => window.__speech.count('speak')), 0, 'không tự phát khi mở truyện')
    await listen.click()
    await page.waitForFunction(() => window.__speech.log.texts.length >= 1)
    await page.evaluate(() => window.__speech.endOne()) // đọc xong đoạn đầu (trang trái) → đoạn kế (trang phải) bắt đầu, vẫn đang đọc
    await page.waitForFunction(() => window.__speech.log.texts.length >= 2)
    const spoken = await page.evaluate(() => window.__speech.log.texts.join(' '))
    ok(spoken.includes('Chữ trang 1') && spoken.includes('Chữ trang 2'), `đọc cả hai trang của spread: "${spoken}"`)
    ok(spoken.indexOf('Chữ trang 1') < spoken.indexOf('Chữ trang 2'), 'trang trái đọc trước trang phải')
    ok(!spoken.includes('Chữ trang 3'), 'không đọc trang của spread khác')
    const cancelsBefore = await page.evaluate(() => window.__speech.count('cancel'))
    const spokenBefore = await page.evaluate(() => window.__speech.count('speak'))
    await next(page)
    await restAt(page, 2)
    ok((await page.evaluate(() => window.__speech.count('cancel'))) > cancelsBefore, 'lật spread → hủy giọng đọc')
    await sleep(500)
    eq(await page.evaluate(() => window.__speech.count('speak')), spokenBefore, 'không tự đọc spread mới')
    await listen.click()
    await page.waitForFunction((n) => window.__speech.count('speak') > n, spokenBefore)
    await page.evaluate(() => window.__speech.endOne())
    await page.waitForFunction((n) => window.__speech.count('speak') > n + 1, spokenBefore)
    const second = await page.evaluate((n) => window.__speech.log.texts.slice(n).join(' '), spokenBefore)
    ok(second.includes('Chữ trang 3') && second.includes('Chữ trang 4') && !second.includes('Chữ trang 1'), `spread 3–4 đọc đúng chữ: "${second}"`)
    const before = await page.evaluate(() => window.__speech.count('cancel'))
    await page.getByRole('link', { name: /thư viện/i }).first().click()
    await page.waitForURL('**/library')
    await sleep(400)
    ok((await page.evaluate(() => window.__speech.count('cancel'))) > before, 'rời Reader → hủy giọng đọc')
    await ctx.close()
  })
  await t.step('trang lẻ cuối chỉ đọc chữ trang cuối', async () => {
    const { ctx, page } = await openReader(ODD, VIEWS[4], 'speech-odd')
    for (const target of [2, 4, 6]) {
      await next(page)
      await restAt(page, target)
    }
    await page.locator('[data-speech-primary]').click()
    await page.waitForFunction(() => window.__speech.log.texts.length >= 1)
    const spoken = await page.evaluate(() => window.__speech.log.texts.join(' '))
    ok(spoken.includes('Chữ trang 7') && !spoken.includes('Chữ trang 6'), `chỉ đọc trang 7: "${spoken}"`)
    await ctx.close()
  })
  await t.step('đổi từ hai trang sang một trang khi đang đọc (chữ đổi) → hủy giọng, không tự đọc lại', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'speech-mode')
    await page.locator('[data-speech-primary]').click()
    await page.waitForFunction(() => window.__speech.log.texts.length >= 1)
    const before = await page.evaluate(() => window.__speech.count('cancel'))
    const spoke = await page.evaluate(() => window.__speech.count('speak'))
    await page.setViewportSize({ width: 390, height: 844 })
    await settle(page, 700)
    ok((await page.evaluate(() => window.__speech.count('cancel'))) > before, 'đổi sang một trang (chữ chỉ còn trang 1) → hủy giọng đọc')
    eq(await page.evaluate(() => window.__speech.count('speak')), spoke, 'không tự đọc lại sau khi đổi chế độ')
    await ctx.close()
  })

  // ═════════ F. Đổi kích thước / xoay ═════════
  t.section('F. Đổi kích thước, xoay màn hình')
  await t.step('2 trang → 1 trang → 2 trang giữ đúng trang; trang lẻ đổi về trang trái của spread', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'resize')
    await next(page)
    await restAt(page, 2)
    await page.setViewportSize({ width: 390, height: 844 })
    await settle(page, 800)
    let v = await visible(page)
    eq(v.spread, false, 'thu nhỏ → một trang')
    eq(indexes(v), [2], 'giữ trang 3 (trang trái của spread 3–4)')
    eq(v.count, 'Trang 3/6', 'bộ đếm một trang')
    eq(v.frames, 1, 'một instance')
    await next(page)
    await restAt(page, 3)
    eq(indexes(await visible(page)), [3], 'một trang: sang trang 4')
    await page.setViewportSize({ width: 1440, height: 900 })
    await settle(page, 800)
    v = await visible(page)
    eq(v.spread, true, 'phóng to → hai trang')
    eq(indexes(v), [2, 3], 'trang 4 nằm trong spread 3–4, hiện đủ cả hai trang (không mất trang)')
    eq(v.count, 'Trang 3–4/6', 'bộ đếm hai trang')
    noDistort(v, 'sau đổi chế độ')
    ok(!v.hOverflow, 'không tràn ngang')
    await ctx.close()
  })
  await t.step('xoay điện thoại/tablet: 768×1024 → 1024×768 → 667×375 đúng số trang, giữ trang', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[2], 'rotate')
    await next(page)
    await restAt(page, 2)
    await page.setViewportSize({ width: 1024, height: 768 })
    await settle(page, 800)
    let v = await visible(page)
    eq(indexes(v), [2, 3], 'tablet xoay ngang vẫn 2 trang, giữ spread 3–4')
    await page.setViewportSize({ width: 667, height: 375 })
    await settle(page, 800)
    v = await visible(page)
    eq(v.spread, false, 'xoay thành điện thoại ngang → 1 trang')
    eq(indexes(v), [2], 'giữ trang 3')
    ok(!v.vOverflow && !v.hOverflow, 'không tràn')
    await ctx.close()
  })
  await t.step('kéo giãn cửa sổ liên tục qua ngưỡng 1 ↔ 2 trang (12 lần): không lỗi, không instance thừa, giữ trang', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'stress')
    await next(page)
    await restAt(page, 2)
    for (let i = 0; i < 12; i++) {
      await page.setViewportSize(i % 2 === 0 ? { width: 520, height: 820 } : { width: 1100, height: 820 })
      await sleep(120)
    }
    await page.setViewportSize({ width: 1100, height: 820 })
    await settle(page, 900)
    const v = await visible(page)
    eq(v.frames, 1, 'chỉ một .book-frame sau khi kéo giãn')
    eq(v.spread, true, 'kết thúc ở chế độ hai trang')
    eq(indexes(v), [2, 3], 'vẫn đúng spread 3–4')
    noDistort(v, 'sau khi kéo giãn')
    eq(await page.evaluate(() => document.querySelectorAll('.stf__parent').length), 1, 'chỉ một .stf__parent (các instance cũ đã được hủy)')
    await next(page)
    await restAt(page, 4)
    eq(indexes(await visible(page)), [4, 5], 'vẫn lật được sau khi kéo giãn')
    await ctx.close()
  })
  await t.step('rời Reader: instance page-flip được dọn (không còn .stf__parent)', async () => {
    const { ctx, page } = await openReader(EVEN, VIEWS[4], 'leave')
    eq(await page.evaluate(() => document.querySelectorAll('.stf__parent').length), 1, 'đang có một instance')
    await page.getByRole('link', { name: /thư viện/i }).first().click()
    await page.waitForURL('**/library')
    await sleep(300)
    eq(await page.evaluate(() => document.querySelectorAll('.stf__parent').length), 0, 'rời Reader: không còn instance')
    await ctx.close()
  })
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
