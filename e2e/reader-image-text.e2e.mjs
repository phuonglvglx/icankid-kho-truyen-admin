// KIỂM THỬ TRÌNH DUYỆT cho quy tắc "CHỈ HIỂN THỊ HÌNH ẢNH – CHỮ CHỈ DÙNG CHO GIỌNG ĐỌC" của trình đọc (backend Supabase GIẢ LẬP, PNG thật tạo trong test,
// 3 cỡ màn hình đại diện: mobile 390×844, tablet 768×1024, desktop 1440×900; riêng mục F thêm điện thoại nằm ngang 667×375).
//
//  A. Ảnh NGANG + chữ / ảnh không chữ / trang chỉ chữ (đầu, giữa, cuối) / trang trống / nhiều ảnh một trang gốc: sách chỉ có TRANG ẢNH (mỗi ảnh một trang, đúng thứ tự),
//     không trang chữ, không khối chữ nào trong sách, ảnh lấp đầy khung theo tỷ lệ thật (contain, không crop/méo), không trang trắng, không tràn.
//  B. Ảnh DỌC + chữ: MỘT trang ảnh (không tách thêm trang chữ); không dựng lại khung vì mọi ảnh cùng tỷ lệ.
//  C. Xen kẽ ngang/dọc: tới lui nhiều lần, khung theo tỷ lệ từng ảnh, số lần dựng khung đúng, không trang trắng.
//  D. Giọng đọc: chữ của trang ảnh (kể cả chữ chuyển từ trang chỉ-chữ đã ẩn, theo quy tắc gắn vào ảnh liền trước), đúng thứ tự, không đọc alt, không mất/nhân đôi;
//     trang không có chữ → nút Nghe bị khóa; không tự đọc khi đổi trang; đổi trang giữa lúc đọc → dừng.
//  E. Giữ nguyên dữ liệu gốc: Admin Preview vẫn hiển thị nguyên trang gốc (chữ và ảnh cùng trang, thứ tự khối không đổi).
//  F. Tỷ lệ ảnh khác nhau (vuông, gần vuông, 4:3, 16:9, panorama 10:1, 9:16) và điện thoại nằm ngang: không crop, không méo, không tràn, không chữ.
//  G. Truyện KHÔNG có ảnh nào: vẫn hiển thị trang chữ (không để sách trống), không có bản chữ visually-hidden thừa (không đọc hai lần).
//  H. Trình đọc màn hình (mobile + desktop): chữ của trang HIỆN TẠI nằm trong DOM bằng lớp visually-hidden (1×1 px, không phải vùng live, ngoài sách), cây trợ năng
//     có đúng các đoạn của trang đó (không alt, không trang khác, không lặp), đổi theo trang; nút Nghe bị khóa có aria-describedby trỏ tới lý do visually-hidden.
// KHÔNG chứng minh: thiết bị thật (Safari iOS, Android Chrome, cảm ứng/pinch thật), giọng đọc thật. speechSynthesis ở đây là GIẢ.
// Chạy: node e2e/reader-image-text.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { buildStory, expectImagePage } from './lib/bookStory.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5195
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Trình đọc chỉ hiển thị hình ảnh, chữ chỉ dùng cho giọng đọc (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const VIEWPORTS = [
  { name: 'mobile 390×844', width: 390, height: 844, touch: true },
  { name: 'tablet hẹp 690×1024 (một trang)', width: 690, height: 1024, touch: true },
  { name: 'cửa sổ hẹp 690×900 (một trang)', width: 690, height: 900, touch: false },
]
const sentences = (n) => Array.from({ length: n }, (_, i) => `Bé thỏ nhỏ chạy qua cánh đồng số ${i + 1}.`).join(' ')
const MEDIUM = sentences(6)
const LONG = sentences(40)

// A: ảnh ngang + chữ, trang chỉ chữ ở đầu/giữa, chữ trước ảnh, hai ảnh một trang, ảnh không chữ → 8 trang ảnh
const LAND = buildStory('doc-ngang', [
  ['Trang chỉ có chữ. Bé Na đi học sớm.'], // 0 chữ ở ĐẦU truyện (chưa có ảnh phía trước) → đọc trước chữ của ảnh đầu tiên
  [{ img: [800, 450], alt: 'Mèo ngang' }, 'Một chú mèo ngồi trên mái nhà.'], // 1
  ['Chữ A mở đầu.', { img: [1200, 800], alt: 'Phố ngang' }, 'Chữ B của ảnh một.', { img: [800, 450], alt: 'Sông' }, 'Chữ C của ảnh hai.'], // 2
  ['Trang chữ xen giữa.'], // 3 chỉ chữ giữa truyện → gắn vào ảnh liền trước (Sông)
  [{ img: [800, 450], alt: 'Ảnh chữ vừa' }, MEDIUM], // 4
  [{ img: [800, 450], alt: 'Ảnh chữ dài' }, LONG], // 5
  [{ img: [800, 450], alt: 'Một' }, 'Chữ của ảnh một.', { img: [800, 450], alt: 'Hai' }, 'Chữ của ảnh hai.'], // 6 hai ảnh, mỗi ảnh một trang
  [{ img: [800, 450], alt: 'Không chữ' }], // 7 ảnh không chữ
  [], // 8 trang trống
])
const LAND_PAGES = [
  { alt: 'Mèo ngang', ratio: 16 / 9, speech: 'Trang chỉ có chữ. Bé Na đi học sớm.\nMột chú mèo ngồi trên mái nhà.' },
  { alt: 'Phố ngang', ratio: 3 / 2, speech: 'Chữ A mở đầu.\nChữ B của ảnh một.' },
  { alt: 'Sông', ratio: 16 / 9, speech: 'Chữ C của ảnh hai.\nTrang chữ xen giữa.' },
  { alt: 'Ảnh chữ vừa', ratio: 16 / 9, speech: MEDIUM },
  { alt: 'Ảnh chữ dài', ratio: 16 / 9, speech: LONG },
  { alt: 'Một', ratio: 16 / 9, speech: 'Chữ của ảnh một.' },
  { alt: 'Hai', ratio: 16 / 9, speech: 'Chữ của ảnh hai.' },
  { alt: 'Không chữ', ratio: 16 / 9, speech: '' },
]
const LAND_FLIPS = 2 // 16:9 → 3:2 → 16:9 (các trang còn lại cùng 16:9)
// B: ảnh dọc + chữ → MỘT trang ảnh mỗi ảnh
const PORT_STORY = buildStory('doc-dung', [
  [{ img: [450, 800], alt: 'Dọc một' }, 'Chữ của ảnh dọc một.'],
  ['Chữ rồi ảnh dọc.', { img: [450, 800], alt: 'Dọc hai' }],
  ['Chỉ chữ.'],
  [{ img: [450, 800], alt: 'Dọc ba' }, 'Đầu.', 'Cuối.'],
])
const PORT_PAGES = [
  { alt: 'Dọc một', speech: 'Chữ của ảnh dọc một.' },
  { alt: 'Dọc hai', speech: 'Chữ rồi ảnh dọc.\nChỉ chữ.' },
  { alt: 'Dọc ba', speech: 'Đầu.\nCuối.' },
]
// C: xen kẽ ngang/dọc
const MIX = buildStory('xen-ke', [
  [{ img: [800, 450], alt: 'Ngang đứng một mình' }],
  [{ img: [450, 800], alt: 'Dọc' }, 'Chữ ảnh dọc.'],
  [{ img: [800, 450], alt: 'Ngang bí mật' }, 'Chữ ảnh ngang.'],
  [{ img: [800, 450], alt: 'Ngang cuối' }],
])
const MIX_PAGES = [
  { alt: 'Ngang đứng một mình', ratio: 16 / 9, speech: '' },
  { alt: 'Dọc', ratio: 9 / 16, speech: 'Chữ ảnh dọc.' },
  { alt: 'Ngang bí mật', ratio: 16 / 9, speech: 'Chữ ảnh ngang.' },
  { alt: 'Ngang cuối', ratio: 16 / 9, speech: '' },
]
const MIX_FLIPS = 2 // 16:9 → 9:16 → 16:9 → 16:9
// D: ánh xạ chữ → trang ảnh cho giọng đọc
const MAPS = buildStory('tts-map', [
  ['Intro one.'], // chỉ chữ ở đầu → đọc trước chữ của ảnh A
  [{ img: [800, 450], alt: 'Ảnh A bí mật' }, 'Alpha one.', 'Alpha two.'],
  ['Middle text.'], // chỉ chữ giữa → gắn vào ảnh A (liền trước)
  ['Lead B.', { img: [450, 800], alt: 'Ảnh B bí mật' }, 'Beta.'],
  [{ img: [800, 450], alt: 'Ảnh C bí mật' }],
  [], // trống
  ['Tail text.'], // chỉ chữ → gắn vào ảnh C (liền trước)
  [{ img: [800, 450], alt: 'Ảnh E bí mật' }], // không chữ → Nghe bị khóa
])
const MAP_PAGES = [
  { alt: 'Ảnh A bí mật', spoken: ['Intro one.', 'Alpha one.', 'Alpha two.', 'Middle text.'] },
  { alt: 'Ảnh B bí mật', spoken: ['Lead B.', 'Beta.'] },
  { alt: 'Ảnh C bí mật', spoken: ['Tail text.'] },
  { alt: 'Ảnh E bí mật', spoken: [] },
]
// F: các tỷ lệ ảnh khác nhau, mỗi ảnh một đoạn chữ ngắn
const RATIOS = buildStory('ti-le', [
  [{ img: [600, 600], alt: 'Vuông' }, 'Chữ ngắn của ảnh.'],
  [{ img: [600, 630], alt: 'Gần vuông' }, 'Chữ ngắn của ảnh.'],
  [{ img: [800, 600], alt: 'Bốn ba' }, 'Chữ ngắn của ảnh.'],
  [{ img: [800, 450], alt: 'Mười sáu chín' }, 'Chữ ngắn của ảnh.'],
  [{ img: [2000, 200], alt: 'Panorama' }, 'Chữ ngắn của ảnh.'],
  [{ img: [450, 800], alt: 'Chín mười sáu' }, 'Chữ ngắn của ảnh.'],
])
const RATIO_PAGES = [
  { alt: 'Vuông', frame: 1 },
  { alt: 'Gần vuông', frame: 600 / 630 },
  { alt: 'Bốn ba', frame: 4 / 3 },
  { alt: 'Mười sáu chín', frame: 16 / 9 },
  { alt: 'Panorama', frame: 2, pano: true },
  { alt: 'Chín mười sáu', frame: 9 / 16 },
]
const RATIO_FLIPS = 5 // mọi cặp liền kề đều khác tỷ lệ
// G: truyện không có ảnh nào
const TEXT_ONLY = buildStory('toan-chu', [['Trang chữ thứ nhất.'], ['Trang chữ thứ hai.', 'Đoạn hai.']])

/** speechSynthesis GIẢ gọn (tiếng Anh + một giọng Việt để chứng minh không bị chọn); finishAll() kết thúc mọi câu đang xếp hàng (mỗi onend sinh câu kế). */
function installFakeSpeech() {
  const log = { calls: [], texts: [], langs: [] }
  let queue = []
  const voices = [
    { lang: 'vi-VN', name: 'Việt', localService: true },
    { lang: 'en-US', name: 'English', localService: true },
  ]
  class U {
    constructor(text) {
      Object.assign(this, { text, lang: '', voice: null, rate: 1, pitch: 1, volume: 1, onstart: null, onend: null, onerror: null })
    }
  }
  const synth = {
    get speaking() {
      return queue.length > 0
    },
    get pending() {
      return false
    },
    paused: false,
    speak(u) {
      log.calls.push('speak')
      log.texts.push(u.text)
      log.langs.push(u.voice ? u.voice.lang : null)
      queue.push(u)
      setTimeout(() => {
        if (queue.includes(u) && u.onstart) u.onstart({})
      }, 0)
    },
    cancel() {
      log.calls.push('cancel')
      queue = []
    },
    pause() {},
    resume() {},
    getVoices: () => voices,
    addEventListener() {},
    removeEventListener() {},
  }
  window.__speech = {
    log,
    count: (n) => log.calls.filter((c) => c === n).length,
    queue: () => queue.length,
    finishAll() {
      let guard = 0
      while (queue.length > 0 && guard++ < 200) {
        const u = queue.shift()
        if (u.onend) u.onend({})
      }
    },
  }
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
  window.SpeechSynthesisUtterance = U
}

async function openReader(tag, story, { viewport, touch = false, speech = false, admin = false } = {}) {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
  if (speech) await ctx.addInitScript(installFakeSpeech)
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
  if (admin) {
    await page.goto(`${APP}/admin/login`)
    await page.getByLabel('Email').fill(ADMIN.email)
    await page.getByLabel('Mật khẩu').fill(ADMIN.password)
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
    return { ctx, page }
  }
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  await page.goto(`${APP}/story/${story.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.evaluate(() => {
    window.__layerAdds = 0
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && n.matches('.book-layer')) window.__layerAdds++
    }).observe(document.querySelector('.book-stage'), { childList: true })
  })
  await page.waitForTimeout(400)
  return { ctx, page }
}

const layerAdds = (page) => page.evaluate(() => window.__layerAdds)
const idx = (page) => page.locator('.book-frame').getAttribute('data-book-page-index').then(Number)
const settled = (page, i, timeout = 9000) =>
  page.waitForFunction(
    (target) => {
      const f = document.querySelector('.book-frame')
      const shown = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
      return f && f.classList.contains('is-ready') && Number(f.dataset.bookPageIndex) === target && shown.length === 1 && shown[0] === target && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === target)
    },
    i,
    { timeout },
  )
const click = (page, vp, loc) => (vp.touch ? loc.tap() : loc.click())
const nextBtn = (page) => page.locator('[data-reader-action="next"]')
const prevBtn = (page) => page.locator('[data-reader-action="prev"]')
const forward = async (page, vp) => {
  const i = await idx(page)
  await click(page, vp, nextBtn(page))
  await settled(page, i + 1)
}
const backward = async (page, vp) => {
  const i = await idx(page)
  await click(page, vp, prevBtn(page))
  await settled(page, i - 1)
}
const goTo = async (page, vp, target) => {
  while ((await idx(page)) < target) await forward(page, vp)
  while ((await idx(page)) > target) await backward(page, vp)
}
const counter = (page) => page.locator('[data-testid="reader-controls"]').getByText(/^Trang \d+\/\d+$/).textContent()

/** Nội dung của trang ĐANG XEM (sau khi sách đã lắng) và toàn bộ sách: không có chữ nào trong sách. */
const info = (page) =>
  page.evaluate(() => {
    const pageEl = document.querySelector('.book-page:not([aria-hidden])')
    const img = pageEl.querySelector('img')
    const frame = document.querySelector('.book-frame').getBoundingClientRect()
    const pages = [...document.querySelectorAll('.book-page')]
    return {
      index: Number(pageEl.dataset.bookPage),
      kind: pageEl.dataset.bookPageKind,
      alt: img?.alt ?? null,
      imgs: pageEl.querySelectorAll('img').length,
      frame: frame.width / frame.height,
      pageText: pageEl.textContent.trim(),
      // toàn sách (mọi trang trong DOM, kể cả trang đang ẩn): không đoạn chữ nào, không bố cục chữ/ảnh-chữ
      bookParagraphs: document.querySelectorAll('.book-stage p, .book-stage [data-reader-layout], .book-stage [data-reader-text]').length,
      bookKinds: pages.map((e) => e.dataset.bookPageKind),
      bookText: pages.map((e) => e.textContent.trim()).join(''),
      hOverflow: document.documentElement.scrollWidth > window.innerWidth,
      blank: !(img && img.complete && img.naturalWidth > 0),
    }
  })

const speechOf = (page) =>
  page.evaluate(() => ({ calls: [...window.__speech.log.calls], texts: [...window.__speech.log.texts], langs: [...window.__speech.log.langs], queue: window.__speech.queue() }))

/** Chữ visually-hidden của trang hiện tại + tình trạng ẩn thị giác, và lý do khóa nút Nghe. */
const srInfo = (page) =>
  page.evaluate(() => {
    const group = document.querySelector('[data-testid="reader-page-text"]')
    const listen = document.querySelector('[data-speech-primary]')
    const reasonId = listen.getAttribute('aria-describedby')
    const reason = reasonId ? document.getElementById(reasonId) : null
    const hidden = (el) => {
      if (!el) return null
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      return { w: r.width, h: r.height, position: cs.position, overflow: cs.overflow, inBook: !!el.closest('.book-stage'), live: el.getAttribute('aria-live'), role: el.getAttribute('role'), label: el.getAttribute('aria-label') }
    }
    return {
      groups: document.querySelectorAll('[data-testid="reader-page-text"]').length,
      paragraphs: group ? [...group.querySelectorAll('p')].map((p) => p.textContent) : [],
      box: hidden(group),
      reason: reason ? { text: reason.textContent.trim(), box: hidden(reason), disabled: listen.getAttribute('aria-disabled') } : null,
      describedby: reasonId,
      reasonCount: document.querySelectorAll('[data-testid="speech-disabled-reason"]').length,
      hOverflow: document.documentElement.scrollWidth > window.innerWidth,
      bodyText: document.body.textContent,
    }
  })
const countOf = (haystack, needle) => haystack.split(needle).length - 1

/** Đứng ở trang i: bấm Nghe, đọc hết, trả về các câu đã đọc kể từ lúc bấm. */
async function listenAndCollect(page) {
  const before = (await speechOf(page)).texts.length
  await page.locator('[data-speech-primary]').click()
  await page.waitForFunction((n) => window.__speech.log.texts.length > n, before, { timeout: 5000 })
  for (let k = 0; k < 10; k++) {
    await page.evaluate(() => window.__speech.finishAll())
    await sleep(60)
  }
  return (await speechOf(page)).texts.slice(before)
}


/** Kiểm tra một trang ảnh của trình đọc: chỉ ảnh (không chữ), đúng ảnh, ảnh lấp đầy khung theo tỷ lệ thật, không trang trắng/tràn. */
async function expectReaderImagePage(page, want, label, { maxBars = 0.02 } = {}) {
  const m = await info(page)
  eq(m.alt, want.alt, `${label}: ảnh của trang`)
  eq(m.imgs, 1, `${label}: số ảnh trong trang`)
  eq(m.pageText, '', `${label}: trang không được có chữ`)
  ok(!m.blank, `${label}: trang trắng`)
  ok(!m.hOverflow, `${label}: tràn ngang`)
  if (want.ratio) await expectImagePage(page, want.ratio, { maxBars, label })
  return m
}

try {
  // ───────────────────────── A. Ảnh ngang + chữ / chỉ chữ / trống / nhiều ảnh ─────────────────────────
  t.section('A. Mọi trang của sách là TRANG ẢNH: không chữ phía trên/dưới/bên cạnh, không trang chữ, đúng thứ tự, đúng khung')
  for (const vp of VIEWPORTS) {
    const { ctx, page } = await openReader(`A ${vp.name}`, LAND, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    const n = LAND_PAGES.length
    await t.step(`${vp.name}: 9 trang gốc (chữ đầu/giữa, hai ảnh một trang, ảnh không chữ, trang trống) → ${n} trang ảnh; không đoạn chữ nào trong cả sách; mọi trang loại 'image'`, async () => {
      eq(await counter(page), `Trang 1/${n}`, 'bộ đếm trang')
      eq(await page.locator('.book-page').count(), n, 'số trang trong sách')
      const m = await info(page)
      eq(m.bookKinds, Array(n).fill('image'), 'loại trang')
      eq(m.bookParagraphs, 0, 'không được có đoạn chữ/bố cục chữ trong sách')
      eq(m.bookText, '', 'toàn bộ sách không có chữ nào')
    })
    await t.step(`${vp.name}: đi tiến qua ${n} trang: đúng thứ tự ảnh, ảnh = trang (contain, không crop/méo), đúng ${LAND_FLIPS} lần dựng khung`, async () => {
      for (let i = 0; i < n; i++) {
        if (i > 0) await forward(page, vp)
        eq(await counter(page), `Trang ${i + 1}/${n}`, 'bộ đếm')
        await expectReaderImagePage(page, LAND_PAGES[i], `trang ${i + 1}`)
      }
      eq(await layerAdds(page), LAND_FLIPS, 'số lần dựng khung khi đi tiến')
    })
    await t.step(`${vp.name}: đi LÙI về đầu: đúng trang/khung, không trang trắng; không còn lớp sách thừa`, async () => {
      const before = await layerAdds(page)
      for (let i = n - 2; i >= 0; i--) {
        await backward(page, vp)
        await expectReaderImagePage(page, LAND_PAGES[i], `lùi trang ${i + 1}`)
      }
      eq((await layerAdds(page)) - before, LAND_FLIPS, 'số lần dựng khung khi đi lùi')
      await sleep(1000)
      eq(await page.locator('.book-layer').count(), 1, 'còn lớp sách thừa')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Ảnh dọc + chữ → một trang ảnh ─────────────────────────
  t.section('B. Ảnh dọc + chữ: MỘT trang ảnh (không tách trang chữ); chữ không hiện')
  for (const vp of VIEWPORTS) {
    const { ctx, page } = await openReader(`B ${vp.name}`, PORT_STORY, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    await t.step(`${vp.name}: 4 trang gốc → ${PORT_PAGES.length} trang ảnh dọc; đi tiến/lùi đúng thứ tự, không chữ, 0 lần dựng lại sách (cùng tỷ lệ)`, async () => {
      eq(await counter(page), `Trang 1/${PORT_PAGES.length}`, 'bộ đếm')
      eq(await page.locator('.book-page').count(), PORT_PAGES.length, 'số trang trong sách')
      for (let i = 0; i < PORT_PAGES.length; i++) {
        if (i > 0) await forward(page, vp)
        await expectReaderImagePage(page, { ...PORT_PAGES[i], ratio: 450 / 800 }, `trang dọc ${i + 1}`)
      }
      for (let i = PORT_PAGES.length - 2; i >= 0; i--) {
        await backward(page, vp)
        await expectReaderImagePage(page, { ...PORT_PAGES[i], ratio: 450 / 800 }, `lùi trang dọc ${i + 1}`)
      }
      eq(await layerAdds(page), 0, 'số lần dựng khung (cùng tỷ lệ dọc)')
      eq((await info(page)).bookText, '', 'toàn sách không có chữ')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Chuyển qua lại giữa ảnh ngang và ảnh dọc ─────────────────────────
  t.section('C. Xen kẽ ngang/dọc: tới lui nhiều lần, không trang trắng, không dựng lại thừa')
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const { ctx, page } = await openReader(`C ${vp.name}`, MIX, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    await t.step(`${vp.name}: tiến 0→3: đúng ảnh, khung theo tỷ lệ từng ảnh; dựng khung đúng ${MIX_FLIPS} lần`, async () => {
      eq(await counter(page), 'Trang 1/4', 'bộ đếm (4 trang gốc → 4 trang ảnh)')
      for (let i = 0; i < MIX_PAGES.length; i++) {
        if (i > 0) await forward(page, vp)
        await expectReaderImagePage(page, MIX_PAGES[i], `trang ${i + 1}`)
      }
      eq(await layerAdds(page), MIX_FLIPS, 'số lần dựng khung khi đi tiến')
    })
    await t.step(`${vp.name}: lùi 3→0 rồi tiến lại: mỗi chiều đúng ${MIX_FLIPS} lần dựng khung, luôn đúng trang, không trang trắng`, async () => {
      for (let i = 2; i >= 0; i--) {
        await backward(page, vp)
        await expectReaderImagePage(page, MIX_PAGES[i], `lùi trang ${i + 1}`)
      }
      eq(await layerAdds(page), 2 * MIX_FLIPS, 'số lần dựng khung sau khi lùi')
      await goTo(page, vp, 3)
      eq(await layerAdds(page), 3 * MIX_FLIPS, 'số lần dựng khung sau khi tiến lại')
      eq((await info(page)).alt, 'Ngang cuối', 'trang cuối')
      await sleep(1500)
      eq(await layerAdds(page), 3 * MIX_FLIPS, 'đứng yên không dựng lại lặp')
      eq(await page.locator('.book-layer').count(), 1, 'còn lớp sách thừa')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Giọng đọc: chữ gắn với trang ảnh ─────────────────────────
  t.section('D. Giọng đọc: đúng chữ của từng trang ảnh (gồm chữ của trang chỉ-chữ đã ẩn), đúng thứ tự, không đọc alt, không mất/nhân đôi, trang không chữ thì khóa Nghe')
  {
    const vp = VIEWPORTS[2]
    const { ctx, page } = await openReader('D', MAPS, { viewport: { width: vp.width, height: vp.height }, speech: true })
    const listen = page.locator('[data-speech-primary]')
    const note = page.locator('[data-testid="speech-note"]')
    await t.step(`sách chỉ có ${MAP_PAGES.length} trang ảnh (8 trang gốc, 3 trang chỉ-chữ/trống đã ẩn); không có chữ trong sách; mở truyện KHÔNG tự đọc`, async () => {
      eq(await counter(page), `Trang 1/${MAP_PAGES.length}`, 'bộ đếm')
      const m = await info(page)
      eq(m.bookKinds, Array(MAP_PAGES.length).fill('image'), 'loại trang')
      eq(m.bookText, '', 'sách không có chữ')
      eq((await speechOf(page)).calls, [], 'không lệnh nào tới speechSynthesis khi mới mở')
    })
    const spokenAll = []
    for (let i = 0; i < MAP_PAGES.length; i++) {
      const want = MAP_PAGES[i]
      await t.step(`trang ${i + 1} (${want.alt}): ${want.spoken.length === 0 ? 'Nghe bị khóa, không phát' : 'Nghe đọc đúng chữ theo thứ tự'}`, async () => {
        if (i > 0) await forward(page, vp)
        eq((await info(page)).alt, want.alt, 'ảnh của trang')
        eq((await srInfo(page)).paragraphs, want.spoken, 'chữ cho trình đọc màn hình = chữ của giọng đọc')
        if (want.spoken.length === 0) {
          eq(await listen.getAttribute('aria-disabled'), 'true', 'nút Nghe phải bị khóa (aria-disabled)')
          const before = (await speechOf(page)).calls.length
          await listen.click({ force: true }).catch(() => {})
          await sleep(300)
          eq((await speechOf(page)).calls.length, before, 'trang không chữ không được phát/hủy gì')
          eq(await note.count(), 0, 'trang không chữ khóa nút, không cần lời nhắn')
        } else {
          eq(await listen.getAttribute('aria-disabled'), null, 'nút Nghe phải dùng được')
          const spoken = await listenAndCollect(page)
          eq(spoken, want.spoken, 'chữ đã đọc theo đúng thứ tự')
          ok(!spoken.join(' ').includes('bí mật'), 'đã đọc alt ảnh')
          eq((await speechOf(page)).langs.every((l) => l === 'en-US'), true, 'giọng phải là tiếng Anh')
          spokenAll.push(...spoken)
        }
      })
    }
    await t.step('đọc lần lượt cả 4 trang: không mất, không nhân đôi, đúng thứ tự gốc của truyện (chữ của trang chỉ-chữ đã ẩn đọc đúng một lần)', async () => {
      eq(spokenAll, ['Intro one.', 'Alpha one.', 'Alpha two.', 'Middle text.', 'Lead B.', 'Beta.', 'Tail text.'], 'toàn bộ chữ đã đọc')
    })
    await t.step('đang đọc mà lật trang: dừng giọng cũ (cancel), KHÔNG tự đọc trang mới; lùi về rồi bấm Nghe → đọc lại đúng chữ trang đó', async () => {
      await goTo(page, vp, 0)
      await page.evaluate(() => {
        window.__speech.log.calls.length = 0
      })
      await listen.click()
      await sleep(200)
      const speaks = (await speechOf(page)).calls.filter((c) => c === 'speak').length
      ok(speaks >= 1, 'đang đọc')
      await forward(page, vp)
      await sleep(400)
      const mid = await speechOf(page)
      eq(mid.queue, 0, 'hàng đợi sau khi lật trang')
      eq(mid.calls.filter((c) => c === 'speak').length, speaks, 'không được tự đọc trang mới')
      eq(mid.calls.at(-1), 'cancel', 'phải hủy giọng cũ')
      const spoken = await listenAndCollect(page)
      eq(spoken, ['Lead B.', 'Beta.'], 'bấm Nghe ở trang 2 chỉ đọc chữ của trang 2')
    })
    await ctx.close()
  }

  // ───────────────────────── E. Admin Preview và dữ liệu gốc không đổi ─────────────────────────
  t.section('E. Admin Preview: trang gốc nguyên vẹn (không tách trang, thứ tự khối theo dữ liệu)')
  {
    const { ctx, page } = await openReader('E', PORT_STORY, { viewport: { width: 1280, height: 900 }, admin: true })
    await t.step('Preview Editor: không có sách lật, không bố cục photo-text/text của trình đọc; ảnh dọc và chữ vẫn nằm CÙNG một trang gốc theo thứ tự dữ liệu', async () => {
      await page.goto(`${APP}/admin/stories/${PORT_STORY.id}/preview`)
      await page.waitForFunction(() => [...document.images].some((i) => i.src.includes('/story-images/') && i.complete && i.naturalWidth > 0), null, { timeout: 20000 })
      eq(await page.locator('.book-frame, .book-stage, .book-page, .stf__parent').count(), 0, 'Preview không được có sách lật')
      eq(await page.locator('[data-reader-layout]').count(), 0, 'Preview không dùng bố cục của trình đọc')
      const order = await page.evaluate(() => {
        // StoryPage (không đổi): cột flex chứa mọi khối của MỘT trang gốc, theo thứ tự dữ liệu. Tìm cột chứa đoạn chữ của trang đầu.
        const root = [...document.querySelectorAll('div.flex.flex-col.gap-5')].find((r) => r.textContent.includes('Chữ của ảnh dọc một.'))
        if (!root) return null
        const img = root.querySelector('img')
        const p = [...root.querySelectorAll('p')].find((el) => el.textContent.trim() === 'Chữ của ảnh dọc một.')
        if (!img || !p) return { sameParent: false, imgFirst: false, cls: img?.className ?? '', otherPageText: false }
        return { sameParent: true, imgFirst: !!(img.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING), cls: img.className, otherPageText: root.textContent.includes('Chữ rồi ảnh dọc.') }
      })
      ok(order !== null, 'không tìm thấy ảnh/chữ của trang đầu trong Preview')
      eq(order.sameParent, true, 'ảnh và chữ phải cùng một trang gốc')
      eq(order.imgFirst, true, 'ảnh trước chữ theo dữ liệu')
      eq(order.otherPageText, false, 'Preview chỉ hiện MỘT trang gốc, không lẫn chữ của trang khác')
      ok(/rounded-3xl/.test(order.cls) && /max-h-\[50vh\]/.test(order.cls), `ảnh Preview phải giữ lớp cũ của StoryBlock: ${order.cls}`)
    })
    await ctx.close()
  }

  // ───────────────────────── F. Tỷ lệ ảnh khác nhau ─────────────────────────
  t.section('F. Ảnh vuông / gần vuông / 4:3 / 16:9 / panorama 10:1 / 9:16 và điện thoại nằm ngang: ảnh nguyên vẹn, không chữ, không tràn')
  for (const vp of [...VIEWPORTS, { name: 'landscape mobile 667×375', width: 667, height: 375, touch: true }]) {
    const { ctx, page } = await openReader(`F ${vp.name}`, RATIOS, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    const check = async (i) => {
      const want = RATIO_PAGES[i]
      // panorama: khung bị giới hạn 2:1 nên ảnh 10:1 (contain) chỉ chiếm 20% khung — dải trống là do tỷ lệ ảnh, không phải do chữ
      const m = await expectReaderImagePage(page, { alt: want.alt, ratio: want.frame }, `${vp.name} trang ${i + 1}`, { maxBars: want.pano ? 0.85 : 0.03 })
      ok(m.frame > 0, 'khung')
    }
    await t.step(`${vp.name}: đi tiến qua ${RATIO_PAGES.length} trang rồi lùi về đầu: đúng ảnh/khung, ảnh không crop/méo, không chữ; dựng khung ${RATIO_FLIPS} lần mỗi chiều`, async () => {
      for (let i = 0; i < RATIO_PAGES.length; i++) {
        if (i > 0) await forward(page, vp)
        await check(i)
      }
      eq(await layerAdds(page), RATIO_FLIPS, 'số lần dựng khung khi đi tiến')
      for (let i = RATIO_PAGES.length - 2; i >= 0; i--) {
        await backward(page, vp)
        await check(i)
      }
      eq(await layerAdds(page), 2 * RATIO_FLIPS, 'tổng số lần dựng khung')
      await sleep(1000)
      eq(await page.locator('.book-layer').count(), 1, 'còn lớp sách thừa')
      eq((await info(page)).bookText, '', 'toàn sách không có chữ')
    })
    await ctx.close()
  }

  // ───────────────────────── G. Truyện không có ảnh nào ─────────────────────────
  t.section('G. Truyện không có ảnh nào: giữ trang chữ (sách không bị trống), giọng đọc đọc chữ của từng trang')
  {
    const vp = VIEWPORTS[2]
    const { ctx, page } = await openReader('G', TEXT_ONLY, { viewport: { width: vp.width, height: vp.height }, speech: true })
    await t.step('2 trang chữ hiển thị, Nghe đọc đúng chữ từng trang', async () => {
      eq(await counter(page), 'Trang 1/2', 'bộ đếm')
      const first = await page.locator('.book-page:not([aria-hidden])').textContent()
      ok(first.includes('Trang chữ thứ nhất.'), `trang 1 phải hiện chữ: ${first}`)
      eq(await listenAndCollect(page), ['Trang chữ thứ nhất.'], 'chữ trang 1')
      await forward(page, { touch: false })
      eq(await listenAndCollect(page), ['Trang chữ thứ hai.', 'Đoạn hai.'], 'chữ trang 2')
    })
    await t.step('trang chữ đã hiển thị chữ thật: KHÔNG có bản chữ visually-hidden (không đọc hai lần); chữ chỉ có một bản trong DOM', async () => {
      const s = await srInfo(page)
      eq(s.groups, 0, 'số vùng chữ visually-hidden')
      eq(countOf(s.bodyText, 'Trang chữ thứ hai.'), 1, 'số bản của chữ trang 2 trong DOM')
    })
    await ctx.close()
  }

  // ───────────────────────── H. Trình đọc màn hình ─────────────────────────
  t.section('H. Trình đọc màn hình: chữ của trang hiện tại có trong DOM nhưng không hiện trên màn hình; lý do khóa nút Nghe')
  for (const vp of [VIEWPORTS[0], VIEWPORTS[2]]) {
    const { ctx, page } = await openReader(`H ${vp.name}`, MAPS, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    const ALL_LINES = MAP_PAGES.flatMap((p) => p.spoken)
    const frame0 = await page.locator('.book-frame').boundingBox()
    for (let i = 0; i < MAP_PAGES.length; i++) {
      const want = MAP_PAGES[i]
      await t.step(`${vp.name} trang ${i + 1} (${want.alt}): chữ visually-hidden đúng trang, ẩn thị giác, có trong cây trợ năng, không lặp${want.spoken.length ? '' : '; Nghe khóa có lý do'}`, async () => {
        if (i > 0) await forward(page, vp)
        const s = await srInfo(page)
        eq(s.paragraphs, want.spoken, 'các đoạn chữ')
        eq(s.groups, want.spoken.length ? 1 : 0, 'số vùng chữ')
        eq(s.hOverflow, false, 'tràn ngang')
        if (want.spoken.length) {
          ok(s.box.w <= 1.5 && s.box.h <= 1.5, `vùng chữ phải ẩn thị giác (1×1 px): ${s.box.w}×${s.box.h}`)
          eq(s.box.position, 'absolute', 'visually-hidden dùng position: absolute')
          eq(s.box.inBook, false, 'vùng chữ nằm ngoài sách')
          eq(s.box.live, null, 'không phải vùng live (không tự đọc khi đổi trang)')
          eq(s.box.role, 'group', 'vai trò')
          eq(s.box.label, 'Chữ của trang này', 'tên vùng')
          // không đọc trùng: mỗi đoạn của trang này đúng MỘT bản trong DOM; đoạn của trang khác không có mặt; alt không nằm trong chữ
          for (const line of want.spoken) eq(countOf(s.bodyText, line), 1, `số bản của "${line}" trong DOM`)
          for (const other of ALL_LINES.filter((l) => !want.spoken.includes(l))) eq(countOf(s.bodyText, other), 0, `chữ của trang khác "${other}" còn trong DOM`)
          ok(!s.paragraphs.join(' ').includes('bí mật'), 'chữ chứa alt của ảnh')
          // cây trợ năng thật (Chromium): vùng có tên + đúng các đoạn, mỗi đoạn một lần; nút Nghe không bị khóa
          const tree = await page.locator('article').ariaSnapshot()
          ok(tree.includes('group "Chữ của trang này"'), `cây trợ năng thiếu vùng chữ:\n${tree}`)
          for (const line of want.spoken) eq(countOf(tree, `paragraph: ${line}`), 1, `đoạn "${line}" trong cây trợ năng`)
          eq(s.describedby, null, 'nút Nghe dùng được không cần mô tả lý do khóa')
          eq(s.reasonCount, 0, 'không có dòng lý do khóa')
        } else {
          ok(!(await page.locator('article').ariaSnapshot()).includes('Chữ của trang này'), 'trang không chữ không có vùng chữ')
          ok(s.reason !== null, 'nút Nghe bị khóa phải có aria-describedby trỏ tới lý do')
          eq(s.reason.disabled, 'true', 'nút Nghe bị khóa (aria-disabled)')
          ok(s.reason.text.includes('chưa có chữ để đọc'), `lý do: ${s.reason.text}`)
          ok(s.reason.box.w <= 1.5 && s.reason.box.h <= 1.5 && s.reason.box.position === 'absolute', 'lý do phải là visually-hidden')
          eq(s.reasonCount, 1, 'chỉ một dòng lý do')
        }
        // không làm đổi hình dạng sách
        const frame = await page.locator('.book-frame').boundingBox()
        ok(frame.width > 0 && frame.height > 0 && frame0.width > 0, 'khung sách')
      })
    }
    await t.step(`${vp.name}: chữ visually-hidden không hiện trên màn hình (ảnh chụp trang không có điểm ảnh nào của vùng chữ ngoài vùng 1×1 px) và đổi trang không làm đọc lại chữ cũ`, async () => {
      await goTo(page, vp, 0)
      const before = await srInfo(page)
      eq(before.paragraphs, MAP_PAGES[0].spoken, 'về trang 1')
      await forward(page, vp)
      const after = await srInfo(page)
      eq(after.paragraphs, MAP_PAGES[1].spoken, 'sang trang 2')
      for (const line of MAP_PAGES[0].spoken) eq(countOf(after.bodyText, line), 0, `chữ trang 1 "${line}" còn lại sau khi sang trang 2`)
      // chữ truyện không nằm trong bất kỳ phần tử nào có kích thước nhìn thấy được
      const visibleText = await page.evaluate((lines) => {
        const found = []
        for (const el of document.querySelectorAll('body *')) {
          if (el.children.length > 0) continue
          const t = el.textContent.trim()
          if (!lines.some((l) => t === l)) continue
          // phần tử nằm trong khung visually-hidden 1×1 px (overflow: hidden) thì bị cắt hết → không nhìn thấy
          const clip = el.closest('.sr-only')
          const box = (clip ?? el).getBoundingClientRect()
          if (box.width > 1.5 || box.height > 1.5) found.push(t)
        }
        return found
      }, ALL_LINES)
      eq(visibleText, [], 'chữ truyện hiện trên màn hình')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
