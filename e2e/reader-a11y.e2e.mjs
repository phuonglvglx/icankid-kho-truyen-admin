// KIỂM THỬ TRÌNH DUYỆT cho bàn phím, focus và pinch-zoom của trình đọc (G3.2), chế độ Supabase với backend GIẢ LẬP.
//  A. Phím ←/→: lật bình thường; Alt/Ctrl/Meta/Shift + mũi tên KHÔNG lật; giữ phím (repeat) KHÔNG lật liên tục; khi đang ở
//     input/textarea/select/contenteditable thì mũi tên thuộc về ô nhập (con trỏ vẫn di chuyển, trang không lật).
//  B. Focus: bấm Trước/Tiếp bằng bàn phím tới trang đầu/cuối thì focus ở LẠI trên nút (không rơi về <body>); nút dùng aria-disabled
//     (không dùng disabled), aria-label và "Trang X trên N" luôn đúng; truyện một trang; "Đọc lại" trả focus về nút Tiếp.
//  C. Pinch-zoom: touch-action của MỌI phần tử tổ tiên tại điểm chạm trên sách cho phép pinch-zoom (kể cả `.stf__parent` do page-flip tự
//     chèn); meta viewport không chặn zoom; vuốt một ngón vẫn lật; hai ngón (pinch) KHÔNG lật; đang phóng to thì vuốt một ngón KHÔNG lật
//     và trình duyệt được phép kéo mọi hướng.
// KHÔNG chứng minh được pinch-zoom THẬT trên thiết bị: pinch tổng hợp qua CDP không đổi visualViewport.scale trong Chrome headless, nên phần
// pinch được chứng minh ở mức CSS tính ra + hành vi cử chỉ (cảm ứng đa điểm qua CDP) + trạng thái phóng to đặt bằng Emulation.setPageScaleFactor.
// Chạy: node e2e/reader-a11y.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5187
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Bàn phím, focus và pinch-zoom của trình đọc (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const N = 6
const story = (id, pages) => ({ id, title: `Truyện ${id}`, pages: Array.from({ length: pages }, (_, i) => [{ type: 'text', content: `Nội dung trang ${i + 1}.` }]), images: {} })
const STORY = story('truyen-phim', N)
const STORY_ONE = story('truyen-mot-trang', 1)

async function openReader(tag, { viewport, touch = false, story: seed = STORY } = {}) {
  const backend = createBackend()
  backend.seedPublishedStory(seed)
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch })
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
  await page.goto(`${APP}/story/${seed.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.waitForTimeout(300)
  return { ctx, page }
}

const idx = (page) => page.locator('.book-frame').getAttribute('data-book-page-index').then(Number)
/** Chờ sách nghỉ ở đúng trang i (chỉ số trang, thư viện và trang hiển thị khớp). */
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
/** Đứng yên: sau khi đủ thời gian cho một lần lật (600 ms) mà trang vẫn là i (và thư viện cũng vậy). */
const stays = async (page, i, why) => {
  await sleep(950)
  eq(await idx(page), i, why)
  eq(await page.locator('.book-frame').getAttribute('data-book-lib-page').then((v) => (v === null ? i : Number(v))), i, `${why} (thư viện)`)
}
const active = (page) =>
  page.evaluate(() => {
    const el = document.activeElement
    return { tag: el?.tagName, action: el?.getAttribute?.('data-reader-action') ?? null, label: el?.getAttribute?.('aria-label') ?? null, text: el?.textContent?.trim().slice(0, 30) ?? '' }
  })
const nextBtn = (page) => page.locator('[data-reader-action="next"]')
const prevBtn = (page) => page.locator('[data-reader-action="prev"]')
const statusText = (page) => page.locator('p[role="status"].sr-only').textContent().then((s) => s.trim())
const visibleCounter = (page) => page.locator('[data-testid="reader-controls"]').getByText(/^Trang \d+\/\d+$/).textContent()
const goTo = async (page, target) => {
  while ((await idx(page)) !== target) {
    const cur = await idx(page)
    await page.keyboard.press(cur < target ? 'ArrowRight' : 'ArrowLeft')
    await settled(page, cur + (cur < target ? 1 : -1))
  }
}
const blurAll = (page) => page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())

/** Cảm ứng đa điểm qua CDP (Input.dispatchTouchEvent). */
const pts = (list) => list.map(([x, y], i) => ({ x, y, id: i + 1 }))
async function touch(cdp, type, list) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts(list) })
}
async function drag1(cdp, x0, y0, dx, steps = 8) {
  await touch(cdp, 'touchStart', [[x0, y0]])
  for (let i = 1; i <= steps; i++) {
    await touch(cdp, 'touchMove', [[x0 + (dx * i) / steps, y0]])
    await sleep(10)
  }
  await touch(cdp, 'touchEnd', [])
}
const frameCenter = async (page) => {
  const b = await page.locator('.book-frame').boundingBox()
  return { cx: b.x + b.width / 2, cy: b.y + b.height / 2 }
}

try {
  // ───────────────────────── A. Phím mũi tên ─────────────────────────
  t.section('A. Phím ←/→: chỉ phím trần, không lặp, không chiếm ô nhập liệu')
  {
    const { ctx, page } = await openReader('A', { viewport: { width: 690, height: 800 } })
    // Nghe sau cùng trên window (đăng ký SAU trình đọc nên chạy sau nó): ghi lại defaultPrevented và các sự kiện lặp.
    await page.evaluate(() => {
      window.__keys = { prevented: [], repeats: 0 }
      window.addEventListener('keydown', (e) => {
        window.__keys.prevented.push(e.defaultPrevented)
        if (e.repeat) window.__keys.repeats++
      })
    })
    await t.step('Cơ bản: → sang trang 2, ← về trang 1 (focus ở <body>); trình đọc không gọi preventDefault', async () => {
      await page.locator('h1').click()
      await page.keyboard.press('ArrowRight')
      await settled(page, 1)
      await page.keyboard.press('ArrowLeft')
      await settled(page, 0)
      eq(await page.evaluate(() => window.__keys.prevented.some(Boolean)), false, 'trình đọc không được chặn hành vi mặc định của phím')
    })
    await t.step('Alt, Control, Meta hoặc Shift + ←/→ KHÔNG lật trang (8 tổ hợp), cũng không đổi URL', async () => {
      await goTo(page, 2)
      const url = page.url()
      for (const mod of ['Alt', 'Control', 'Meta', 'Shift']) {
        for (const key of ['ArrowRight', 'ArrowLeft']) {
          await page.keyboard.press(`${mod}+${key}`)
          await stays(page, 2, `${mod}+${key} làm đổi trang`)
        }
      }
      eq(page.url(), url, 'URL đổi')
    })
    await t.step('Tổ hợp nhiều phím bổ trợ (Alt+Shift, Ctrl+Alt+Meta) + mũi tên cũng không lật', async () => {
      for (const combo of ['Alt+Shift+ArrowRight', 'Control+Alt+ArrowLeft', 'Control+Alt+Meta+ArrowRight']) {
        await page.keyboard.press(combo)
        await stays(page, 2, `${combo} làm đổi trang`)
      }
    })
    await t.step('Giữ phím (event.repeat = true) KHÔNG lật liên tục: giữ → chỉ lật đúng 1 trang; giữ ← cũng vậy', async () => {
      await page.evaluate(() => {
        window.__keys.repeats = 0
      })
      await page.keyboard.down('ArrowRight') // lần đầu: repeat=false → lật 1 trang
      for (let i = 0; i < 8; i++) {
        await page.keyboard.down('ArrowRight') // các lần sau: repeat=true
        await sleep(30)
      }
      await page.keyboard.up('ArrowRight')
      await stays(page, 3, 'giữ → phải chỉ lật 1 trang')
      ok((await page.evaluate(() => window.__keys.repeats)) >= 5, 'phép thử vô nghĩa: không có sự kiện repeat nào')
      await page.keyboard.down('ArrowLeft')
      for (let i = 0; i < 8; i++) {
        await page.keyboard.down('ArrowLeft')
        await sleep(30)
      }
      await page.keyboard.up('ArrowLeft')
      await stays(page, 2, 'giữ ← phải chỉ lật 1 trang')
    })
    await t.step('Ô nhập liệu: input, textarea, select, contenteditable (kể cả phần tử con) giữ mũi tên của mình: con trỏ di chuyển, trang KHÔNG lật', async () => {
      await page.evaluate(() => {
        const box = document.createElement('div')
        box.id = 'probe'
        box.innerHTML =
          '<input id="p-input" value="abc"><textarea id="p-text">abc</textarea><select id="p-select"><option>1</option><option>2</option><option>3</option></select>' +
          '<div id="p-edit" contenteditable="true">abc</div><div id="p-edit2" contenteditable="true"><span id="p-span">abc</span></div>'
        document.body.append(box)
      })
      const caret = (sel) =>
        page.evaluate((s) => {
          const el = document.querySelector(s)
          return 'selectionStart' in el ? el.selectionStart : window.getSelection().anchorOffset
        }, sel)
      const placeCaretEnd = (sel) =>
        page.evaluate((s) => {
          const el = document.querySelector(s)
          el.focus()
          if ('setSelectionRange' in el) el.setSelectionRange(3, 3)
          else {
            const text = el.firstChild.nodeType === 3 ? el.firstChild : el.firstChild.firstChild
            window.getSelection().collapse(text, 3)
          }
        }, sel)
      for (const sel of ['#p-input', '#p-text', '#p-edit', '#p-span']) {
        const focusTarget = sel === '#p-span' ? '#p-edit2' : sel
        await placeCaretEnd(sel === '#p-span' ? '#p-edit2' : sel)
        eq(await caret(focusTarget === '#p-edit2' ? '#p-edit2' : sel), sel === '#p-span' ? 3 : 3, `${sel}: vị trí con trỏ ban đầu`)
        await page.keyboard.press('ArrowLeft')
        ok((await caret(sel === '#p-span' ? '#p-edit2' : sel)) === 2, `${sel}: ← phải đưa con trỏ về 2 (mũi tên bị trình đọc chiếm?)`)
        await page.keyboard.press('ArrowRight')
        ok((await caret(sel === '#p-span' ? '#p-edit2' : sel)) === 3, `${sel}: → phải đưa con trỏ về 3`)
        await stays(page, 2, `${sel}: mũi tên làm lật trang`)
      }
      await page.locator('#p-select').focus()
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
      await stays(page, 2, 'select: mũi tên làm lật trang')
    })
    await t.step('Rời ô nhập liệu (blur) → mũi tên lại lật trang như thường', async () => {
      await page.evaluate(() => document.querySelector('#probe')?.remove())
      await blurAll(page)
      await page.keyboard.press('ArrowRight')
      await settled(page, 3)
      await page.keyboard.press('ArrowLeft')
      await settled(page, 2)
    })
    await ctx.close()
  }

  // ───────────────────────── B. Focus ở hai đầu truyện ─────────────────────────
  t.section('B. Focus: tới trang đầu/cuối bằng bàn phím, focus ở LẠI trên nút; aria đúng; truyện một trang; "Đọc lại"')
  {
    const { ctx, page } = await openReader('B', { viewport: { width: 690, height: 800 } })
    await t.step('Giữa truyện: cả hai nút đều khả dụng (không aria-disabled, không disabled); aria-label và "Trang X trên N" đúng', async () => {
      await goTo(page, 2)
      for (const [btn, label] of [[prevBtn(page), 'Trang trước'], [nextBtn(page), 'Trang tiếp theo']]) {
        eq(await btn.getAttribute('aria-label'), label, 'aria-label')
        eq(await btn.getAttribute('aria-disabled'), null, 'không được aria-disabled giữa truyện')
        eq(await btn.evaluate((b) => b.disabled), false, 'không được dùng thuộc tính disabled')
      }
      eq(await statusText(page), `Trang 3 trên ${N}`, 'thông báo trang')
      eq(await visibleCounter(page), `Trang 3/${N}`, 'bộ đếm trang')
    })
    await t.step('Bàn phím: focus nút Tiếp, Enter liên tiếp tới trang cuối → focus LUÔN còn trên nút Tiếp (không rơi về BODY); nút Tiếp thành aria-disabled', async () => {
      await goTo(page, 0)
      await nextBtn(page).focus()
      for (let i = 1; i < N; i++) {
        await page.keyboard.press('Enter')
        await settled(page, i)
        const a = await active(page)
        eq(a.action, 'next', `trang ${i + 1}: focus phải còn trên nút Tiếp (đang ở ${a.tag})`)
        eq(await statusText(page), `Trang ${i + 1} trên ${N}`, `trang ${i + 1}: thông báo`)
      }
      eq(await nextBtn(page).getAttribute('aria-disabled'), 'true', 'nút Tiếp ở trang cuối phải aria-disabled=true')
      eq(await nextBtn(page).evaluate((b) => b.disabled), false, 'không dùng disabled')
      eq(await nextBtn(page).getAttribute('aria-label'), 'Trang tiếp theo', 'aria-label đổi nhầm')
      eq(await prevBtn(page).getAttribute('aria-disabled'), null, 'nút Trước phải khả dụng ở trang cuối')
      eq((await active(page)).action, 'next', 'focus sau khi tới trang cuối')
    })
    await t.step('Trang cuối: Enter/Space trên nút Tiếp đang aria-disabled không làm gì (trang, focus, thông báo không đổi)', async () => {
      await page.keyboard.press('Enter')
      await page.keyboard.press('Space')
      await stays(page, N - 1, 'bấm Tiếp ở trang cuối làm đổi trang')
      eq((await active(page)).action, 'next', 'focus rơi khỏi nút Tiếp')
      eq(await statusText(page), `Trang ${N} trên ${N}`, 'thông báo trang cuối')
      eq(await visibleCounter(page), `Trang ${N}/${N}`, 'bộ đếm')
    })
    await t.step('Bàn phím: từ trang cuối, focus nút Trước, Enter lùi tới trang đầu → focus LUÔN còn trên nút Trước; Trước thành aria-disabled, Tiếp khả dụng', async () => {
      await prevBtn(page).focus()
      for (let i = N - 2; i >= 0; i--) {
        await page.keyboard.press('Enter')
        await settled(page, i)
        const a = await active(page)
        eq(a.action, 'prev', `trang ${i + 1}: focus phải còn trên nút Trước (đang ở ${a.tag})`)
      }
      eq(await prevBtn(page).getAttribute('aria-disabled'), 'true', 'nút Trước ở trang đầu phải aria-disabled=true')
      eq(await prevBtn(page).getAttribute('aria-label'), 'Trang trước', 'aria-label đổi nhầm')
      eq(await nextBtn(page).getAttribute('aria-disabled'), null, 'nút Tiếp phải khả dụng ở trang đầu')
      await page.keyboard.press('Enter')
      await stays(page, 0, 'bấm Trước ở trang đầu làm đổi trang')
      eq((await active(page)).action, 'prev', 'focus rơi khỏi nút Trước')
      eq(await statusText(page), `Trang 1 trên ${N}`, 'thông báo trang đầu')
    })
    await t.step('Chuột/chạm vào nút đang aria-disabled không lật trang (pointer-events none, kiểu mờ vẫn áp dụng)', async () => {
      const style = await prevBtn(page).evaluate((b) => ({ pe: getComputedStyle(b).pointerEvents, op: getComputedStyle(b).opacity }))
      eq(style.pe, 'none', 'pointer-events')
      eq(style.op, '0.5', 'độ mờ của nút không khả dụng')
      await prevBtn(page).click({ force: true }) // bỏ qua kiểm tra actionability: kiểm hành vi thật
      await stays(page, 0, 'bấm chuột vào Trước ở trang đầu làm đổi trang')
    })
    await t.step('Tab thứ tự hợp lý quanh nút: ở trang cuối Tiếp (aria-disabled) VẪN nhận focus; Shift+Tab về Nghe, Tab sang "Đọc lại"', async () => {
      await goTo(page, N - 1)
      await nextBtn(page).focus()
      await page.keyboard.press('Shift+Tab')
      eq((await active(page)).label, 'Nghe trang này', 'Shift+Tab từ Tiếp')
      await page.keyboard.press('Tab')
      eq((await active(page)).action, 'next', 'Tab trở lại Tiếp')
      await page.keyboard.press('Tab')
      const a = await active(page)
      eq(a.text.includes('Đọc lại'), true, `Tab kế tiếp phải là "Đọc lại" (đang ở ${a.tag} "${a.text}")`)
    })
    await t.step('"Đọc lại" bằng bàn phím: về trang 1 và focus chuyển sang nút Tiếp (không rơi về BODY khi "Hết truyện" biến mất)', async () => {
      await page.keyboard.press('Enter')
      await settled(page, 0, 8000)
      await page.getByRole('heading', { name: 'Hết truyện rồi!' }).waitFor({ state: 'detached' })
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-reader-action') === 'next', null, { timeout: 3000 }).catch(() => undefined)
      const a = await active(page)
      eq(a.action, 'next', `focus sau "Đọc lại" (đang ở ${a.tag} "${a.text}")`)
      eq(await statusText(page), `Trang 1 trên ${N}`, 'thông báo')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader('B1', { viewport: { width: 690, height: 800 }, story: STORY_ONE })
    await t.step('Truyện MỘT trang: cả hai nút aria-disabled nhưng vẫn nhận focus bằng Tab; Enter/phím mũi tên không làm gì; focus không rơi về BODY; thông báo "Trang 1 trên 1"', async () => {
      eq(await prevBtn(page).getAttribute('aria-disabled'), 'true', 'Trước')
      eq(await nextBtn(page).getAttribute('aria-disabled'), 'true', 'Tiếp')
      eq(await prevBtn(page).evaluate((b) => b.disabled) || (await nextBtn(page).evaluate((b) => b.disabled)), false, 'không dùng disabled')
      eq(await statusText(page), 'Trang 1 trên 1', 'thông báo')
      eq(await visibleCounter(page), 'Trang 1/1', 'bộ đếm')
      await prevBtn(page).focus()
      await page.keyboard.press('Enter')
      eq((await active(page)).action, 'prev', 'focus rơi khỏi Trước')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab') // qua nút Nghe
      eq((await active(page)).action, 'next', 'Tiếp (aria-disabled) phải nhận focus bằng Tab')
      await page.keyboard.press('Enter')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowLeft')
      await stays(page, 0, 'truyện một trang không được đổi trang')
      eq((await active(page)).action, 'next', 'focus rơi khỏi Tiếp')
      eq(await page.getByRole('heading', { name: 'Hết truyện rồi!' }).count(), 1, 'truyện một trang vừa là trang đầu vừa là trang cuối')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Pinch-zoom ─────────────────────────
  t.section('C. Pinch-zoom: touch-action cho phép pinch, vuốt một ngón vẫn lật, hai ngón không lật, đang phóng to thì không lật')
  {
    const { ctx, page } = await openReader('C', { viewport: { width: 390, height: 844 }, touch: true })
    const cdp = await ctx.newCDPSession(page)
    await t.step('CSS tính ra: .book-frame, .stf__parent (do page-flip chèn) và vùng cuộn đều là "pan-y pinch-zoom"', async () => {
      const got = await page.evaluate(() =>
        ['.book-frame', '.stf__parent', '.book-page:not([aria-hidden]) .book-page__scroll'].map((s) => [s, document.querySelector(s) ? getComputedStyle(document.querySelector(s)).touchAction : 'KHÔNG CÓ']),
      )
      for (const [selector, value] of got) eq(value, 'pan-y pinch-zoom', `touch-action của ${selector}`)
    })
    await t.step('Mọi phần tử TỔ TIÊN tại điểm chạm giữa sách đều cho phép pinch-zoom (touch-action là giao của cả chuỗi tổ tiên)', async () => {
      const { cx, cy } = await frameCenter(page)
      const chain = await page.evaluate(
        ([x, y]) => {
          const out = []
          for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) out.push([`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}`, getComputedStyle(el).touchAction])
          return out
        },
        [cx, cy],
      )
      ok(chain.length > 5, `chuỗi tổ tiên quá ngắn: ${chain.length}`)
      const bad = chain.filter(([, v]) => !(v === 'auto' || v === 'manipulation' || v.includes('pinch-zoom')))
      eq(bad, [], 'phần tử chặn pinch-zoom')
    })
    await t.step('meta viewport KHÔNG chặn zoom (không user-scalable=no, không maximum-scale)', async () => {
      const content = await page.evaluate(() => document.querySelector('meta[name="viewport"]').getAttribute('content'))
      ok(!/user-scalable\s*=\s*(no|0)/i.test(content), `meta viewport chặn zoom: ${content}`)
      ok(!/maximum-scale/i.test(content), `meta viewport giới hạn zoom: ${content}`)
    })
    await t.step('Vuốt MỘT ngón vẫn lật: trái → trang kế, phải → trang trước', async () => {
      const { cx, cy } = await frameCenter(page)
      await drag1(cdp, cx + 90, cy, -180)
      await settled(page, 1)
      await drag1(cdp, cx - 90, cy, 180)
      await settled(page, 0)
    })
    await t.step('Hai ngón KHÔNG lật: pinch ra, kéo song song hai ngón, và "pinch rồi nhấc một ngón kéo ngang tiếp" đều giữ nguyên trang', async () => {
      const { cx, cy } = await frameCenter(page)
      // pinch ra
      await touch(cdp, 'touchStart', [[cx - 30, cy], [cx + 30, cy]])
      for (let i = 1; i <= 8; i++) {
        await touch(cdp, 'touchMove', [[cx - 30 - i * 12, cy], [cx + 30 + i * 12, cy]])
        await sleep(10)
      }
      await touch(cdp, 'touchEnd', [])
      await stays(page, 0, 'pinch ra làm đổi trang')
      // kéo song song hai ngón sang trái 150 px
      await touch(cdp, 'touchStart', [[cx + 40, cy], [cx + 90, cy]])
      for (let i = 1; i <= 8; i++) {
        await touch(cdp, 'touchMove', [[cx + 40 - i * 19, cy], [cx + 90 - i * 19, cy]])
        await sleep(10)
      }
      await touch(cdp, 'touchEnd', [])
      await stays(page, 0, 'kéo song song hai ngón làm đổi trang')
      // pinch rồi nhấc một ngón, ngón còn lại kéo ngang 130 px: không được hiểu là vuốt lật
      await touch(cdp, 'touchStart', [[cx - 30, cy], [cx + 30, cy]])
      await touch(cdp, 'touchMove', [[cx - 50, cy], [cx + 50, cy]])
      await touch(cdp, 'touchMove', [[cx + 50, cy]]) // nhấc ngón thứ nhất
      for (let i = 1; i <= 8; i++) {
        await touch(cdp, 'touchMove', [[cx + 50 - i * 16, cy]])
        await sleep(10)
      }
      await touch(cdp, 'touchEnd', [])
      await stays(page, 0, 'ngón còn lại sau pinch làm đổi trang')
    })
    await t.step('Đang PHÓNG TO (visualViewport.scale > 1): sách báo data-book-zoomed, touch-action = auto (trình duyệt được kéo mọi hướng), vuốt một ngón KHÔNG lật; bàn phím vẫn lật', async () => {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
      await page.waitForFunction(() => window.visualViewport.scale > 1.5, null, { timeout: 3000 })
      await page.waitForFunction(() => document.querySelector('.book-frame')?.getAttribute('data-book-zoomed') === 'true', null, { timeout: 3000 })
      const css = await page.evaluate(() => ['.book-frame', '.stf__parent', '.book-page:not([aria-hidden]) .book-page__scroll'].map((s) => getComputedStyle(document.querySelector(s)).touchAction))
      eq(css, ['auto', 'auto', 'auto'], 'touch-action khi đang phóng to')
      const b = await page.evaluate(() => {
        const r = document.querySelector('.book-frame').getBoundingClientRect()
        const v = window.visualViewport
        // toạ độ màn hình của tâm sách trong khung nhìn đã phóng to
        return { x: (r.left + r.width / 2 - v.offsetLeft) * v.scale, y: (r.top + r.height / 2 - v.offsetTop) * v.scale, vw: window.innerWidth, vh: window.innerHeight }
      })
      const sx = Math.min(Math.max(b.x, 120), b.vw - 120)
      const sy = Math.min(Math.max(b.y, 120), b.vh - 120)
      await drag1(cdp, sx + 80, sy, -160)
      await stays(page, 0, 'vuốt một ngón khi đang phóng to làm lật trang')
      await page.keyboard.press('ArrowRight')
      await settled(page, 1)
      await page.keyboard.press('ArrowLeft')
      await settled(page, 0)
    })
    await t.step('Về cỡ thường: data-book-zoomed biến mất, touch-action trở lại "pan-y pinch-zoom", vuốt một ngón lật lại bình thường', async () => {
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
      await page.waitForFunction(() => window.visualViewport.scale < 1.05, null, { timeout: 3000 })
      await page.waitForFunction(() => !document.querySelector('.book-frame')?.hasAttribute('data-book-zoomed'), null, { timeout: 3000 })
      const css = await page.evaluate(() => ['.book-frame', '.stf__parent'].map((s) => getComputedStyle(document.querySelector(s)).touchAction))
      eq(css, ['pan-y pinch-zoom', 'pan-y pinch-zoom'], 'touch-action sau khi thu nhỏ')
      await page.waitForTimeout(300)
      const { cx, cy } = await frameCenter(page)
      await drag1(cdp, cx + 90, cy, -180)
      await settled(page, 1)
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
