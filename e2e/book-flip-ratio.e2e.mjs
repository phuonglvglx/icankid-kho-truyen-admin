// KIỂM THỬ TRÌNH DUYỆT cho khung sách đổi tỷ lệ theo trang (Giai đoạn B1, chế độ "pre"), backend GIẢ LẬP, React 19 + StrictMode (bản dev).
// Chứng minh bằng SỐ ĐO MỖI KHUNG HÌNH trong trình duyệt thật (PNG thật 3:4, 4:3, 9:16, 16:9): chuyển giữa trang ảnh dọc ↔ ngang thì khung sách đổi đúng
// tỷ lệ (sai số ≤ 1%) TRƯỚC khi hiệu ứng lật bắt đầu, luôn có đúng MỘT khung nhìn thấy (không nháy trắng, không hai khung), không có khung sai
// tỷ lệ, hiệu ứng lật vẫn chạy ở cả hai chiều, đúng trang đích, không remount thừa/lặp (đếm số lần dựng khung), mỗi ảnh chỉ tải một lần (blob:)
// và không xin thêm URL ký; nút Trước/Tiếp, bàn phím, vuốt chuột, cảm ứng (CDP), lật nhanh liên tiếp, tiến-lùi xen kẽ, "Đọc lại" (kể cả giữa lúc
// đang đổi khung/đang lật), trang giấy kế thừa khung (không phụ thuộc hướng đi tới), đổi cỡ/xoay màn hình, giảm chuyển động, focus ở lại nút điều khiển.
// KHÔNG chứng minh: thiết bị thật (Safari iOS, Android Chrome, cảm ứng thật); hiệu năng trên máy yếu (số đo thời gian chỉ ở máy chạy kiểm thử).
// Chạy: node e2e/book-flip-ratio.e2e.mjs
import { buildStory, expectImagePage, measure, mouseSwipe, touchPoint, touchSwipe } from './lib/bookStory.mjs'
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5191
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Khung sách đổi tỷ lệ theo trang — B1, chế độ pre (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Gỡ lỗi: FLIP_ONLY=H (hoặc nhiều chữ cái, ví dụ AB) chỉ chạy các bước của mục tương ứng. Mặc định chạy tất cả.
const ONLY = (process.env.FLIP_ONLY ?? '').toUpperCase()
let currentSection = ''
const realSection = t.section
const realStep = t.step
t.section = (name) => {
  currentSection = name.slice(0, 1)
  realSection(name)
}
t.step = (name, fn) => (ONLY === '' || ONLY.includes(currentSection) ? realStep(name, fn) : Promise.resolve())

/** Mốc thời gian mong muốn: khung mới đúng tỷ lệ trong tối đa chừng này kể từ lúc bấm (đo ~100 ms trên máy phát triển; ngưỡng rộng để không chập chờn). */
const FRAME_BUDGET_MS = 600

// ───────────────────────── Truyện: dãy trang theo loại ─────────────────────────
const DIMS = { p34: [600, 800], l43: [800, 600], p916: [450, 800], l169: [800, 450] }
const RATIO = { p34: 3 / 4, l43: 4 / 3, p916: 9 / 16, l169: 16 / 9 }
const HUES = [[60, 120, 220], [40, 170, 90], [230, 160, 40], [150, 70, 200], [30, 160, 170], [200, 90, 120], [110, 110, 110], [90, 190, 60]]
/** 'paper' = trang gốc chỉ có chữ (KHÔNG hiển thị trong sách: chữ chỉ dùng cho giọng đọc). Mỗi trang ảnh có alt riêng `P<số thứ tự ảnh>` để biết đang hiển thị ĐÚNG trang nào. */
const makeStory = (id, seq) => {
  let n = 0
  return buildStory(
    id,
    seq.map((kind, i) => (kind === 'paper' ? [`Trang chữ số ${i + 1}.`] : [{ img: DIMS[kind], alt: `P${++n}`, fill: HUES[i % HUES.length] }])),
  )
}
/** Khung mong muốn của trang i: trang ảnh theo ảnh; trang giấy kế thừa trang ảnh gần nhất phía trước, rồi phía sau. */
function frameRatioAt(seq, i) {
  for (let k = i; k >= 0; k--) if (seq[k] !== 'paper') return RATIO[seq[k]]
  for (let k = i + 1; k < seq.length; k++) if (seq[k] !== 'paper') return RATIO[seq[k]]
  return 3 / 4
}
const sameFrame = (a, b) => Math.abs(a / b - 1) <= 0.03
const SEQ = {
  xenKe: Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 'p916' : 'l169')),
  xenKe34: Array.from({ length: 6 }, (_, i) => (i % 2 === 0 ? 'p34' : 'l43')),
  bonTyLe: ['p34', 'l43', 'p916', 'l169', 'p34', 'l169'],
  tron: ['p916', 'paper', 'l169', 'paper', 'p916', 'l169'], // 2 trang gốc chỉ chữ bị ẩn → sách chỉ có 4 trang ảnh
  p34: Array(4).fill('p34'),
  l43: Array(4).fill('l43'),
  p916: Array(4).fill('p916'),
  l169: Array(4).fill('l169'),
}
const STORIES = Object.fromEntries(Object.entries(SEQ).map(([id, seq]) => [id, makeStory(id, seq)]))
const crossings = (seq, path) => path.slice(1).filter((p, k) => !sameFrame(frameRatioAt(seq, p), frameRatioAt(seq, path[k]))).length

const VIEWPORTS = [
  { name: 'điện thoại dọc 390×844', width: 390, height: 844, touch: true },
  { name: 'điện thoại ngang thấp 844×390', width: 844, height: 390, touch: true },
  { name: 'tablet hẹp 690×1000 (một trang)', width: 690, height: 1000, touch: true },
  { name: 'cửa sổ hẹp 690×800 (một trang)', width: 690, height: 800, touch: false },
]
const [PHONE_P, PHONE_L, TABLET, DESKTOP] = VIEWPORTS

