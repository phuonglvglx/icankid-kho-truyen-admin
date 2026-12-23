// KIỂM THỬ TRÌNH DUYỆT cho VÒNG ĐỜI của thư viện lật sách (page-flip qua react-pageflip), backend GIẢ LẬP.
// Chứng minh bằng SỐ ĐO THẬT trong Chrome rằng khi BookViewer dựng lại/gỡ instance thì KHÔNG còn rò rỉ: mỗi instance chết trước đây để lại một vòng
// requestAnimationFrame chạy mãi và một listener window.resize (xem src/config/pageFlipPatch.ts + bookLifecycle.ts).
// Đo: số callback rAF mỗi giây (bộ đếm gắn bằng addInitScript), số listener `resize` THẬT đang gắn trên window (CDP DOMDebugger.getEventListeners,
// không phải số lần gọi addEventListener), số `.book-layer` còn trong DOM, số phần tử `.stf__block` đã tách khỏi DOM sau khi thu gom rác.
// Chạy trên HAI mục tiêu: máy chủ dev (có React StrictMode + đóng gói sẵn phụ thuộc bằng rolldown) và BẢN PRODUCTION thật (`vite build` + `vite preview`,
// không StrictMode, mã rút gọn) — bản vá phải có hiệu lực ở cả hai. Chọn mục tiêu: LIFECYCLE_TARGETS=dev | preview | dev,preview (mặc định cả hai).
// KHÔNG chứng minh: thiết bị thật; mức tiêu tốn CPU/pin (chỉ đếm vòng lặp và listener).
// Chạy: node e2e/book-lifecycle.e2e.mjs
import { buildStory } from './lib/bookStory.mjs'
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startPreview, startVite } from './lib/servers.mjs'

const TARGETS = (process.env.LIFECYCLE_TARGETS ?? 'dev,preview').split(',').map((x) => x.trim())
const PORTS = { dev: 5192, preview: 5193 }
const browser = await launch()
const t = createRunner('Vòng đời thư viện lật sách — không rò rỉ rAF/listener khi dựng lại và gỡ instance (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Truyện A: 8 trang ảnh xen kẽ 9:16 ↔ 16:9 (mỗi lần lật qua ranh giới = một lần dựng instance mới). Truyện B: 4 trang cùng tỷ lệ 3:4 (không dựng thêm).
const HUES = [[60, 120, 220], [40, 170, 90], [230, 160, 40], [150, 70, 200], [30, 160, 170], [200, 90, 120], [110, 110, 110], [90, 190, 60]]
const A = buildStory('lc-a', Array.from({ length: 8 }, (_, i) => [{ img: i % 2 === 0 ? [450, 800] : [800, 450], alt: `A${i + 1}`, fill: HUES[i] }]))
const B = buildStory('lc-b', Array.from({ length: 4 }, (_, i) => [{ img: [600, 800], alt: `B${i + 1}`, fill: HUES[i] }]))
const IMG_URL = '/storage/v1/object/sign/story-images/'

// ───────────────────────── Bộ đo ─────────────────────────
const raf = (page, ms = 2000) =>
  page.evaluate(async (span) => {
    const a = window.__raf
    await new Promise((resolve) => setTimeout(resolve, span))
    return Math.round(((window.__raf - a) * 1000) / span)
  }, ms)
async function resizeListeners(cdp) {
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'window' })
  const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId })
  await cdp.send('Runtime.releaseObject', { objectId: result.objectId }).catch(() => undefined)
  return listeners.filter((l) => l.type === 'resize').length
}
const layers = (page) => page.evaluate(() => document.querySelectorAll('.book-layer').length)
/** Số `.stf__block` (khung HTML của page-flip) ĐÃ TÁCH khỏi DOM mà vẫn còn sống sau khi thu gom rác: instance chết bị giữ lại. */
async function detachedBlocks(cdp) {
  await cdp.send('HeapProfiler.collectGarbage')
  const proto = await cdp.send('Runtime.evaluate', { expression: 'HTMLDivElement.prototype' })
  const objs = await cdp.send('Runtime.queryObjects', { prototypeObjectId: proto.result.objectId })
  const r = await cdp.send('Runtime.callFunctionOn', {
    objectId: objs.objects.objectId,
    functionDeclaration: 'function () { return this.filter((e) => e.classList.contains("stf__block") && !e.isConnected).length }',
    returnByValue: true,
  })
  return r.result.value
}
const visibleAlt = (page) => page.evaluate(() => document.querySelector('.book-layer:not(.book-layer--standby) .book-page:not([aria-hidden]) img')?.getAttribute('alt') ?? null)
/** Sách đã nghỉ ở trang `n`: đúng một lớp, sẵn sàng, không còn lớp chuẩn bị. */
const waitRest = (page, n) =>
  page.waitForFunction(
    (target) => {
      const l = document.querySelectorAll('.book-layer')
      const f = l.length === 1 ? l[0].querySelector('.book-frame') : null
      return !!f && f.classList.contains('is-ready') && f.dataset.bookRestPage === String(target)
    },
    n,
    { timeout: 10000, polling: 50 },
  )
