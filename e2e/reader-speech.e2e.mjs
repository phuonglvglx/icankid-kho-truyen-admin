// KIỂM THỬ TRÌNH DUYỆT cho tính năng đọc truyện thành tiếng bằng Web Speech API (chế độ Supabase với backend GIẢ LẬP).
//
// QUAN TRỌNG – phép thử này dùng speechSynthesis/SpeechSynthesisUtterance GIẢ (tiêm bằng addInitScript) để quan sát CHÍNH XÁC logic của ứng dụng:
// khi nào gọi speak()/cancel()/pause()/resume(), đọc chữ nào, bằng giọng nào. Nó KHÔNG phát ra tiếng thật, KHÔNG chứng minh giọng tiếng Anh thật
// có trên thiết bị, KHÔNG thay thế việc thử trên Chrome desktop, Chrome Android, Safari iOS.
//
//  A. Không autoplay (kể cả khi mở truyện, lật trang, React StrictMode của máy chủ dev).
//  B. Đọc đúng trang hiện tại (theo thứ tự khối chữ, KHÔNG đọc alt ảnh, không đọc trang khác); giọng tiếng Anh (en-US); đọc xong KHÔNG lật trang, không đọc tiếp.
//  C. Lật trang/phím mũi tên/rời Reader/đổi truyện/pagehide/tab ẩn khi đang đọc → hủy; không tự đọc trang mới; callback muộn sau cancel vô hại.
//  D. Tạm dừng / tiếp tục / nghe lại (pause thật và thiết bị không có pause thật); bấm liên tiếp không tạo hai luồng đọc.
//  E. Không có giọng Anh → KHÔNG gọi speak() + lời nhắn đúng; giọng nạp muộn (voiceschanged) → không kết luận sớm; không hỗ trợ API → không lỗi.
//  F. Trang ảnh không có chữ → nút Nghe bị khóa (không phát, không lời nhắn); trang gốc trống không còn trang nào.
//  H. Lỗi có kiểm soát: speak()/constructor ném lỗi, onerror thật, KHÔNG callback nào (watchdog), giọng Anh biến mất giữa phiên → không treo "đang đọc",
//     có lời nhắn dễ hiểu, thử lại được; watchdog bị hủy khi đổi trang.
//  G. Bố cục: các nút ≥ 44×44, không chồng nhau, không tràn, không che sách ở mọi trạng thái; focus không rơi về <body>.
// Chạy: node e2e/reader-speech.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { buildStory } from './lib/bookStory.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5194
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Đọc truyện thành tiếng (Web Speech API GIẢ, backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const NO_VOICE = 'Thiết bị chưa có giọng đọc tiếng Anh. Bé hãy thử lại trên thiết bị khác nhé!'
const UNSUPPORTED = 'Thiết bị này chưa hỗ trợ đọc truyện thành tiếng. Bé vẫn đọc bằng mắt nhé!'

// GOOD = giọng tiếng Anh hợp lệ; OTHER = giọng KHÔNG phải tiếng Anh (cố ý là giọng Việt để chứng minh không bao giờ bị chọn).
const GOOD = { lang: 'en-US', name: 'English giả', localService: true }
const OTHER = { lang: 'vi-VN', name: 'Giọng Việt giả', localService: true }

// Sách CHỈ hiển thị ảnh, chữ chỉ để đọc: mỗi ảnh một trang, 5 trang gốc → 4 trang ảnh (trang gốc trống bị bỏ).
// Trang 1: ảnh + hai khối chữ · 2: chữ trước ảnh (có alt) · 3: chỉ ảnh (không chữ → Nghe bị khóa) · 4: trống (bỏ) · 5: ảnh + chữ
const STORY = buildStory('truyen-doc', [
  [{ img: [600, 800], alt: 'Ảnh trang một bí mật' }, 'Bé Na đi học sớm.', 'Trời hôm nay thật đẹp!'],
  ['Trang hai có chữ.', { img: [600, 800], alt: 'Con mèo xanh bí mật' }],
  [{ img: [600, 800], alt: 'Ảnh đứng một mình' }],
  [],
  [{ img: [600, 800], alt: 'Ảnh cuối bí mật' }, 'Trang năm đây.'],
])
const STORY_B = buildStory('truyen-khac', [['Truyện khác, trang một.'], ['Truyện khác, trang hai.']])
const PAGE1_TEXT = ['Bé Na đi học sớm.', 'Trời hôm nay thật đẹp!']

/** speechSynthesis + SpeechSynthesisUtterance GIẢ. Chạy trong trang trước mọi script của ứng dụng. */
function installFakeSpeech(cfg) {
  const log = { calls: [], texts: [], voices: [], rates: [] }
  let queue = []
  let paused = false
  let voices = cfg.voices
  const listeners = []
  const cfgRef = cfg
  class FakeUtterance {
    constructor(text) {
      if (cfgRef.ctorThrows) throw new Error('SpeechSynthesisUtterance lỗi (giả)')
      this.text = text
      this.lang = ''
      this.voice = null
      this.rate = 1
      this.pitch = 1
      this.volume = 1
      this.onstart = null
      this.onend = null
      this.onerror = null
    }
  }
  const synth = {
    get speaking() {
      return queue.length > 0
    },
    get pending() {
      return false
    },
    get paused() {
      return paused
    },
    speak(u) {
      log.calls.push('speak')
      log.texts.push(u.text)
      log.voices.push(u.voice ? u.voice.lang : null)
      log.rates.push(u.rate)
      if (cfgRef.speakThrows) throw new Error('speak() lỗi (giả)')
      // swallow: trình duyệt nhận lệnh nhưng im lặng hoàn toàn (không hàng đợi, không onstart/onend/onerror).
      if (cfgRef.swallow) return
      if (cfgRef.errorEvent) {
        setTimeout(() => u.onerror && u.onerror({ error: cfgRef.errorEvent }), 0)
        return
      }
      queue.push(u)
      // Giống trình duyệt thật: onstart tới bất đồng bộ ngay sau khi bắt đầu phát.
      setTimeout(() => {
        if (queue.includes(u) && u.onstart) u.onstart({})
      }, 0)
    },
    cancel() {
      log.calls.push('cancel')
      const dropped = queue
      queue = []
      // Giống trình duyệt thật: utterance bị hủy báo onerror("canceled") MUỘN (bất đồng bộ).
      if (cfg.cancelFiresError) for (const u of dropped) setTimeout(() => u.onerror && u.onerror({ error: 'canceled' }), 0)
    },
    pause() {
      log.calls.push('pause')
      if (cfg.nativePause) paused = true
    },
    resume() {
      log.calls.push('resume')
      paused = false
    },
    getVoices: () => voices,
    addEventListener(type, l) {
      if (type === 'voiceschanged') listeners.push(l)
    },
    removeEventListener(type, l) {
      const i = listeners.indexOf(l)
      if (i >= 0) listeners.splice(i, 1)
    },
  }
  window.__speech = {
    cfg: cfgRef,
    log,
    count: (name) => log.calls.filter((c) => c === name).length,
    queueLength: () => queue.length,
    listenerCount: () => listeners.length,
    /** Kết thúc MỘT utterance đang đọc (onend → ứng dụng đọc câu kế). */
    endOne() {
      const u = queue.shift()
      if (u && u.onend) u.onend({})
    },
    /** Đọc hết mọi thứ đang xếp hàng (mỗi onend sinh câu kế). */
    finishAll() {
      let guard = 0
      while (queue.length > 0 && guard++ < 200) {
        const u = queue.shift()
        if (u.onend) u.onend({})
      }
    },
    setVoices(next) {
      voices = next
      for (const l of [...listeners]) l()
    },
  }
  if (cfg.unsupported) {
    Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true })
    window.SpeechSynthesisUtterance = undefined
  } else {
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true })
    window.SpeechSynthesisUtterance = FakeUtterance
  }
}