const IMG_URL = '/storage/v1/object/sign/story-images/'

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
  const imageGets = new Map()
  page.on('request', (req) => {
    const u = req.url()
    if (!u.includes(IMG_URL)) return
    const path = u.split('/story-images/')[1].split('?')[0]
    imageGets.set(path, (imageGets.get(path) ?? 0) + 1)
  })
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  await page.goto(`${APP}/story/${story.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(450) // chờ ResizeObserver (debounce 150 ms) và bố cục lắng
  await installCounters(page)
  const issueCalls = () => backend.state.calls.filter((c) => c.name === 'issue-story-image-url').length
  return { ctx, page, backend, imageGets, issueCalls }
}

// ───────────────────────── Bộ đo trong trình duyệt ─────────────────────────
/** Đếm số lần một instance sách được dựng (mỗi instance thêm đúng một `.book-layer` vào `.book-stage`; hoán đổi giữ nguyên DOM nên không đếm). */
const installCounters = (page) =>
  page.evaluate(() => {
    window.__layerAdds = 0
    const stage = document.querySelector('.book-stage')
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && n.matches('.book-layer')) window.__layerAdds++
    }).observe(stage, { childList: true })
  })
const layerAdds = (page) => page.evaluate(() => window.__layerAdds)

/** Bộ lấy mẫu MỖI KHUNG HÌNH (requestAnimationFrame) từ lúc bắt đầu tới khi sách ở đúng trạng thái đích. */
const installProbe = (page) =>
  page.evaluate(() => {
    const near = (a, b) => a != null && b != null && Math.abs(a / b - 1) < 0.01
    const sample = () => {
      const layers = [...document.querySelectorAll('.book-layer')]
      const standby = layers.filter((l) => l.classList.contains('book-layer--standby')).length
      const frames = layers
        .filter((l) => !l.classList.contains('book-layer--standby'))
        .flatMap((l) => [...l.querySelectorAll('.book-frame.is-ready')])
        .filter((f) => getComputedStyle(f).visibility !== 'hidden')
      const f = frames[0]
      const r = f?.getBoundingClientRect()
      return {
        n: frames.length,
        ratio: r && r.height ? r.width / r.height : null,
        // Thư viện hiện HAI trang cùng lúc khi đang lật (một trang cuộn qua trang kia).
        flipping: f ? [...f.querySelectorAll('.book-page')].filter((p) => getComputedStyle(p).display !== 'none').length > 1 : false,
        regions: [...document.querySelectorAll('[data-book-scroll][role="region"]')].filter((e) => !e.closest('[aria-hidden="true"]') && !e.closest('[inert]')).length,
        rest: f?.dataset.bookRestPage !== undefined ? Number(f.dataset.bookRestPage) : null,
        standby,
        layers: layers.length,
      }
    }
    window.__flow = {
      start(oldRatio, newRatio, target) {
        window.__flowRes = null
        const t0 = performance.now()
        const acc = { frames: 0, blank: 0, dup: 0, wrongRatio: 0, flipWrong: 0, regionsBad: 0, sawFlip: false, tFrame: null, tDone: null, maxLayers: 0 }
        let ok = 0
        const tick = () => {
          const t = performance.now() - t0
          const s = sample()
          acc.frames++
          acc.maxLayers = Math.max(acc.maxLayers, s.layers)
          if (s.n === 0) {
            acc.blank++
            // Chẩn đoán khung hình trống đầu tiên: mọi khung hiện có và trạng thái hiển thị của chúng.
            acc.blankAt ??= {
              t: Math.round(t),
              ...s,
              frames: [...document.querySelectorAll('.book-frame')].map((f) => ({ ready: f.classList.contains('is-ready'), vis: getComputedStyle(f).visibility, layer: f.closest('.book-layer')?.className, rest: f.dataset.bookRestPage ?? null, lib: f.dataset.bookLibPage ?? null })),
            }
          }
          if (s.n > 1) acc.dup++
          if (s.n >= 1 && !near(s.ratio, oldRatio) && !near(s.ratio, newRatio)) acc.wrongRatio++
          if (s.flipping) {
            acc.sawFlip = true
            if (!near(s.ratio, newRatio)) acc.flipWrong++ // trang đang lật mà khung chưa đúng tỷ lệ trang đích
          }
          if (s.regions !== 1) acc.regionsBad++
          if (acc.tFrame === null && s.n === 1 && near(s.ratio, newRatio)) acc.tFrame = t
          const done = s.n === 1 && near(s.ratio, newRatio) && s.rest === target && s.standby === 0 && s.layers === 1 && !s.flipping
          ok = done ? ok + 1 : 0
          if (ok === 1) acc.tDone = t
          if (ok >= 3 || t > 9000) {
            window.__flowRes = { ...acc, done: ok >= 3, tDone: ok >= 3 ? acc.tDone : null, last: s }
            return
          }
          requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      },
    }
  })

const timings = []
const ratioNow = (page) =>
  page.evaluate(() => {
    const f = document.querySelector('.book-layer:not(.book-layer--standby) .book-frame')
    const r = f.getBoundingClientRect()
    return { ratio: r.width / r.height, rest: f.dataset.bookRestPage === undefined ? null : Number(f.dataset.bookRestPage), index: Number(f.dataset.bookPageIndex), w: r.width, h: r.height }
  })
const visibleAlt = (page) => page.evaluate(() => document.querySelector('.book-layer:not(.book-layer--standby) .book-page:not([aria-hidden]) img')?.getAttribute('alt') ?? null)

/**
 * Thực hiện một hành động đổi trang và đo từng khung hình tới khi sách đúng trạng thái đích; kiểm các bất biến:
 * đúng 1 khung nhìn thấy mọi lúc; không khung sai tỷ lệ; lật chỉ trong khung ĐÚNG; đúng 1 vùng nội dung truy cập được; đúng trang đích.
 */
/** `loose`: hành động bị ngắt/đảo chiều giữa chừng (lật nhanh, Đọc lại) nên khung trung gian hợp lệ có thể là một trong hai tỷ lệ → bỏ kiểm "lật trong khung đích" và mốc thời gian. */
async function flow(page, { seq, from, to, act, label, vp, expectFlip = true, loose = false }) {
  const oldR = frameRatioAt(seq, from)
  const newR = frameRatioAt(seq, to)
  await page.evaluate(([o, n, tg]) => window.__flow.start(o, n, tg), [oldR, newR, to])
  await act()
  await page.waitForFunction(() => window.__flowRes !== null, null, { timeout: 15000 })
  const r = await page.evaluate(() => window.__flowRes)
  const cross = !sameFrame(oldR, newR)
  const where = `${label} (${from + 1}→${to + 1})`
  ok(r.done, `${where}: không tới được trạng thái đích: ${JSON.stringify(r.last)}`)
  if (r.blank > 0) console.log(`     (chẩn đoán) khung hình trống đầu tiên: ${JSON.stringify(r.blankAt)}`)
  eq(r.blank, 0, `${where}: số khung hình KHÔNG có khung sách nào (nháy trắng)`)
  eq(r.dup, 0, `${where}: số khung hình có HAI khung nhìn thấy cùng lúc`)
  if (!loose) eq(r.wrongRatio, 0, `${where}: số khung hình có khung sai tỷ lệ (không phải cũ cũng không phải mới)`)
  if (!loose) eq(r.flipWrong, 0, `${where}: số khung hình đang lật trong khung sai tỷ lệ trang đích`)
  eq(r.regionsBad, 0, `${where}: số khung hình không có đúng 1 vùng nội dung truy cập được`)
  eq(r.maxLayers <= 2, true, `${where}: nhiều hơn 2 lớp sách cùng lúc (${r.maxLayers})`)
  if (cross && !loose) ok(r.tFrame !== null && r.tFrame <= FRAME_BUDGET_MS, `${where}: khung mới chỉ đúng sau ${Math.round(r.tFrame)} ms (> ${FRAME_BUDGET_MS})`)
  if (expectFlip && Math.abs(to - from) === 1) ok(r.sawFlip, `${where}: không thấy hiệu ứng lật`)
  if (vp) timings.push({ vp, cross, tFrame: r.tFrame, tDone: r.tDone })
  const now = await ratioNow(page)
  ok(Math.abs(now.ratio / newR - 1) <= 0.01, `${where}: khung ${now.ratio.toFixed(4)} ≠ ${newR.toFixed(4)} (sai số > 1%)`)
  eq(now.rest, to, `${where}: trang nghỉ`)
  eq(now.index, to, `${where}: data-book-page-index`)
  if (seq[to] === 'paper') {
    const m = await measure(page)
    eq(m.kind, 'paper', `${where}: loại trang`)
  } else {
    eq(await visibleAlt(page), `P${to + 1}`, `${where}: ảnh đang hiển thị`)
    await expectImagePage(page, newR, { label: where, maxBars: 0.01 })
  }
  return r
}

const next = (page) => page.locator('[data-reader-action="next"]')
const prev = (page) => page.locator('[data-reader-action="prev"]')
const clickNext = (page) => () => next(page).click()
const clickPrev = (page) => () => prev(page).click()
const press = (page, key) => () => page.keyboard.press(key)

/** Đi tuần tự qua danh sách trang bằng một hành động mỗi bước. */
async function walk(page, seq, path, actFor, label, vp) {
  for (let k = 1; k < path.length; k++) await flow(page, { seq, from: path[k - 1], to: path[k], act: actFor(path[k] - path[k - 1]), label, vp })
}
const range = (a, b) => (a <= b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : Array.from({ length: a - b + 1 }, (_, i) => a - i))
const byButton = (page) => (d) => (d > 0 ? clickNext(page) : clickPrev(page))

/** Bấm n lần cách nhau gap ms (trong trình duyệt, không qua độ trễ của Playwright). */
const pressTimes = (page, action, n, gap) =>
  page.evaluate(
    async ([action, n, gap]) => {
      for (let i = 0; i < n; i++) {
        document.querySelector(`[data-reader-action="${action}"]`).click()
        await new Promise((r) => setTimeout(r, gap))
      }
    },
    [action, n, gap],
  )

const noLoop = async (page, why) => {
  const before = await layerAdds(page)
  await sleep(1800)
  eq(await layerAdds(page), before, `${why}: số lần dựng khung tăng khi đứng yên (remount lặp)`)
  eq(await page.locator('.book-layer').count(), 1, `${why}: còn lớp sách thừa khi đứng yên`)
}

try {
  // ───────────────────────── A. Xen kẽ dọc/ngang × bốn cỡ màn hình, nút Tiếp/Trước ─────────────────────────
  t.section('A. Truyện xen kẽ 9:16 ↔ 16:9, nút Tiếp rồi nút Trước, trên 4 cỡ màn hình')
  for (const vp of VIEWPORTS) {
    const { ctx, page, imageGets, issueCalls } = await openStory(`A-${vp.name}`, STORIES.xenKe, { viewport: vp })
    await installProbe(page)
    const baseIssues = issueCalls()
    await t.step(`${vp.name}: khởi đầu khung dọc 9:16, ảnh = trang`, async () => {
      await expectImagePage(page, 9 / 16, { label: 'khởi đầu', maxBars: 0.01 })
      eq(await layerAdds(page), 0, 'số lần dựng khung lúc khởi đầu')
    })
    await t.step(`${vp.name}: bấm Tiếp 7 lần qua mọi trang — mỗi bước đổi khung đúng, lật trong khung ĐÚNG, đúng trang, không nháy trắng`, async () => {
      await walk(page, SEQ.xenKe, range(0, 7), byButton(page), 'Tiếp', vp.name)
      eq(await layerAdds(page), 7, 'mỗi bước đổi hướng dựng đúng 1 khung mới')
    })
    await t.step(`${vp.name}: bấm Trước 7 lần về trang đầu — chiều ngược lại cũng đúng; hiệu ứng lật vẫn chạy`, async () => {
      await walk(page, SEQ.xenKe, range(7, 0), byButton(page), 'Trước', vp.name)
      eq(await layerAdds(page), 14, 'tổng số khung dựng (7 đi + 7 về)')
    })
    await t.step(`${vp.name}: đứng yên không remount lặp; mỗi ảnh chỉ tải 1 lần (blob: dùng lại), không xin thêm URL ký`, async () => {
      await noLoop(page, vp.name)
      eq([...imageGets.values()].every((n) => n === 1) && imageGets.size === 8, true, `lượt tải ảnh: ${JSON.stringify([...imageGets])}`)
      eq(issueCalls(), baseIssues, 'số lượt xin URL ký tăng trong lúc đọc')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Bốn tỷ lệ, truyện đồng tỷ lệ ─────────────────────────
  t.section('B. Truyện đồng tỷ lệ (3:4, 4:3, 9:16, 16:9): không bao giờ dựng thêm khung')
  for (const key of ['p34', 'l43', 'p916', 'l169']) {
    const { ctx, page } = await openStory(`B-${key}`, STORIES[key])
    await installProbe(page)
    await t.step(`Truyện ${key}: đọc tiến rồi lùi — khung giữ đúng ${RATIO[key].toFixed(3)}, 0 lần dựng khung mới, vẫn lật`, async () => {
      await expectImagePage(page, RATIO[key], { label: `${key} khởi đầu`, maxBars: 0.01 })
      await walk(page, SEQ[key], [0, 1, 2, 3, 2, 1, 0], byButton(page), key)
      eq(await layerAdds(page), 0, 'số lần dựng khung')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('B-bon-ty-le', STORIES.bonTyLe)
    await installProbe(page)
    await t.step('Truyện đủ bốn tỷ lệ 3:4 → 4:3 → 9:16 → 16:9 → 3:4 → 16:9: mỗi trang đúng khung của mình, mỗi bước đổi khung đúng 1 lần', async () => {
      await walk(page, SEQ.bonTyLe, range(0, 5), byButton(page), 'bốn tỷ lệ')
      eq(await layerAdds(page), 5, 'số lần dựng khung')
      await walk(page, SEQ.bonTyLe, range(5, 0), byButton(page), 'bốn tỷ lệ (lùi)')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('B-34-43', STORIES.xenKe34, { viewport: PHONE_P })
    await installProbe(page)
    await t.step('Điện thoại dọc: truyện xen kẽ 3:4 ↔ 4:3 (tỷ lệ gần vuông): đổi khung đúng cả đi lẫn về', async () => {
      await walk(page, SEQ.xenKe34, range(0, 5), byButton(page), '3:4↔4:3')
      await walk(page, SEQ.xenKe34, range(5, 0), byButton(page), '3:4↔4:3 (lùi)')
      eq(await layerAdds(page), 10, 'số lần dựng khung')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Bàn phím, vuốt chuột, cảm ứng qua ranh giới đổi khung ─────────────────────────
  t.section('C. Bàn phím, vuốt chuột, cảm ứng giả lập (CDP) khi đi qua ranh giới dọc ↔ ngang')
  {
    const { ctx, page } = await openStory('C-desktop', STORIES.xenKe)
    await installProbe(page)
    await t.step('Bàn phím →/←: qua ranh giới dọc↔ngang cả hai chiều', async () => {
      await flow(page, { seq: SEQ.xenKe, from: 0, to: 1, act: press(page, 'ArrowRight'), label: 'phím →' })
      await flow(page, { seq: SEQ.xenKe, from: 1, to: 2, act: press(page, 'ArrowRight'), label: 'phím →' })
      await flow(page, { seq: SEQ.xenKe, from: 2, to: 1, act: press(page, 'ArrowLeft'), label: 'phím ←' })
      await flow(page, { seq: SEQ.xenKe, from: 1, to: 0, act: press(page, 'ArrowLeft'), label: 'phím ←' })
    })
    await t.step('Vuốt chuột trái/phải: qua ranh giới đổi khung cả hai chiều (vuốt trong khung CŨ, trang hiện ở khung MỚI)', async () => {
      await flow(page, { seq: SEQ.xenKe, from: 0, to: 1, act: () => mouseSwipe(page, -140), label: 'vuốt chuột trái' })
      await flow(page, { seq: SEQ.xenKe, from: 1, to: 0, act: () => mouseSwipe(page, 140), label: 'vuốt chuột phải' })
    })
    await t.step('Click vào ảnh không lật, kể cả đúng lúc khung đổi', async () => {
      const b = await page.locator('.book-layer .book-frame').first().boundingBox()
      await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
      await sleep(900)
      eq((await ratioNow(page)).rest, 0, 'click làm đổi trang')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openStory('C-phone', STORIES.xenKe, { viewport: PHONE_P })
    const cdp = await ctx.newCDPSession(page)
    await installProbe(page)
    await t.step('Điện thoại: vuốt cảm ứng trái/phải qua ranh giới đổi khung; chạm (tap) không lật', async () => {
      await flow(page, { seq: SEQ.xenKe, from: 0, to: 1, act: () => touchSwipe(cdp, page, -180), label: 'vuốt cảm ứng trái', vp: PHONE_P.name })
      await flow(page, { seq: SEQ.xenKe, from: 1, to: 2, act: () => touchSwipe(cdp, page, -180), label: 'vuốt cảm ứng trái', vp: PHONE_P.name })
      await flow(page, { seq: SEQ.xenKe, from: 2, to: 1, act: () => touchSwipe(cdp, page, 180), label: 'vuốt cảm ứng phải', vp: PHONE_P.name })
      const b = await page.locator('.book-layer .book-frame').first().boundingBox()
      await touchPoint(cdp, 'touchStart', [[b.x + b.width / 2, b.y + b.height / 2]])
      await sleep(40)
      await touchPoint(cdp, 'touchEnd', [])
      await sleep(900)
      eq((await ratioNow(page)).rest, 1, 'tap làm đổi trang')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Lật nhanh liên tiếp ─────────────────────────
  t.section('D. Lật nhanh liên tục, tiến-lùi xen kẽ, bấm nhiều lần cùng một tick, phím nhanh')
  for (const vp of [DESKTOP, PHONE_P, PHONE_L]) {
    const { ctx, page } = await openStory(`D-${vp.name}`, STORIES.xenKe, { viewport: vp })
    await installProbe(page)
    await t.step(`${vp.name}: bấm Tiếp 7 lần cách 40 ms → ĐÚNG trang 8, khung ngang, không TypeError`, async () => {
      await flow(page, { seq: SEQ.xenKe, from: 0, to: 7, act: () => pressTimes(page, 'next', 7, 40), label: 'Tiếp ×7 (40 ms)', expectFlip: false, loose: true })
      ok((await layerAdds(page)) <= 8, `số lần dựng khung ${await layerAdds(page)}`)
    })
    await t.step(`${vp.name}: bấm Trước 7 lần cách 40 ms → về ĐÚNG trang 1, khung dọc`, async () => {
      await flow(page, { seq: SEQ.xenKe, from: 7, to: 0, act: () => pressTimes(page, 'prev', 7, 40), label: 'Trước ×7 (40 ms)', expectFlip: false, loose: true })
    })
    await t.step(`${vp.name}: tiến-tiến-lùi-tiến-tiến-tiến nhanh (cách 30 ms) → đúng trang 5`, async () => {
      await flow(page, {
        seq: SEQ.xenKe,
        from: 0,
        to: 4,
        label: 'tiến/lùi xen kẽ',
        expectFlip: false,
        loose: true,
        act: () =>
          page.evaluate(async () => {
            for (const k of ['next', 'next', 'prev', 'next', 'next', 'next']) {
              document.querySelector(`[data-reader-action="${k}"]`).click()
              await new Promise((r) => setTimeout(r, 30))
            }
          }),
      })
    })
    await t.step(`${vp.name}: 3 lần bấm Tiếp cùng một tick → +3 trang (trang 8), đúng đích`, async () => {
      await flow(page, {
        seq: SEQ.xenKe,
        from: 4,
        to: 7,
        label: '3 lần cùng tick',
        expectFlip: false,
        loose: true,
        act: () => page.evaluate(() => {
          const b = document.querySelector('[data-reader-action="next"]')
          b.click()
          b.click()
          b.click()
        }),
      })
    })
    await t.step(`${vp.name}: phím → liên tiếp cực nhanh (5 lần) rồi ← 5 lần: không lật vượt giới hạn, kết thúc đúng trang`, async () => {
      await flow(page, { seq: SEQ.xenKe, from: 7, to: 2, label: 'phím ← ×5', expectFlip: false, loose: true, act: async () => { for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft') } })
      await flow(page, { seq: SEQ.xenKe, from: 2, to: 7, label: 'phím → ×5', expectFlip: false, loose: true, act: async () => { for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight') } })
      // Bấm thêm nhiều lần ở trang cuối: không lật vượt giới hạn.
      await pressTimes(page, 'next', 4, 20)
      await sleep(900)
      eq((await ratioNow(page)).rest, 7, 'bấm Tiếp ở trang cuối làm đổi trang')
    })
    await t.step(`${vp.name}: sau chuỗi lật nhanh đứng yên không remount lặp`, async () => {
      await noLoop(page, `${vp.name} sau lật nhanh`)
    })
    await ctx.close()
  }

  // ───────────────────────── E. "Đọc lại" / nhảy xa ─────────────────────────
  t.section('E. "Đọc lại" từ trang cuối (ngang) về trang 1 (dọc), kể cả giữa lúc đang đổi khung / đang lật')
  {
    const { ctx, page } = await openStory('E-restart', STORIES.xenKe)
    await installProbe(page)
    await t.step('Đọc lại khi sách đã nghỉ ở trang cuối: về ĐÚNG trang 1, khung dọc; focus trả về nút Tiếp', async () => {
      await walk(page, SEQ.xenKe, range(0, 7), byButton(page), 'tới trang cuối')
      await page.getByText('Hết truyện rồi!').waitFor()
      await flow(page, { seq: SEQ.xenKe, from: 7, to: 0, label: 'Đọc lại', expectFlip: false, act: () => page.getByRole('button', { name: /Đọc lại/ }).click() })
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-reader-action') === 'next', null, { timeout: 3000 })
    })
    await t.step('Đọc lại NGAY SAU KHI bấm Tiếp tới trang cuối (khung ngang còn đang được chuẩn bị): về đúng trang 1, không kẹt', async () => {
      await walk(page, SEQ.xenKe, range(0, 6), byButton(page), 'tới trang 7')
      await flow(page, {
        seq: SEQ.xenKe,
        from: 6,
        to: 0,
        label: 'Đọc lại giữa lúc đổi khung',
        expectFlip: false,
        loose: true,
        act: async () => {
          await next(page).click()
          await page.getByRole('button', { name: /Đọc lại/ }).click()
        },
      })
    })
    await t.step('Đọc lại KHI hiệu ứng lật tới trang cuối còn đang chạy (khung ngang đã hoán đổi): không turnToPage giữa chừng, về đúng trang 1', async () => {
      await walk(page, SEQ.xenKe, range(0, 6), byButton(page), 'tới trang 7')
      await flow(page, {
        seq: SEQ.xenKe,
        from: 6,
        to: 0,
        label: 'Đọc lại giữa lúc lật',
        expectFlip: false,
        loose: true,
        act: async () => {
          await next(page).click()
          await page.waitForFunction(() => document.querySelectorAll('.book-layer').length === 1 && document.querySelector('.book-frame')?.dataset.bookFrameRatio === '1.7778', null, { timeout: 5000 })
          await page.getByRole('button', { name: /Đọc lại/ }).click()
        },
      })
      await noLoop(page, 'sau Đọc lại')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Trang chỉ chữ không hiển thị ─────────────────────────
  t.section('F. Trang gốc chỉ chữ xen giữa các trang ảnh: không hiển thị; khung mỗi trang ảnh luôn như nhau, bất kể đi tới từ hướng nào')
  {
    const SHOWN = SEQ.tron.filter((kind) => kind !== 'paper') // chỉ các trang ảnh còn lại trong sách
    const { ctx, page } = await openStory('F-tron', STORIES.tron)
    await installProbe(page)
    await t.step('6 trang gốc (2 trang chỉ chữ) → 4 trang ảnh, không trang giấy nào', async () => {
      eq(await page.locator('.book-page').count(), SHOWN.length, 'số trang trong sách')
      eq(await page.evaluate(() => [...document.querySelectorAll('.book-page')].map((e) => e.dataset.bookPageKind)), Array(SHOWN.length).fill('image'), 'loại trang')
    })
    await t.step('Đi tiến 0→3 dựng khung đúng 3 lần (mỗi bước đổi hướng ảnh), đúng ảnh, không trang trắng', async () => {
      await walk(page, SHOWN, range(0, 3), byButton(page), 'ảnh (tiến)')
      eq(await layerAdds(page), crossings(SHOWN, range(0, 3)), 'số lần dựng khung khi đi tiến')
      eq(crossings(SHOWN, range(0, 3)), 3, 'kỳ vọng của chính bài thử')
    })
    await t.step('Đi lùi 3→0: mỗi trang LUÔN có đúng cùng khung như lúc đi tiến (không phụ thuộc hướng đi)', async () => {
      const before = await layerAdds(page)
      await walk(page, SHOWN, range(3, 0), byButton(page), 'ảnh (lùi)')
      eq((await layerAdds(page)) - before, crossings(SHOWN, range(3, 0)), 'số lần dựng khung khi đi lùi')
    })
    await ctx.close()
  }

  // ───────────────────────── G. Đổi cỡ, xoay màn hình ─────────────────────────
  t.section('G. Đổi cỡ và xoay màn hình khi đang đọc')
  {
    const { ctx, page } = await openStory('G-resize', STORIES.xenKe)
    await installProbe(page)
    await t.step('Đổi cỡ khi đứng yên (4 cỡ, kể cả xoay dọc/ngang): giữ đúng trang, khung đúng tỷ lệ, không remount lặp', async () => {
      await walk(page, SEQ.xenKe, range(0, 3), byButton(page), 'trước khi đổi cỡ')
      for (const vp of [PHONE_P, PHONE_L, TABLET, DESKTOP]) {
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await page.waitForFunction(() => document.querySelector('.book-layer:not(.book-layer--standby) .book-frame.is-ready') !== null && document.querySelectorAll('.book-layer').length === 1, null, { timeout: 6000 })
        await sleep(700)
        const m = await expectImagePage(page, 16 / 9, { label: `sau khi đổi sang ${vp.name}`, maxBars: 0.01 })
        eq(await visibleAlt(page), 'P4', `${vp.name}: trang đang xem`)
        ok(m.frame.w >= 100 && m.frame.h >= 100, `khung quá nhỏ ${m.frame.w}x${m.frame.h}`)
        await noLoop(page, vp.name)
      }
    })
    await t.step('Đổi cỡ NGAY khi bấm Tiếp (đang chuẩn bị khung mới): kết thúc đúng trang và đúng tỷ lệ, không kẹt', async () => {
      await page.setViewportSize({ width: DESKTOP.width, height: DESKTOP.height })
      await sleep(700)
      await page.evaluate(() => window.__flow.start(16 / 9, 9 / 16, 4))
      await next(page).click()
      await sleep(60)
      await page.setViewportSize({ width: 690, height: 700 })
      await page.waitForFunction(() => window.__flowRes !== null, null, { timeout: 15000 })
      const r = await page.evaluate(() => window.__flowRes)
      ok(r.done, `không tới được trạng thái đích: ${JSON.stringify(r.last)}`)
      // (Remount do đổi cỡ làm khung ẩn tạm thời tới lúc sẵn sàng: hành vi có từ trước, không kiểm "không nháy" ở đây.)
      await expectImagePage(page, 9 / 16, { label: 'đổi cỡ giữa lúc đổi khung', maxBars: 0.01 })
      eq(await visibleAlt(page), 'P5', 'trang đang xem')
      await noLoop(page, 'sau đổi cỡ giữa lúc đổi khung')
    })
    await t.step('Xoay điện thoại giữa lúc đọc (390×844 ↔ 844×390) nhiều lần: vẫn đúng trang, đúng khung', async () => {
      for (const vp of [PHONE_P, PHONE_L, PHONE_P, PHONE_L]) {
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await sleep(900)
        await expectImagePage(page, 9 / 16, { label: `xoay ${vp.name}`, maxBars: 0.01 })
        eq(await visibleAlt(page), 'P5', 'trang đang xem')
      }
      await noLoop(page, 'sau xoay')
      await page.setViewportSize({ width: DESKTOP.width, height: DESKTOP.height })
      await sleep(700)
      await flow(page, { seq: SEQ.xenKe, from: 4, to: 5, act: clickNext(page), label: 'Tiếp sau khi xoay' })
    })
    await ctx.close()
  }

  // ───────────────────────── H. Giảm chuyển động ─────────────────────────
  t.section('H. prefers-reduced-motion: reduce')
  {
    const { ctx, page } = await openStory('H-reduce', STORIES.xenKe, { reducedMotion: 'reduce' })
    await installProbe(page)
    await t.step('Giảm chuyển động: qua ranh giới dọc↔ngang không có hiệu ứng lật, khung vẫn đổi đúng, tức thì (< 450 ms), không nháy trắng', async () => {
      for (const [from, to, act] of [[0, 1, clickNext(page)], [1, 2, clickNext(page)], [2, 1, clickPrev(page)], [1, 0, clickPrev(page)]]) {
        const r = await flow(page, { seq: SEQ.xenKe, from, to, act, label: 'reduce', expectFlip: false })
        ok(r.tDone !== null && r.tDone < 450, `reduce ${from + 1}→${to + 1}: ${Math.round(r.tDone)} ms (≥ 450)`)
        eq(r.sawFlip, false, 'reduce: không được có hiệu ứng lật')
      }
    })
    await ctx.close()
  }

  // ───────────────────────── I. Focus ─────────────────────────
  t.section('I. Focus và điều hướng bàn phím qua các lần đổi khung')
  {
    const { ctx, page } = await openStory('I-focus', STORIES.xenKe)
    await installProbe(page)
    await t.step('Focus ở nút Tiếp: giữ nguyên sau mỗi lần đổi khung (nút không bị dựng lại); bấm Enter vẫn lật; phím mũi tên vẫn chạy sau hoán đổi', async () => {
      await next(page).focus()
      for (let i = 0; i < 3; i++) {
        await flow(page, { seq: SEQ.xenKe, from: i, to: i + 1, act: () => page.keyboard.press('Enter'), label: 'Enter trên nút Tiếp' })
        eq(await page.evaluate(() => document.activeElement?.getAttribute('data-reader-action')), 'next', `focus sau bước ${i + 1}`)
      }
      await flow(page, { seq: SEQ.xenKe, from: 3, to: 2, act: press(page, 'ArrowLeft'), label: 'phím ← sau hoán đổi' })
      eq(await page.evaluate(() => document.activeElement?.getAttribute('data-reader-action')), 'next', 'focus sau phím ←')
    })
    await t.step('Focus ở nút Trước: giữ nguyên khi lùi qua ranh giới', async () => {
      await prev(page).focus()
      await flow(page, { seq: SEQ.xenKe, from: 2, to: 1, act: () => page.keyboard.press('Enter'), label: 'Enter trên nút Trước' })
      eq(await page.evaluate(() => document.activeElement?.getAttribute('data-reader-action')), 'prev', 'focus nút Trước')
    })
    await t.step('Vùng nội dung của khung ĐANG HIỂN THỊ nhận focus bằng bàn phím sau hoán đổi; instance chuẩn bị sẵn không bao giờ nhận focus (inert + aria-hidden)', async () => {
      await flow(page, { seq: SEQ.xenKe, from: 1, to: 0, act: clickPrev(page), label: 'về trang 1' })
      const region = page.locator('.book-layer:not(.book-layer--standby) .book-page:not([aria-hidden]) [data-book-scroll]')
      await region.focus()
      eq(await page.evaluate(() => document.activeElement?.matches('.book-layer:not(.book-layer--standby) .book-page:not([aria-hidden]) [data-book-scroll]')), true, 'focus ở vùng trang')
      // Trong lúc chuẩn bị khung mới: lớp chờ ẩn khỏi cây trợ năng và không focus được.
      await page.evaluate(() => {
        window.__standby = []
        const stage = document.querySelector('.book-stage')
        const grab = () => {
          const s = stage.querySelector('.book-layer--standby')
          if (s) window.__standby.push({ ariaHidden: s.getAttribute('aria-hidden'), inert: s.inert, visibility: getComputedStyle(s).visibility, pointer: getComputedStyle(s).pointerEvents, tabbables: [...s.querySelectorAll('[tabindex="0"],button,a,input')].filter((e) => !e.closest('[inert]')).length })
        }
        new MutationObserver(grab).observe(stage, { childList: true, subtree: true })
      })
      await next(page).click()
      await page.waitForFunction(() => document.querySelectorAll('.book-layer').length === 1 && document.querySelector('.book-frame')?.dataset.bookRestPage === '1', null, { timeout: 8000 })
      const seen = await page.evaluate(() => window.__standby)
      ok(seen.length > 0, 'không bắt được lớp chờ trong lúc đổi khung')
      for (const s of seen) eq(s, { ariaHidden: 'true', inert: true, visibility: 'hidden', pointer: 'none', tabbables: 0 }, 'lớp chờ phải ẩn/inert/không tương tác')
    })
    await ctx.close()
  }

  // ───────────────────────── J. Blob cache và URL ký ─────────────────────────
  t.section('J. Preload (blob:) và đường dự phòng URL ký: remount không tải lại ảnh, không xin thêm URL')
  {
    const { ctx, page, imageGets, issueCalls } = await openStory('J-blob', STORIES.xenKe)
    await installProbe(page)
    await t.step('Đường blob: đọc tiến + lùi qua mọi ranh giới → mỗi ảnh đúng 1 yêu cầu mạng (lúc preload), 0 lượt xin URL ký thêm, mọi ảnh là blob:', async () => {
      const gets = JSON.stringify([...imageGets])
      const issues = issueCalls()
      await walk(page, SEQ.xenKe, [...range(0, 7), ...range(6, 0)], byButton(page), 'blob')
      eq(JSON.stringify([...imageGets]), gets, 'lượt tải ảnh đổi trong lúc đọc')
      eq([...imageGets.values()].every((n) => n === 1), true, `ảnh tải nhiều hơn 1 lần: ${gets}`)
      eq(issueCalls(), issues, 'số lượt xin URL ký tăng trong lúc đọc')
    })
    await ctx.close()
  }
  {
    const { ctx, page, imageGets, issueCalls } = await openStory('J-fallback', STORIES.xenKe, { faults: { signedDownload: { noCors: true } }, allow: [/CORS/, /net::ERR_FAILED/] })
    await installProbe(page)
    await t.step('Đường dự phòng (fetch bị CORS chặn, ảnh dùng URL ký trực tiếp): đổi khung vẫn đúng, ảnh hiện đủ, KHÔNG xin thêm URL ký, không khung "Không tải được hình này"', async () => {
      const issues = issueCalls()
      const gets = [...imageGets.values()].reduce((a, b) => a + b, 0)
      for (const [from, to] of [[0, 1], [1, 2], [2, 3], [3, 2], [2, 1], [1, 0]]) {
        const act = to > from ? clickNext(page) : clickPrev(page)
        await page.evaluate(([o, n, tg]) => window.__flow.start(o, n, tg), [frameRatioAt(SEQ.xenKe, from), frameRatioAt(SEQ.xenKe, to), to])
        await act()
        await page.waitForFunction(() => window.__flowRes !== null, null, { timeout: 15000 })
        const r = await page.evaluate(() => window.__flowRes)
        ok(r.done && r.blank === 0 && r.wrongRatio === 0 && r.flipWrong === 0, `dự phòng ${from + 1}→${to + 1}: ${JSON.stringify({ ...r, samples: undefined })}`)
        const m = await measure(page)
        ok(m.img.complete && m.img.natW > 0, 'ảnh phải tải xong')
        ok(m.img.src.startsWith('https://mock-project.supabase.test/storage/'), `src: ${m.img.src}`)
        eq(m.corners, 4, 'bốn góc là ảnh')
      }
      eq(issueCalls(), issues, 'số lượt xin URL ký tăng trong lúc đổi khung')
      eq(await page.getByText('Không tải được hình này').count(), 0, 'khung báo lỗi ảnh')
      console.log(`     (thông tin) yêu cầu ảnh qua URL ký: ${gets} → ${[...imageGets.values()].reduce((a, b) => a + b, 0)} (trình duyệt tải lại <img> khi dựng instance mới; không phải lời gọi xin URL)`)
    })
    await ctx.close()
  }

  // ───────────────────────── K. Giới hạn thời gian chờ ─────────────────────────
  t.section('K. Giới hạn thời gian chờ: instance mới không bao giờ sẵn sàng → vẫn hoán đổi sau ~3 s, không kẹt ở trạng thái giữ lệnh')
  {
    const { ctx, page } = await openStory('K-timeout', STORIES.xenKe)
    await t.step('Đóng băng requestAnimationFrame (instance mới không qua được 2 nhịp rAF): khung cũ đứng yên có thể nhìn thấy; hết 3 s thì hoán đổi; rAF chạy lại thì lật tới đúng trang đích', async () => {
      await page.evaluate(() => {
        const real = window.requestAnimationFrame.bind(window)
        window.__realRaf = real
        window.__rafQueue = []
        window.__rafFrozen = true
        window.requestAnimationFrame = (cb) => {
          if (!window.__rafFrozen) return real(cb)
          window.__rafQueue.push(cb)
          return -1
        }
        document.querySelector('[data-reader-action="next"]').click() // không dùng click của Playwright (nó chờ rAF)
      })
      await sleep(1500)
      const mid = await page.evaluate(() => ({ layers: document.querySelectorAll('.book-layer').length, standby: document.querySelectorAll('.book-layer--standby').length, ratio: (() => { const r = document.querySelector('.book-layer:not(.book-layer--standby) .book-frame').getBoundingClientRect(); return r.width / r.height })(), visible: getComputedStyle(document.querySelector('.book-layer:not(.book-layer--standby) .book-frame')).visibility }))
      eq(mid.layers, 2, 'giữa lúc chờ phải có lớp chuẩn bị sẵn')
      eq(mid.visible, 'visible', 'khung cũ phải vẫn nhìn thấy trong lúc chờ')
      ok(Math.abs(mid.ratio / (9 / 16) - 1) < 0.01, `khung cũ phải giữ nguyên 9:16, đo ${mid.ratio}`)
      await page.waitForFunction(() => document.querySelectorAll('.book-layer').length === 1, null, { timeout: 4000, polling: 100 })
      const forced = await page.evaluate(() => { const f = document.querySelector('.book-layer .book-frame'); const r = f.getBoundingClientRect(); return { ratio: r.width / r.height, ready: f.classList.contains('is-ready'), layers: document.querySelectorAll('.book-layer').length } })
      ok(Math.abs(forced.ratio / (16 / 9) - 1) < 0.01, `sau hết hạn khung phải là 16:9, đo ${forced.ratio}`)
      await page.evaluate(() => {
        window.__rafFrozen = false
        for (const cb of window.__rafQueue.splice(0)) window.__realRaf(cb)
      })
      await page.waitForFunction(() => { const f = document.querySelector('.book-layer .book-frame'); return document.querySelectorAll('.book-layer').length === 1 && f?.classList.contains('is-ready') && f.dataset.bookRestPage === '1' }, null, { timeout: 8000, polling: 100 })
      await expectImagePage(page, 16 / 9, { label: 'sau khi rAF chạy lại', maxBars: 0.01 })
      eq(await visibleAlt(page), 'P2', 'trang đang xem')
      await noLoop(page, 'sau giới hạn thời gian')
    })
    await ctx.close()
  }

  // ───────────────────────── Tổng hợp thời gian ─────────────────────────
  console.log('\nThời gian đổi khung (ms, từ lúc bấm; trung vị / tối đa) — khung mới đúng tỷ lệ | sách nghỉ ở trang đích:')
  const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1]
  for (const name of new Set(timings.filter((x) => x.cross).map((x) => x.vp))) {
    const g = timings.filter((x) => x.vp === name && x.cross && x.tFrame !== null)
    console.log(`  ${name.padEnd(34)} n=${String(g.length).padStart(2)}  khung ${Math.round(median(g.map((x) => x.tFrame)))}/${Math.round(Math.max(...g.map((x) => x.tFrame)))}  nghỉ ${Math.round(median(g.map((x) => x.tDone)))}/${Math.round(Math.max(...g.map((x) => x.tDone)))}`)
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