const clickNext = (page) => page.locator('[data-reader-action="next"]').click()
const clickPrev = (page) => page.locator('[data-reader-action="prev"]').click()

for (const target of TARGETS) {
  const label = target === 'dev' ? 'máy chủ dev (React StrictMode)' : 'bản production (vite build + preview)'
  const server = target === 'dev' ? await startVite({ port: PORTS.dev, env: mockSupabaseEnv() }) : await startPreview({ port: PORTS.preview, env: mockSupabaseEnv() })
  try {
    const backend = createBackend()
    backend.seedPublishedStory(A)
    backend.seedPublishedStory(B)
    const ctx = await browser.newContext({ viewport: { width: 690, height: 800 } })
    await ctx.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
      t.state.problems.push(`[${target}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
      return route.abort()
    })
    await backend.attach(ctx)
    await ctx.addInitScript(() => {
      window.__raf = 0
      const real = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (cb) => {
        window.__raf++
        return real(cb)
      }
    })
    const page = await ctx.newPage()
    t.watch(page, target, [/Failed to load resource/, /mock-project\.supabase\.test/])
    const cdp = await ctx.newCDPSession(page)
    const imageGets = { count: 0 }
    page.on('request', (req) => {
      if (req.url().includes(IMG_URL)) imageGets.count++
    })
    const issueCalls = () => backend.state.calls.filter((c) => c.name === 'issue-story-image-url').length

    await page.goto(`${server.url}/`)
    await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
    await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
    await page.waitForURL(`${server.url}/library`)
    await page.waitForLoadState('networkidle').catch(() => undefined)
    await sleep(600)

    const enter = async (story) => {
      await page.getByRole('link', { name: new RegExp(story.title) }).first().click()
      await page.waitForURL(`${server.url}/story/${story.id}`)
      await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
      await sleep(700)
    }
    const leave = () => page.getByRole('link', { name: /Thư viện/ }).first().click().then(() => page.waitForURL(`${server.url}/library`))

    /** Mức nền đo được (điền dần): thư viện (chưa vào Reader) và Reader (một instance). */
    const level = { lib: null, reader: null }
    const checkReaderLevel = async (what) => {
      const r = await raf(page)
      const l = await resizeListeners(cdp)
      const n = await layers(page)
      ok(r >= 30 && r <= level.reader.raf * 1.35 + 5, `${what}: rAF/giây ${r} (một vòng ≈ ${level.reader.raf})`)
      eq(l, level.reader.listeners, `${what}: số listener resize`)
      eq(n, 1, `${what}: số .book-layer`)
      return { raf: r, listeners: l, layers: n }
    }
    const checkLibraryLevel = async (what) => {
      const r = await raf(page)
      const l = await resizeListeners(cdp)
      const n = await layers(page)
      ok(r <= level.lib.raf + 2, `${what}: rAF/giây ${r} (mức nền thư viện ${level.lib.raf})`)
      eq(l, level.lib.listeners, `${what}: số listener resize về mức nền`)
      eq(n, 0, `${what}: số .book-layer`)
    }

    t.section(`[${target}] ${label}`)

    await t.step('1. Trước khi vào Reader (thư viện): không có vòng rAF nào, không có sách', async () => {
      level.lib = { raf: await raf(page), listeners: await resizeListeners(cdp), layers: await layers(page) }
      ok(level.lib.raf <= 3, `thư viện không được chạy rAF liên tục: ${level.lib.raf}/giây`)
      eq(level.lib.layers, 0, 'số .book-layer')
      console.log(`     (đo) thư viện: rAF ${level.lib.raf}/giây, resize ${level.lib.listeners}, book-layer ${level.lib.layers}`)
    })

    let entryImageGets = 0
    let entryIssueCalls = 0
    await t.step('2. Vào Reader (một instance): đúng một vòng rAF (~60/giây), có thêm listener resize của thư viện, 1 book-layer', async () => {
      const g0 = imageGets.count
      const i0 = issueCalls()
      await enter(A)
      entryImageGets = imageGets.count - g0
      entryIssueCalls = issueCalls() - i0
      level.reader = { raf: await raf(page), listeners: await resizeListeners(cdp), layers: await layers(page) }
      ok(level.reader.raf >= 30 && level.reader.raf <= 90, `một instance phải chạy ~60 rAF/giây, đo ${level.reader.raf}`)
      ok(level.reader.listeners > level.lib.listeners, `phép đo phải THẤY listener của thư viện (${level.reader.listeners} so với nền ${level.lib.listeners}) — nếu không thì bài kiểm tra vô nghĩa`)
      eq(level.reader.layers, 1, 'số .book-layer')
      eq(entryImageGets, 8, 'mỗi ảnh đúng một yêu cầu mạng lúc vào truyện (preload)')
      eq(await visibleAlt(page), 'A1', 'trang đầu')
      console.log(`     (đo) Reader: rAF ${level.reader.raf}/giây, resize ${level.reader.listeners} (nền ${level.lib.listeners}), book-layer ${level.reader.layers}; ảnh ${entryImageGets}, xin URL ký ${entryIssueCalls}`)
    })

    await t.step('2b. BẰNG CHỨNG: mã page-flip mà trình duyệt thực sự tải (không phải tệp trên đĩa) đã mang bản vá vòng đời', async () => {
      const urls = await page.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((u) => /\.js(\?|$)/.test(u) && new URL(u).origin === location.origin))
      const hits = []
      for (const u of urls) {
        const text = await page.evaluate((url) => fetch(url).then((r) => r.text()), u)
        // Dấu vết của bản vá (tên thuộc tính không bị rút gọn): cờ dừng + hủy rAF, và guard timer init.
        if (/this\.stopped/.test(text) && /cancelAnimationFrame\(this\.rafId\)/.test(text) && /this\.destroyed/.test(text)) hits.push(u.replace(server.url, '').slice(0, 70))
      }
      ok(hits.length >= 1, `không module nào trong ${urls.length} tệp JS đã tải mang bản vá`)
      console.log(`     (bằng chứng) tệp đã tải mang bản vá: ${hits.join(', ')}`)
    })

    const afterEntry = { gets: 0, issue: 0 }
    await t.step('3. Lật tới trang 8 qua 7 lần ĐỔI TỶ LỆ: mỗi lần đúng trang, ở mức nền sau mỗi lần; sau 7 lần: rAF/resize/book-layer KHÔNG tăng', async () => {
      afterEntry.gets = imageGets.count
      afterEntry.issue = issueCalls()
      for (let i = 1; i <= 7; i++) {
        await clickNext(page)
        await waitRest(page, i)
        eq(await visibleAlt(page), `A${i + 1}`, `sau lần đổi ${i}`)
        await sleep(300)
      }
      const after7 = await checkReaderLevel('sau 7 lần đổi tỷ lệ')
      console.log(`     (đo) sau 7 lần: rAF ${after7.raf}/giây, resize ${after7.listeners}, book-layer ${after7.layers}`)
    })

    await t.step('4. Lật ngược về trang 1 (tổng cộng 14 lần đổi tỷ lệ): vẫn ở mức nền; lật hai chiều đúng trang; không tải lại ảnh, không xin thêm URL ký', async () => {
      for (let i = 6; i >= 0; i--) {
        await clickPrev(page)
        await waitRest(page, i)
        eq(await visibleAlt(page), `A${i + 1}`, `lùi về trang ${i + 1}`)
        await sleep(300)
      }
      const after14 = await checkReaderLevel('sau 14 lần đổi tỷ lệ')
      console.log(`     (đo) sau 14 lần: rAF ${after14.raf}/giây, resize ${after14.listeners}, book-layer ${after14.layers}`)
      eq(imageGets.count, afterEntry.gets, 'số yêu cầu ảnh sau 14 lần đổi khung (mỗi ảnh chỉ tải một lần)')
      eq(issueCalls(), afterEntry.issue, 'số lượt xin URL ký sau 14 lần đổi khung')
    })

    await t.step('5. Rời Reader bằng điều hướng SPA: rAF về 0, listener resize về mức nền, 0 book-layer', async () => {
      await leave()
      await sleep(800)
      await checkLibraryLevel('sau khi rời Reader')
    })

    await t.step('6. Vào lại Reader: trở về đúng mức Reader (không cộng dồn); lật tới/lui đúng trang; mỗi lần vào tải ảnh đúng như lần đầu', async () => {
      const g0 = imageGets.count
      const i0 = issueCalls()
      await enter(A)
      eq(imageGets.count - g0, entryImageGets, 'số yêu cầu ảnh của lần vào lại')
      // Bộ preload (không thuộc phạm vi bài này) có thể dùng lại URL ký đã xin ở lần vào trước nên lần vào lại có thể xin ít hơn, không bao giờ nhiều hơn.
      ok(issueCalls() - i0 <= entryIssueCalls, `lần vào lại xin ${issueCalls() - i0} lượt URL ký, nhiều hơn lần vào đầu (${entryIssueCalls})`)
      await checkReaderLevel('vào lại Reader')
      await clickNext(page)
      await waitRest(page, 1)
      eq(await visibleAlt(page), 'A2', 'lật tới sau khi vào lại')
      await clickPrev(page)
      await waitRest(page, 0)
      eq(await visibleAlt(page), 'A1', 'lật lui sau khi vào lại')
      await sleep(300)
      await checkReaderLevel('sau khi lật lại')
    })

    await t.step('7. Chu trình vào/ra Reader ba lần (mỗi lần lật qua ranh giới 3 lần): mức nền không đổi sau mỗi lần ra và mỗi lần vào', async () => {
      for (let round = 1; round <= 3; round++) {
        await leave()
        await sleep(600)
        await checkLibraryLevel(`vòng ${round}: sau khi ra`)
        await enter(A)
        for (let i = 1; i <= 3; i++) {
          await clickNext(page)
          await waitRest(page, i)
          eq(await visibleAlt(page), `A${i + 1}`, `vòng ${round}, lật ${i}`)
        }
        await sleep(400)
        await checkReaderLevel(`vòng ${round}: trong Reader sau 3 lần đổi khung`)
      }
    })

    await t.step('8. Rời Reader NGAY KHI đang chuẩn bị instance tỷ lệ mới (bấm Tiếp rồi rời sau ~30 ms): không còn vòng rAF/listener nào, không lỗi console', async () => {
      await leave()
      await sleep(500)
      await enter(A)
      await page.evaluate(() => {
        document.querySelector('[data-reader-action="next"]').click()
        setTimeout(() => [...document.querySelectorAll('a')].find((a) => /Thư viện/.test(a.textContent ?? ''))?.click(), 30)
      })
      await page.waitForURL(`${server.url}/library`)
      await sleep(1500)
      await checkLibraryLevel('rời giữa lúc chuẩn bị instance')
    })

    await t.step('9. Rời Reader NGAY KHI đang lật (truyện cùng tỷ lệ, lật giữa chừng ~120 ms): về mức nền, không lỗi', async () => {
      await enter(B)
      const rB = await raf(page)
      ok(rB >= 30, `truyện cùng tỷ lệ cũng phải có đúng một vòng rAF: ${rB}`)
      await page.evaluate(() => {
        document.querySelector('[data-reader-action="next"]').click()
        setTimeout(() => [...document.querySelectorAll('a')].find((a) => /Thư viện/.test(a.textContent ?? ''))?.click(), 120)
      })
      await page.waitForURL(`${server.url}/library`)
      await sleep(1500)
      await checkLibraryLevel('rời giữa lúc đang lật')
    })

    await t.step('10. Sau mọi chu trình: vào lại truyện A vẫn đúng mức Reader, lật hai chiều qua ranh giới đúng trang; không còn khung page-flip chết bị giữ lại', async () => {
      await enter(A)
      await checkReaderLevel('vào lại sau các lần ngắt giữa chừng')
      await clickNext(page)
      await waitRest(page, 1)
      eq(await visibleAlt(page), 'A2', 'lật tới')
      await clickPrev(page)
      await waitRest(page, 0)
      eq(await visibleAlt(page), 'A1', 'lật lui')
      await leave()
      await sleep(800)
      await checkLibraryLevel('cuối cùng, sau khi rời Reader')
      const detached = await detachedBlocks(cdp)
      console.log(`     (đo) khung .stf__block đã tách khỏi DOM nhưng chưa bị thu gom: ${detached}`)
      ok(detached <= 2, `${detached} khung page-flip chết còn bị giữ lại sau khi thu gom rác`)
    })

    await ctx.close()
  } finally {
    server.stop()
  }
}
await browser.close()
process.exit(t.finish() ? 0 : 1)