const DEFAULT_CFG = { voices: [GOOD], nativePause: true, cancelFiresError: true, unsupported: false, swallow: false, speakThrows: false, ctorThrows: false, errorEvent: null }
const ERROR_NOTE = 'Chưa đọc được trang này. Bé thử lại nhé!'

async function openReader(tag, { cfg = {}, viewport = { width: 690, height: 800 }, touch = false, stories = [STORY], open = STORY.id } = {}) {
  const backend = createBackend()
  for (const s of stories) backend.seedPublishedStory(s)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
  await ctx.addInitScript(installFakeSpeech, { ...DEFAULT_CFG, ...cfg })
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
  if (open) await openStory(page, open, true)
  return { ctx, page }
}

/** Vào truyện. fresh=true: đi thẳng bằng URL (tải lại ứng dụng); false: bấm thẻ truyện trong thư viện (điều hướng SPA). */
async function openStory(page, id, fresh = false) {
  if (fresh) await page.goto(`${APP}/story/${id}`)
  else await page.locator(`a[href="/story/${id}"]`).click()
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.waitForTimeout(300)
}

const idx = (page) => page.locator('.book-frame').getAttribute('data-book-page-index').then(Number)
const settled = (page, i, timeout = 6000) =>
  page.waitForFunction(
    (target) => {
      const f = document.querySelector('.book-frame')
      const shown = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
      return f && Number(f.dataset.bookPageIndex) === target && shown.length === 1 && shown[0] === target && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === target)
    },
    i,
    { timeout },
  )
const speech = (page) => page.evaluate(() => ({ calls: [...window.__speech.log.calls], texts: [...window.__speech.log.texts], voices: [...window.__speech.log.voices], rates: [...window.__speech.log.rates], queue: window.__speech.queueLength() }))
const count = (page, name) => page.evaluate((n) => window.__speech.count(n), name)
const listenBtn = (page) => page.locator('[data-speech-primary]')
const replayBtn = (page) => page.locator('[data-speech-action="replay"]')
const nextBtn = (page) => page.locator('[data-reader-action="next"]')
const prevBtn = (page) => page.locator('[data-reader-action="prev"]')
const listenLabel = (page) => listenBtn(page).getAttribute('aria-label')
const note = (page) => page.locator('[data-testid="speech-note"]')
const finishAll = (page) => page.evaluate(() => window.__speech.finishAll())
const next = async (page) => {
  const i = await idx(page)
  await nextBtn(page).click()
  await settled(page, i + 1)
}
const goTo = async (page, target) => {
  while ((await idx(page)) < target) await next(page)
}
const active = (page) => page.evaluate(() => ({ speech: document.activeElement?.getAttribute?.('data-speech-primary') !== null && document.activeElement?.hasAttribute?.('data-speech-primary'), action: document.activeElement?.getAttribute?.('data-reader-action'), label: document.activeElement?.getAttribute?.('aria-label'), tag: document.activeElement?.tagName }))

try {
  // ───────────────────────── A. Không autoplay ─────────────────────────
  t.section('A. Không autoplay')
  {
    const { ctx, page } = await openReader('A')
    await t.step('mở truyện (React StrictMode của máy chủ dev) rồi chờ lâu hơn thời gian chờ giọng: KHÔNG speak(), KHÔNG cancel()', async () => {
      await sleep(3600)
      const s = await speech(page)
      eq(s.calls, [], 'không lệnh nào tới speechSynthesis')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn nút')
      eq(await replayBtn(page).count(), 0, 'chưa có nút Nghe lại')
    })
    await t.step('lật qua mọi trang bằng nút Tiếp/Trước: vẫn KHÔNG speak() và KHÔNG cancel()', async () => {
      await goTo(page, 3)
      await prevBtn(page).click()
      await settled(page, 2)
      eq((await speech(page)).calls, [], 'lệnh tới speechSynthesis')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Đọc đúng trang ─────────────────────────
  t.section('B. Chỉ đọc đúng trang hiện tại; giọng tiếng Anh (en-US); đọc xong không lật trang')
  {
    const { ctx, page } = await openReader('B')
    await t.step('bấm Nghe ở trang 1: đọc đúng hai khối chữ theo thứ tự, giọng en-US, tốc độ vừa phải; nhãn đổi thành "Tạm dừng đọc", xuất hiện "Nghe lại trang này"', async () => {
      await listenBtn(page).click()
      const s = await speech(page)
      eq(s.texts, [PAGE1_TEXT[0]], 'câu đầu (các câu sau chỉ phát khi câu trước xong)')
      eq(s.voices, ['en-US'], 'giọng')
      ok(s.rates[0] > 0.5 && s.rates[0] < 1, `tốc độ ${s.rates[0]}`)
      eq(await listenLabel(page), 'Tạm dừng đọc', 'nhãn')
      eq(await replayBtn(page).count(), 1, 'nút Nghe lại')
      eq(await page.locator('[data-testid="speech-status"]').textContent(), 'Đang đọc trang này', 'thông báo trạng thái')
    })
    await t.step('đọc hết: đã đọc đủ hai câu của trang 1, KHÔNG lật trang, KHÔNG đọc thêm, nhãn về "Nghe trang này"', async () => {
      await finishAll(page)
      const s = await speech(page)
      eq(s.texts, PAGE1_TEXT, 'các câu đã đọc')
      await sleep(1200) // đủ thời gian cho một lần lật (600 ms) nếu có lật nhầm
      eq(await idx(page), 0, 'trang hiện tại')
      eq((await speech(page)).texts, PAGE1_TEXT, 'không đọc thêm')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn sau khi đọc xong')
      eq(await page.locator('[data-testid="speech-status"]').textContent(), 'Đã đọc xong trang này', 'thông báo')
      eq(await replayBtn(page).count(), 1, '"Nghe lại" vẫn còn sau khi đọc xong')
    })
    await t.step('sang trang 2 (chữ + ảnh có alt): KHÔNG tự đọc; bấm Nghe chỉ đọc chữ của trang 2, KHÔNG đọc alt ảnh, không lẫn trang 1', async () => {
      const before = (await speech(page)).texts.length
      await next(page)
      await sleep(600)
      eq((await speech(page)).texts.length, before, 'tự đọc sau khi lật')
      eq(await replayBtn(page).count(), 0, 'trạng thái về idle (không còn Nghe lại)')
      await listenBtn(page).click()
      await finishAll(page)
      const all = (await speech(page)).texts.slice(before)
      eq(all, ['Trang hai có chữ.'], 'chữ đã đọc ở trang 2')
      ok(!all.join(' ').includes('mèo'), 'đã đọc alt của ảnh')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Hủy khi đổi trang / rời Reader ─────────────────────────
  t.section('C. Đổi trang, phím, rời Reader, đổi truyện, pagehide, tab ẩn → hủy giọng cũ')
  {
    const { ctx, page } = await openReader('C', { stories: [STORY, STORY_B] })
    await t.step('đang đọc mà bấm Tiếp: cancel(), nhãn về "Nghe trang này", callback canceled muộn vô hại, KHÔNG tự đọc trang 2', async () => {
      await listenBtn(page).click()
      eq(await count(page, 'speak'), 1, 'đang đọc')
      await next(page)
      await sleep(500) // cho onerror("canceled") muộn của utterance cũ chạy
      const s = await speech(page)
      eq(s.calls, ['speak', 'cancel'], 'chuỗi lệnh')
      eq(s.queue, 0, 'hàng đợi')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      eq(await replayBtn(page).count(), 0, 'Nghe lại biến mất')
    })
    await t.step('đang đọc mà bấm phím → (ở trang 2): cancel(), sang trang 3, không đọc trang 3', async () => {
      await listenBtn(page).click()
      const speaks = await count(page, 'speak')
      await page.keyboard.press('ArrowRight')
      await settled(page, 2)
      await sleep(400)
      eq(await count(page, 'cancel'), 2, 'số lần cancel')
      eq(await count(page, 'speak'), speaks, 'không speak thêm')
      eq((await speech(page)).queue, 0, 'hàng đợi')
    })
    await t.step('đang đọc mà bấm Trước (quay về trang 2) → hủy; mọi hàng đợi trống', async () => {
      await prevBtn(page).click()
      await settled(page, 1)
      await listenBtn(page).click()
      const c = await count(page, 'cancel')
      await prevBtn(page).click()
      await settled(page, 0)
      await sleep(300)
      eq(await count(page, 'cancel'), c + 1, 'cancel khi lật về')
      eq((await speech(page)).queue, 0, 'hàng đợi')
    })
    await t.step('rời Reader bằng "← Thư viện" khi đang đọc: cancel(), không còn tiếng, gỡ listener voiceschanged', async () => {
      await listenBtn(page).click()
      const c = await count(page, 'cancel')
      await page.locator('.reader-fit').getByRole('link', { name: /Thư viện/ }).click()
      await page.waitForURL(`${APP}/library`)
      await sleep(300)
      eq(await count(page, 'cancel'), c + 1, 'cancel khi rời')
      eq((await speech(page)).queue, 0, 'hàng đợi')
      eq(await page.evaluate(() => window.__speech.listenerCount()), 0, 'listener voiceschanged còn sót')
    })
    await t.step('đổi sang truyện khác (SPA): truyện mới KHÔNG tự đọc; vào lại truyện cũ thì ở trạng thái sẵn sàng', async () => {
      const speaks = await count(page, 'speak')
      await openStory(page, STORY_B.id)
      await sleep(3600)
      eq(await count(page, 'speak'), speaks, 'tự đọc ở truyện mới')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      await listenBtn(page).click()
      eq((await speech(page)).texts.at(-1), 'Truyện khác, trang một.', 'chỉ đọc chữ của truyện mới')
      // đổi truyện NGAY khi đang đọc
      const c = await count(page, 'cancel')
      await page.locator('.reader-fit').getByRole('link', { name: /Thư viện/ }).click()
      await page.waitForURL(`${APP}/library`)
      await sleep(200)
      eq(await count(page, 'cancel'), c + 1, 'cancel khi đổi truyện')
      eq((await speech(page)).queue, 0, 'hàng đợi')
    })
    await t.step('sự kiện pagehide khi đang đọc → cancel()', async () => {
      await openStory(page, STORY.id)
      await listenBtn(page).click()
      const c = await count(page, 'cancel')
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
      await sleep(200)
      eq(await count(page, 'cancel'), c + 1, 'cancel khi pagehide')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
    })
    await t.step('tab bị ẩn (visibilitychange → hidden) khi đang đọc → cancel(); không tự đọc lại khi hiện lại', async () => {
      await listenBtn(page).click()
      const c = await count(page, 'cancel')
      const speaks = await count(page, 'speak')
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await sleep(200)
      eq(await count(page, 'cancel'), c + 1, 'cancel khi tab ẩn')
      await page.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await sleep(300)
      eq(await count(page, 'speak'), speaks, 'tự đọc lại khi hiện lại tab')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Tạm dừng / tiếp tục / nghe lại ─────────────────────────
  t.section('D. Tạm dừng, tiếp tục, nghe lại; bấm liên tiếp')
  {
    const { ctx, page } = await openReader('D')
    await t.step('Nghe → Tạm dừng (pause thật) → Tiếp tục (resume thật): đúng lệnh, không đọc lại, nhãn đúng', async () => {
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'nhãn khi đọc')
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tiếp tục nghe', 'nhãn khi tạm dừng')
      eq(await page.locator('[data-testid="speech-status"]').textContent(), 'Đã tạm dừng đọc', 'thông báo')
      await sleep(500)
      eq(await count(page, 'pause'), 1, 'số lần pause')
      eq(await count(page, 'cancel'), 0, 'pause thật không được hủy')
      await listenBtn(page).click()
      eq(await count(page, 'resume'), 1, 'số lần resume')
      eq(await listenLabel(page), 'Tạm dừng đọc', 'nhãn sau khi tiếp tục')
      await sleep(500)
      eq(await count(page, 'speak'), 1, 'không đọc lại khi tiếp tục')
    })
    await t.step('Nghe lại: hủy luồng cũ rồi đọc lại từ câu đầu; chỉ một luồng', async () => {
      await replayBtn(page).click()
      const s = await speech(page)
      eq(s.texts, [PAGE1_TEXT[0], PAGE1_TEXT[0]], 'đọc lại từ đầu')
      eq(s.queue, 1, 'một luồng')
      await finishAll(page)
      eq((await speech(page)).texts, [PAGE1_TEXT[0], PAGE1_TEXT[0], PAGE1_TEXT[1]], 'hết trang')
      await replayBtn(page).click() // nghe lại sau khi đã đọc xong
      eq((await speech(page)).texts.at(-1), PAGE1_TEXT[0], 'nghe lại sau khi xong')
    })
    await t.step('bấm Nghe/Nghe lại liên tiếp thật nhanh (12 lần trong một tick): luôn chỉ MỘT luồng; đọc xong đúng một lượt, không câu trùng', async () => {
      await page.evaluate(() => {
        const replay = document.querySelector('[data-speech-action="replay"]')
        for (let i = 0; i < 12; i++) replay.click()
      })
      await sleep(400) // cho các onerror("canceled") muộn chạy
      eq((await speech(page)).queue, 1, 'số luồng đang xếp hàng')
      const before = (await speech(page)).texts.length
      await finishAll(page)
      const after = (await speech(page)).texts.slice(before)
      eq(after, [PAGE1_TEXT[1]], 'phần còn lại của luồng cuối cùng')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('D2', { cfg: { nativePause: false } })
    await t.step('thiết bị KHÔNG có pause thật: tạm dừng = dừng hẳn; tiếp tục = đọc lại từ câu đang đọc (không từ đầu trang), không gọi resume()', async () => {
      await listenBtn(page).click()
      await page.evaluate(() => window.__speech.endOne()) // câu 1 xong → đang đọc câu 2
      eq((await speech(page)).texts, PAGE1_TEXT, 'đang ở câu 2')
      await listenBtn(page).click() // Tạm dừng
      eq(await listenLabel(page), 'Tiếp tục nghe', 'nhãn khi tạm dừng')
      await sleep(600) // quá thời gian kiểm tra pause (250 ms): thiết bị không làm theo → dừng hẳn
      eq(await count(page, 'pause'), 1, 'đã thử pause thật')
      eq(await count(page, 'cancel'), 1, 'dừng hẳn vì pause không có tác dụng')
      eq((await speech(page)).queue, 0, 'không còn tiếng')
      await listenBtn(page).click() // Tiếp tục
      const s = await speech(page)
      eq(s.texts.at(-1), PAGE1_TEXT[1], 'đọc lại câu đang đọc')
      eq(s.texts.length, 3, 'không đọc lại từ đầu trang')
      eq(await count(page, 'resume'), 0, 'không dùng resume()')
      eq(await listenLabel(page), 'Tạm dừng đọc', 'nhãn')
    })
    await ctx.close()
  }

  // ───────────────────────── E. Giọng tiếng Anh ─────────────────────────
  t.section('E. Không có giọng Anh (chỉ có giọng Việt/khác), giọng nạp muộn, không hỗ trợ API')
  {
    const { ctx, page } = await openReader('E1', { cfg: { voices: [OTHER] } })
    await t.step('chỉ có giọng KHÔNG phải tiếng Anh (giọng Việt): bấm Nghe → KHÔNG speak() (không dùng giọng mặc định/giọng Việt); sau thời gian chờ hiện đúng lời nhắn', async () => {
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Chờ chút, đang chuẩn bị giọng đọc', 'đang chờ danh sách giọng, chưa kết luận sớm')
      const wait = await listenBtn(page).evaluate((b) => ({ visible: [...b.querySelectorAll('span:not([aria-hidden])')].filter((e) => e.offsetParent !== null).map((e) => e.textContent.trim()).join(' '), name: b.getAttribute('aria-label'), busy: b.getAttribute('aria-busy') }))
      ok(wait.visible !== '' && wait.name.toLowerCase().includes(wait.visible.toLowerCase()), `chữ hiển thị "${wait.visible}" phải nằm trong tên truy cập "${wait.name}"`)
      eq(wait.busy, 'true', 'aria-busy khi chờ giọng')
      eq(await note(page).count(), 0, 'chưa kết luận thiếu giọng quá sớm')
      await page.waitForSelector('[data-testid="speech-note"]', { timeout: 6000 })
      eq((await note(page).textContent()).trim(), NO_VOICE, 'lời nhắn')
      eq(await count(page, 'speak'), 0, 'số lần speak')
      eq(await listenLabel(page), 'Nghe trang này', 'nút về trạng thái bình thường')
    })
    await t.step('bấm lại sau khi đã biết thiếu giọng: hiện lại lời nhắn, vẫn không speak(); lật trang rồi quay lại vẫn vậy', async () => {
      await page.waitForSelector('[data-testid="speech-note"]', { state: 'detached', timeout: 8000 })
      await listenBtn(page).click()
      eq((await note(page).textContent()).trim(), NO_VOICE, 'lời nhắn lần hai')
      await next(page)
      eq(await note(page).count(), 0, 'lời nhắn của trang cũ không theo sang trang mới')
      await listenBtn(page).click()
      eq((await note(page).textContent()).trim(), NO_VOICE, 'lời nhắn ở trang 2')
      eq(await count(page, 'speak'), 0, 'số lần speak')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('E2', { cfg: { voices: [] } })
    await t.step('danh sách giọng nạp muộn: bấm Nghe lúc chưa có giọng → chờ; voiceschanged mang giọng Anh tới → mới đọc (không kết luận thiếu giọng sớm)', async () => {
      await listenBtn(page).click()
      await sleep(1500)
      eq(await count(page, 'speak'), 0, 'chưa có giọng thì chưa speak')
      eq(await note(page).count(), 0, 'chưa báo thiếu giọng')
      await page.evaluate((voices) => window.__speech.setVoices(voices), [OTHER, GOOD])
      await page.waitForFunction(() => window.__speech.count('speak') === 1, null, { timeout: 3000 })
      eq((await speech(page)).voices, ['en-US'], 'giọng đã chọn')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('E3', { cfg: { voices: [{ lang: 'en-US', name: 'Mạng', localService: false }, { lang: 'en_GB', name: 'Máy', localService: true }, { lang: 'vi-VN', name: 'Việt', localService: true }] } })
    await t.step('nhiều giọng (Anh mạng + Anh cài trong máy + Việt): chọn giọng Anh cài trong máy, không bao giờ giọng Việt', async () => {
      await sleep(300)
      await listenBtn(page).click()
      eq((await speech(page)).voices, ['en_GB'], 'giọng (lang đúng như voice.lang đã chọn)')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('E4', { cfg: { unsupported: true } })
    await t.step('trình duyệt KHÔNG có Web Speech API: Reader vẫn dùng bình thường (không lỗi console/pageerror); Nghe hiện lời nhắn thân thiện', async () => {
      await listenBtn(page).click()
      eq((await note(page).textContent()).trim(), UNSUPPORTED, 'lời nhắn')
      await next(page)
      await prevBtn(page).click()
      await settled(page, 0)
      eq(await idx(page), 0, 'vẫn lật trang được')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Trang không có chữ ─────────────────────────
  t.section('F. Trang ảnh không có chữ: nút Nghe bị khóa, không phát; trang gốc trống không hiển thị')
  {
    const { ctx, page } = await openReader('F')
    await t.step('5 trang gốc → 4 trang ảnh (trang gốc trống bị bỏ); trang có chữ: Nghe dùng được (không aria-disabled)', async () => {
      eq(await page.locator('[data-testid="reader-controls"]').getByText(/^Trang \d+\/\d+$/).textContent(), 'Trang 1/4', 'bộ đếm')
      eq(await listenBtn(page).getAttribute('aria-disabled'), null, 'Nghe ở trang có chữ')
    })
    await t.step('trang chỉ có ảnh: Nghe bị khóa (aria-disabled), bấm KHÔNG speak()/cancel(), không có Nghe lại, không có lời nhắn', async () => {
      await goTo(page, 2)
      eq(await listenBtn(page).getAttribute('aria-disabled'), 'true', 'aria-disabled')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn vẫn là Nghe')
      await listenBtn(page).click({ force: true }).catch(() => {})
      await sleep(300)
      eq(await count(page, 'speak'), 0, 'số lần speak')
      eq(await count(page, 'cancel'), 0, 'số lần cancel')
      eq(await replayBtn(page).count(), 0, 'nút Nghe lại')
      eq(await note(page).count(), 0, 'lời nhắn')
      // Lý do khóa phải tiếp cận được bằng trợ năng (không chỉ tooltip): aria-describedby → dòng visually-hidden
      const reason = await listenBtn(page).evaluate((el) => {
        const id = el.getAttribute('aria-describedby')
        const target = id ? document.getElementById(id) : null
        return target ? { text: target.textContent.trim(), w: target.getBoundingClientRect().width } : null
      })
      ok(reason !== null && reason.text.includes('chưa có chữ để đọc'), `lý do khóa: ${JSON.stringify(reason)}`)
      ok(reason.w <= 1.5, 'lý do phải là visually-hidden')
    })
    await t.step('trang có chữ kế tiếp: nút Nghe mở khóa, bấm Nghe đọc đúng chữ trang đó (không đọc alt)', async () => {
      await next(page)
      eq(await listenBtn(page).getAttribute('aria-disabled'), null, 'Nghe được mở khóa')
      eq(await listenBtn(page).getAttribute('aria-describedby'), null, 'hết lý do khóa khi mở khóa')
      await listenBtn(page).click()
      eq((await speech(page)).texts, ['Trang năm đây.'], 'chữ trang 5')
    })
    await ctx.close()
  }

  // ───────────────────────── H. Lỗi có kiểm soát và watchdog ─────────────────────────
  t.section('H. speak()/constructor ném lỗi, onerror, KHÔNG có callback nào, mất giọng Anh giữa phiên: không treo, có lời nhắn, thử lại được')
  {
    const { ctx, page } = await openReader('H1')
    await t.step('speak() ném lỗi: lời nhắn lỗi dễ hiểu, nút về "Nghe trang này", không "đang đọc" giả, không lỗi console; sửa xong thì Nghe lại được', async () => {
      await page.evaluate(() => (window.__speech.cfg.speakThrows = true))
      await listenBtn(page).click()
      eq((await note(page).textContent()).trim(), ERROR_NOTE, 'lời nhắn')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      eq(await replayBtn(page).count(), 0, 'không có Nghe lại giả')
      eq((await speech(page)).queue, 0, 'hàng đợi')
      await page.evaluate(() => (window.__speech.cfg.speakThrows = false))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đọc được sau khi thử lại')
      eq(await note(page).count(), 0, 'lời nhắn lỗi biến mất khi thử lại')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H2')
    await t.step('SpeechSynthesisUtterance ném lỗi khi tạo: lời nhắn lỗi, KHÔNG gọi speak(), không treo, không pageerror; thử lại được', async () => {
      await page.evaluate(() => (window.__speech.cfg.ctorThrows = true))
      await listenBtn(page).click()
      eq((await note(page).textContent()).trim(), ERROR_NOTE, 'lời nhắn')
      eq(await count(page, 'speak'), 0, 'không speak')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      await page.evaluate(() => (window.__speech.cfg.ctorThrows = false))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đọc được sau khi thử lại')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H3')
    await t.step('trình duyệt báo onerror thật (synthesis-failed): lời nhắn lỗi, dọn hàng đợi, không treo; thử lại được', async () => {
      await page.evaluate(() => (window.__speech.cfg.errorEvent = 'synthesis-failed'))
      await listenBtn(page).click()
      await page.waitForSelector('[data-testid="speech-note"]', { timeout: 3000 })
      eq((await note(page).textContent()).trim(), ERROR_NOTE, 'lời nhắn')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      eq(await replayBtn(page).count(), 0, 'không có Nghe lại')
      await page.evaluate(() => (window.__speech.cfg.errorEvent = null))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đọc được sau khi thử lại')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H4')
    await t.step('WATCHDOG: speak() nhận lệnh nhưng KHÔNG có onstart/onend/onerror nào → chưa lỗi oan sớm; quá hạn thì hủy phiên + lời nhắn lỗi + về "Nghe trang này" (không treo "đang đọc")', async () => {
      await page.evaluate(() => (window.__speech.cfg.swallow = true))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đang chờ tín hiệu')
      await sleep(5000)
      eq(await listenLabel(page), 'Tạm dừng đọc', 'sau 5 s vẫn chờ (giọng khởi động chậm không bị báo lỗi oan)')
      eq(await note(page).count(), 0, 'chưa có lời nhắn lỗi sớm')
      await page.waitForSelector('[data-testid="speech-note"]', { timeout: 8000 })
      eq((await note(page).textContent()).trim(), ERROR_NOTE, 'lời nhắn')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn sau khi hết hạn')
      eq(await replayBtn(page).count(), 0, 'không còn Nghe lại')
      ok((await count(page, 'cancel')) >= 1, 'đã hủy phiên')
      eq(await count(page, 'speak'), 1, 'không tự đọc lại')
    })
    await t.step('sau khi watchdog báo lỗi: bấm Nghe thử lại được khi trình duyệt hoạt động trở lại', async () => {
      await page.evaluate(() => (window.__speech.cfg.swallow = false))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đang đọc')
      eq(await note(page).count(), 0, 'lời nhắn lỗi biến mất')
      await finishAll(page)
      eq((await speech(page)).texts.slice(-2), PAGE1_TEXT, 'đọc đủ trang')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H5')
    await t.step('watchdog bị HỦY khi đổi trang: lật trang khi đang chờ → không bao giờ có lỗi muộn, không tự đọc', async () => {
      await page.evaluate(() => (window.__speech.cfg.swallow = true))
      await listenBtn(page).click()
      await sleep(1000)
      await next(page)
      await sleep(10_000) // quá hạn watchdog (8 s) của phiên đã hủy
      eq(await note(page).count(), 0, 'không có lời nhắn lỗi muộn')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn')
      eq(await count(page, 'speak'), 1, 'không tự đọc')
      // trang mới có phiên riêng, watchdog riêng
      await page.evaluate(() => (window.__speech.cfg.swallow = false))
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'phiên mới bình thường')
      await sleep(9000)
      eq(await listenLabel(page), 'Tạm dừng đọc', 'phiên mới KHÔNG bị watchdog cũ làm lỗi (onstart đã tới nên canh theo thời hạn kết thúc)')
      eq(await note(page).count(), 0, 'không lời nhắn')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H6')
    await t.step('giọng Anh biến mất giữa phiên: nút vẫn Tạm dừng được; khi sang câu kế → phiên kết thúc, KHÔNG "đang đọc" giả, lời nhắn thiếu giọng, không speak câu kế', async () => {
      await listenBtn(page).click()
      await page.evaluate((v) => window.__speech.setVoices(v), [OTHER])
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đang đọc câu 1, nút vẫn điều khiển được')
      await page.evaluate(() => window.__speech.endOne()) // câu 1 xong → câu 2 không còn giọng Anh
      await page.waitForSelector('[data-testid="speech-note"]', { timeout: 3000 })
      eq((await note(page).textContent()).trim(), NO_VOICE, 'lời nhắn')
      eq(await listenLabel(page), 'Nghe trang này', 'nhãn (không treo "Tạm dừng")')
      eq(await replayBtn(page).count(), 0, 'không còn Nghe lại')
      eq(await count(page, 'speak'), 1, 'không speak câu 2')
      eq((await speech(page)).queue, 0, 'hàng đợi')
    })
    await t.step('giọng Anh trở lại: bấm Nghe đọc được bình thường', async () => {
      await page.evaluate((v) => window.__speech.setVoices(v), [GOOD])
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tạm dừng đọc', 'đọc lại được')
      eq(await count(page, 'speak'), 2, 'đã speak')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('H7')
    await t.step('đang đọc mà giọng Anh biến mất: bấm Tạm dừng vẫn hoạt động (không bị coi là "bị chặn")', async () => {
      await listenBtn(page).click()
      await page.evaluate((v) => window.__speech.setVoices(v), [OTHER])
      await listenBtn(page).click()
      eq(await listenLabel(page), 'Tiếp tục nghe', 'đã tạm dừng')
      eq(await count(page, 'pause'), 1, 'pause đã gọi')
      eq(await note(page).count(), 0, 'không hiện lời nhắn chặn')
    })
    await ctx.close()
  }

  // ───────────────────────── G. Bố cục, focus, bàn phím ─────────────────────────
  t.section('G. Bố cục không che sách / không tràn ở mọi trạng thái; focus; bàn phím')
  const VIEWPORTS = [
    { name: '320×568', width: 320, height: 568, touch: true },
    { name: '375×667', width: 375, height: 667, touch: true },
    { name: '640×900 (sm)', width: 640, height: 900, touch: false },
    // Từ 700×480 Reader hiện HAI trang (book-spread.e2e.mjs); bộ này kiểm một trang nên hai cỡ lớn hẹp hơn 700 px.
    { name: '690×1024 (một trang)', width: 690, height: 1024, touch: true },
    { name: '690×768 (một trang)', width: 690, height: 768, touch: false },
    { name: '667×375 (ngang thấp)', width: 667, height: 375, touch: true, short: true },
    { name: '740×360 (ngang rất thấp)', width: 740, height: 360, touch: true, short: true },
  ]
  const measureControls = (page) =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect()
        return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }
      }
      const ctl = document.querySelector('[data-testid="reader-controls"]')
      const buttons = [...ctl.querySelectorAll('button')].map((el) => ({
        label: el.getAttribute('aria-label'),
        visible: [...el.querySelectorAll('span:not([aria-hidden])')].filter((e) => e.offsetParent !== null).map((e) => e.textContent.trim()).join(' '),
        ...box(el),
      }))
      const group = ctl.querySelector('[role="group"]')
      const frame = box(document.querySelector('.book-frame'))
      return { ctl: box(ctl), buttons, group: group ? group.getAttribute('aria-label') : null, frame, hOverflow: document.documentElement.scrollWidth > window.innerWidth + 1 }
    })
  for (const vp of VIEWPORTS) {
    const { ctx, page } = await openReader(`G ${vp.name}`, { viewport: { width: vp.width, height: vp.height }, touch: vp.touch })
    await t.step(`${vp.name}: ở trạng thái chờ / đang đọc / tạm dừng / đọc xong — nút ≥ 44×44, không chồng nhau, nằm trong thanh điều khiển, không tràn ngang, không che sách`, async () => {
      const states = []
      const tap = async (loc) => (vp.touch ? loc.tap() : loc.click())
      states.push(['chờ', await measureControls(page)])
      await tap(listenBtn(page))
      states.push(['đang đọc', await measureControls(page)])
      await tap(listenBtn(page))
      states.push(['tạm dừng', await measureControls(page)])
      await tap(listenBtn(page))
      await finishAll(page)
      states.push(['đọc xong', await measureControls(page)])
      for (const [name, m] of states) {
        ok(!m.hOverflow, `[${name}] trang tràn ngang`)
        ok(m.frame.b <= m.ctl.t + 0.5, `[${name}] sách (đáy ${Math.round(m.frame.b)}) chồng lên thanh điều khiển (đỉnh ${Math.round(m.ctl.t)})`)
        const bs = m.buttons.filter((b) => b.w > 0)
        for (const b of bs) {
          ok(b.w >= 44 && b.h >= 44, `[${name}] nút "${b.label}" quá nhỏ ${Math.round(b.w)}×${Math.round(b.h)}`)
          ok(b.l >= m.ctl.l - 0.5 && b.r <= m.ctl.r + 0.5, `[${name}] nút "${b.label}" tràn khỏi thanh điều khiển (${Math.round(b.l)}–${Math.round(b.r)} so với ${Math.round(m.ctl.l)}–${Math.round(m.ctl.r)})`)
        }
        const sorted = [...bs].sort((a, b) => a.l - b.l)
        for (let i = 1; i < sorted.length; i++) ok(sorted[i].l >= sorted[i - 1].r - 0.5, `[${name}] nút "${sorted[i - 1].label}" chồng lên "${sorted[i].label}"`)
        const labels = sorted.map((b) => b.label)
        ok(labels[0] === 'Trang trước' && labels.at(-1) === 'Trang tiếp theo', `[${name}] thứ tự nút: ${labels.join(' | ')}`)
        eq(m.group, 'Nghe đọc truyện', `[${name}] nhóm nút nghe thiếu role=group + tên`)
        for (const b of bs) ok(b.visible === '' || b.label.toLowerCase().includes(b.visible.toLowerCase()), `[${name}] chữ hiển thị "${b.visible}" không nằm trong tên truy cập "${b.label}"`)
        if (name === 'đọc xong') eq(labels.includes('Nghe lại trang này'), true, `[${name}] thiếu nút Nghe lại`)
      }
    })
    await t.step(`${vp.name}: lời nhắn (thiếu giọng Anh) nằm trong khung nhìn ngang, không làm đổi kích thước sách`, async () => {
      await goTo(page, 1)
      await page.evaluate((v) => window.__speech.setVoices(v), [OTHER])
      const before = await page.evaluate(() => document.querySelector('.book-frame').getBoundingClientRect().height)
      await (vp.touch ? listenBtn(page).tap() : listenBtn(page).click())
      const r = await note(page).evaluate((el) => {
        const b = el.getBoundingClientRect()
        return { l: b.left, r: b.right, vw: window.innerWidth }
      })
      ok(r.l >= 0 && r.r <= r.vw, `lời nhắn tràn khỏi màn hình ngang (${Math.round(r.l)}–${Math.round(r.r)} / ${r.vw})`)
      const after = await page.evaluate(() => document.querySelector('.book-frame').getBoundingClientRect().height)
      eq(Math.round(after), Math.round(before), 'chiều cao sách khi hiện lời nhắn')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('G-kb')
    await t.step('bàn phím: Tab tới Nghe, Enter đọc; Tab sang "Nghe lại"; mũi tên → lật trang, nút Nghe lại biến mất nhưng focus chuyển về nút chính (không rơi về <body>)', async () => {
      await listenBtn(page).focus()
      await page.keyboard.press('Enter')
      eq(await listenLabel(page), 'Tạm dừng đọc', 'Enter kích hoạt đọc')
      await page.keyboard.press('Tab')
      eq((await active(page)).label, 'Nghe lại trang này', 'Tab kế tiếp')
      await page.keyboard.press('ArrowRight')
      await settled(page, 1)
      await sleep(300)
      eq(await replayBtn(page).count(), 0, 'Nghe lại đã biến mất')
      const a = await active(page)
      eq(a.speech, true, `focus phải ở nút Nghe chính (đang ở ${a.tag} "${a.label}")`)
      eq(await count(page, 'cancel'), 1, 'đã hủy giọng cũ')
    })
    await t.step('focus ở nút Nghe khi trạng thái đổi (Nghe → Tạm dừng → Tiếp tục): focus giữ nguyên trên nút', async () => {
      await listenBtn(page).focus()
      await page.keyboard.press('Space')
      await page.keyboard.press('Space')
      const a = await active(page)
      eq(a.speech, true, 'focus giữ trên nút Nghe')
      eq(await listenLabel(page), 'Tiếp tục nghe', 'nhãn')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
