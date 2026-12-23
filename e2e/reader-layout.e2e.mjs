// KIỂM THỬ TRÌNH DUYỆT cho bố cục trình đọc trên màn hình thấp/ngang (G3.1), chế độ Supabase với backend GIẢ LẬP.
// Chứng minh bằng SỐ ĐO ở scrollY=0, theo từng kích thước màn hình: sách THỰC SỰ được dựng; toàn bộ sách nằm trong khung nhìn;
// thanh điều khiển nằm hẳn dưới sách và không che (kiểm bằng elementFromPoint); nút Trước/Tiếp đủ lớn để chạm và bấm được;
// không tràn ngang; xoay màn hình thì sách vừa lại và giữ trang; trang cuối không làm sách co lại/dựng lại; và trình duyệt KHÔNG
// hiểu `svh` (mô phỏng bằng cách làm hỏng đơn vị này) vẫn dựng được sách nhờ dòng dự phòng `vh`.
// KHÔNG thay thế việc thử trên thiết bị thật (thanh địa chỉ co giãn của Safari iOS/Android Chrome, vùng an toàn, cảm ứng thật).
// Chạy: node e2e/reader-layout.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { makePng } from './lib/bookStory.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5186
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Bố cục trình đọc trên màn hình thấp/ngang (backend giả lập)')

// Ảnh PNG thật 3:4 (dọc): trang ảnh có khung đúng 3:4 (sách chỉ hiển thị ảnh; chữ không còn nằm trong sách).
const PNG = makePng(600, 800)
const N = 8
const STORY = {
  id: 'truyen-bo-cuc',
  title: 'Thỏ con đi tìm bạn ở khu rừng xanh',
  // Mỗi trang gốc: một ảnh 3:4 + chữ. Sách chỉ hiển thị ảnh nên mỗi trang là một trang ảnh 3:4 (chữ chỉ dùng cho giọng đọc).
  pages: Array.from({ length: N }, (_, i) => [
    { type: 'image', path: 'uploads/a.png' },
    { type: 'text', content: `Nội dung trang ${i + 1}. Chú thỏ nhỏ đi qua cánh đồng xanh.` },
  ]),
  images: { 'uploads/a.png': { type: 'image/png', body: PNG, width: 600, height: 800 } },
}

/**
 * Các kích thước bắt buộc + vài ca khó. `minBookWidth`: sách phải rộng ít nhất ngần này (sàn của ca chật nhất là 132 px).
 * `touch`: giả lập cảm ứng (bấm bằng tap). `short`: bố cục gọn theo chiều cao (≤ 500 px) đang áp dụng.
 */
const VIEWPORTS = [
  { name: '320×568 (iPhone SE đời đầu, dọc)', width: 320, height: 568, touch: true, minBookWidth: 180 },
  { name: '375×667 (iPhone SE, dọc)', width: 375, height: 667, touch: true, minBookWidth: 250 },
  { name: '390×844 (iPhone 14, dọc)', width: 390, height: 844, touch: true, minBookWidth: 340 },
  { name: '667×375 (iPhone SE, NGANG)', width: 667, height: 375, touch: true, minBookWidth: 150, short: true },
  { name: '844×390 (iPhone 14, NGANG)', width: 844, height: 390, touch: true, minBookWidth: 160, short: true },
  // Từ 700×480 Reader hiện HAI trang (book/spread.ts, kiểm ở book-spread.e2e.mjs); bộ này kiểm bố cục MỘT trang nên hai cỡ "lớn" dưới đây hẹp hơn 700 px.
  { name: '690×1024 (tablet hẹp, một trang)', width: 690, height: 1024, touch: true, minBookWidth: 480 },
  { name: '690×768 (cửa sổ hẹp, một trang)', width: 690, height: 768, touch: false, minBookWidth: 290 },
  { name: '740×360 (Android NGANG, rất thấp)', width: 740, height: 360, touch: true, minBookWidth: 140, short: true },
  { name: '568×320 (cực thấp: chạm sàn 11rem)', width: 568, height: 320, touch: true, minBookWidth: 130, short: true, floor: true },
]

async function openReader(viewport, touch, tag) {
  const backend = createBackend()
  backend.seedPublishedStory(STORY)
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
  await page.goto(`${APP}/story/${STORY.id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(450) // chờ ResizeObserver (debounce 150 ms) và bố cục lắng
  return { ctx, page, backend }
}

/** Đo ở scrollY hiện tại (các bài đo đều gọi sau khi cuộn về 0). */
const measure = (page) =>
  page.evaluate(() => {
    const rect = (el) => {
      if (!el) return null
      const b = el.getBoundingClientRect()
      return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height }
    }
    const frame = document.querySelector('.book-frame')
    const controls = document.querySelector('[data-testid="reader-controls"]')
    const f = rect(frame)
    const c = rect(controls)
    const vw = window.innerWidth
    const vh = window.innerHeight
    // Phần sách nằm trong khung nhìn (diện tích), so với toàn bộ sách.
    const visW = Math.max(0, Math.min(f.right, vw) - Math.max(f.left, 0))
    const visH = Math.max(0, Math.min(f.bottom, vh) - Math.max(f.top, 0))
    // Điểm lấy mẫu trong sách: nếu bị thanh điều khiển (hoặc gì khác) che thì elementFromPoint không còn nằm trong .book-frame.
    const inset = 6
    const points = [
      [f.left + f.w / 2, f.top + f.h / 2],
      [f.left + inset, f.top + inset],
      [f.right - inset, f.top + inset],
      [f.left + inset, f.bottom - inset],
      [f.right - inset, f.bottom - inset],
      [f.left + f.w / 2, f.bottom - inset],
    ]
    const covered = points.filter(([x, y]) => !document.elementFromPoint(x, y)?.closest('.book-frame')).length
    const visiblePages = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').length
    const fit = document.querySelector('.reader-fit')
    return {
      vw,
      vh,
      frame: f,
      controls: c,
      stageH: frame?.parentElement?.getBoundingClientRect().height ?? 0,
      ready: frame?.dataset.bookReady,
      pageIndex: Number(frame?.dataset.bookPageIndex),
      visiblePages,
      areaVisible: (visW * visH) / (f.w * f.h),
      covered,
      hOverflow: document.documentElement.scrollWidth > vw,
      fitHeight: fit?.getBoundingClientRect().height ?? 0,
    }
  })

/** Chờ sách nghỉ ở đúng trang idx (chỉ số trang, thư viện và trang hiển thị khớp). */
const settled = (page, idx, timeout = 4000) =>
  page.waitForFunction(
    (i) => {
      const f = document.querySelector('.book-frame')
      const shown = [...document.querySelectorAll('.book-page')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => Number(e.dataset.bookPage))
      return f && Number(f.dataset.bookPageIndex) === i && shown.length === 1 && shown[0] === i && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === i)
    },
    idx,
    { timeout },
  )

const press = async (page, name, touch) => {
  const button = page.getByRole('button', { name })
  if (touch) await button.tap()
  else await button.click()
}

try {
  // ───────────────────────── A. Ma trận kích thước màn hình ─────────────────────────
  t.section('A. Từng kích thước: sách được dựng, nhìn thấy trọn vẹn ở scrollY=0, không bị thanh điều khiển che, nút bấm được')
  for (const vp of VIEWPORTS) {
    const { ctx, page } = await openReader({ width: vp.width, height: vp.height }, vp.touch, vp.name)
    let m
    await t.step(`${vp.name}: sách thực sự được dựng (một trang, kích thước thật, đúng tỷ lệ 3:4), tối thiểu ${vp.minBookWidth}px`, async () => {
      m = await measure(page)
      eq(m.ready, 'true', 'sách chưa sẵn sàng')
      eq(m.visiblePages, 1, 'số trang đang hiển thị')
      ok(m.frame.w >= vp.minBookWidth, `sách quá nhỏ: ${Math.round(m.frame.w)}×${Math.round(m.frame.h)} (cần rộng ≥ ${vp.minBookWidth})`)
      ok(Math.abs(m.frame.w / m.frame.h - 3 / 4) < 0.02, `sai tỷ lệ 3:4: ${m.frame.w}×${m.frame.h}`)
      ok(!m.hOverflow, 'trang bị tràn ngang')
      console.log(`      ↳ sách ${Math.round(m.frame.w)}×${Math.round(m.frame.h)}, đỉnh ${Math.round(m.frame.top)}px, vùng chứa ${Math.round(m.stageH)}px, thanh điều khiển cao ${Math.round(m.controls.h)}px`)
    })
    await t.step(`${vp.name}: diện tích sách nhìn thấy ở scrollY=0 = 100% (cả bốn cạnh trong khung nhìn)`, async () => {
      if (vp.floor) return // ca cực thấp chạm sàn 11rem: được phép dài hơn khung nhìn và cuộn (xem bước kế)
      ok(m.areaVisible >= 0.99, `chỉ thấy ${(m.areaVisible * 100).toFixed(0)}% sách (đỉnh ${Math.round(m.frame.top)}, đáy ${Math.round(m.frame.bottom)}, khung nhìn cao ${m.vh})`)
      ok(m.frame.top >= -0.5 && m.frame.bottom <= m.vh + 0.5, 'sách vượt khỏi khung nhìn')
      ok(m.fitHeight <= m.vh, `khung trình đọc (${Math.round(m.fitHeight)}) cao hơn khung nhìn (${m.vh}) dù chưa chạm sàn`)
    })
    await t.step(`${vp.name}: ReaderControls nằm hẳn dưới sách, không che sách (6 điểm lấy mẫu trong sách đều là sách)${vp.floor ? '' : ', và nằm trong khung nhìn'}`, async () => {
      ok(m.frame.bottom <= m.controls.top + 0.5, `sách (đáy ${Math.round(m.frame.bottom)}) chồng lên thanh điều khiển (đỉnh ${Math.round(m.controls.top)})`)
      if (!vp.floor) {
        eq(m.covered, 0, 'số điểm trong sách bị che')
        ok(m.controls.top >= 0 && m.controls.bottom <= m.vh + 0.5, `thanh điều khiển ngoài khung nhìn (đỉnh ${Math.round(m.controls.top)}, đáy ${Math.round(m.controls.bottom)}, khung nhìn ${m.vh})`)
      }
    })
    await t.step(`${vp.name}: nút Trước/Tiếp/Nghe đủ lớn (≥ 44×44), không bị che, bấm được: Tiếp → trang 2, Trước → trang 1`, async () => {
      // Sang trang 2 trước để CẢ BA nút đều đang bật (ở trang 1 nút Trước bị khóa: pointer-events none nên elementFromPoint xuyên qua nó).
      await press(page, 'Trang tiếp theo', vp.touch)
      await settled(page, 1)
      if (vp.floor) await page.evaluate(() => document.querySelector('[data-testid="reader-controls"]').scrollIntoView({ block: 'end' }))
      const boxes = await page.evaluate(() =>
        ['Trang trước', 'Trang tiếp theo', 'Nghe trang này'].map((label) => {
          const el = document.querySelector(`button[aria-label="${label}"]`)
          const b = el.getBoundingClientRect()
          const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
          return { label, w: Math.round(b.width), h: Math.round(b.height), onTop: el === top || el.contains(top), inView: b.bottom <= window.innerHeight + 0.5 && b.top >= 0 }
        }),
      )
      for (const b of boxes) {
        ok(b.w >= 44 && b.h >= 44, `nút "${b.label}" quá nhỏ: ${b.w}×${b.h}`)
        ok(b.onTop, `nút "${b.label}" bị che`)
        ok(b.inView, `nút "${b.label}" ngoài khung nhìn`)
      }
      eq((await measure(page)).pageIndex, 1, 'sau khi bấm Tiếp')
      await press(page, 'Trang trước', vp.touch)
      await settled(page, 0)
      eq((await measure(page)).pageIndex, 0, 'sau khi bấm Trước')
    })
    if (vp.short) {
      await t.step(`${vp.name}: bố cục gọn (≤ 500px cao): thanh trên ẩn (tiêu đề chỉ còn cho trình đọc màn hình), quay lại nằm trong thanh điều khiển; MỘT hàng duy nhất (Quay lại | Trước | tiến trình | Nghe | Tiếp)`, async () => {
        const layout = await page.evaluate(() => {
          const panel = document.querySelector('[data-testid="reader-controls"]')
          const back = panel.querySelector('a[aria-label="Về thư viện"]').getBoundingClientRect()
          const topBack = document.querySelector('.rd-top .rd-back')
          const title = document.querySelector('.rd-top h1')
          const titleBox = title.getBoundingClientRect()
          const buttons = ['Trang trước', 'Nghe trang này', 'Trang tiếp theo'].map((l) => document.querySelector(`button[aria-label="${l}"]`).getBoundingClientRect())
          const progress = panel.querySelector('.rd-progress').getBoundingClientRect() // cả khối (chữ đếm trang + thanh), không riêng thanh
          return {
            topBackHidden: getComputedStyle(topBack).display === 'none',
            topH: document.querySelector('.rd-top').getBoundingClientRect().height,
            titleReadable: getComputedStyle(title).display !== 'none' && title.textContent.trim().length > 0,
            titleVisualH: titleBox.height,
            panelH: panel.getBoundingClientRect().height,
            rowMids: [back, ...buttons, progress].map((b) => b.top + b.height / 2),
            order: [back.left, buttons[0].left, progress.left, buttons[1].left, buttons[2].left],
          }
        })
        ok(layout.topBackHidden, 'nút quay lại của thanh trên phải ẩn (đã chuyển vào thanh điều khiển)')
        ok(layout.topH < 4, `thanh trên còn chiếm ${Math.round(layout.topH)}px`)
        ok(layout.titleReadable && layout.titleVisualH <= 2, 'tiêu đề phải còn trong DOM cho trình đọc màn hình nhưng không chiếm chỗ')
        ok(layout.panelH < 64, `thanh điều khiển quá cao: ${Math.round(layout.panelH)}px`)
        ok(Math.max(...layout.rowMids) - Math.min(...layout.rowMids) < 6, 'thanh điều khiển không nằm trên một hàng: ' + layout.rowMids.map((m) => Math.round(m)).join(','))
        ok(layout.order.every((x, i, a) => i === 0 || x > a[i - 1]), `thứ tự từ trái sang phải sai: ${layout.order.map(Math.round)}`)
      })
    }
    await ctx.close()
  }

  // ───────────────────────── B. Trang cuối và đổi hướng màn hình ─────────────────────────
  t.section('B. Trang cuối không làm sách co lại; xoay màn hình thì sách vừa lại và giữ nguyên trang')
  for (const vp of [VIEWPORTS[2], VIEWPORTS[3]]) {
    const { ctx, page } = await openReader({ width: vp.width, height: vp.height }, true, `B ${vp.name}`)
    await t.step(`${vp.name}: tới trang cuối → hiện "Hết truyện" nhưng sách KHÔNG đổi kích thước/không dựng lại, vẫn thấy trọn vẹn`, async () => {
      const before = await measure(page)
      for (let i = 0; i < N - 1; i++) {
        await press(page, 'Trang tiếp theo', true)
        await settled(page, i + 1, 8000)
      }
      await page.getByRole('heading', { name: 'Hết truyện rồi!' }).waitFor()
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(300)
      const after = await measure(page)
      eq([Math.round(after.frame.w), Math.round(after.frame.h)], [Math.round(before.frame.w), Math.round(before.frame.h)], 'kích thước sách đổi khi hiện Hết truyện')
      ok(after.areaVisible >= 0.99 && after.covered === 0, 'sách không còn nhìn thấy trọn vẹn ở trang cuối')
      eq(after.ready, 'true', 'sách phải còn sẵn sàng (không dựng lại)')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await openReader({ width: 390, height: 844 }, true, 'B xoay')
    await t.step('Xoay dọc 390×844 → ngang 844×390 → dọc: sách luôn vừa khung nhìn, giữ trang 3/8, bố cục gọn bật/tắt theo chiều cao', async () => {
      await press(page, 'Trang tiếp theo', true)
      await settled(page, 1)
      await press(page, 'Trang tiếp theo', true)
      await settled(page, 2)
      const portrait = await measure(page)
      const sizes = []
      for (const [w, h] of [
        [844, 390],
        [390, 844],
      ]) {
        await page.setViewportSize({ width: w, height: h })
        await page.waitForSelector('[data-book-ready="true"]')
        await page.evaluate(() => window.scrollTo(0, 0))
        await page.waitForTimeout(700) // debounce đổi cỡ (150 ms) + dựng lại sách
        const m = await measure(page)
        sizes.push(m)
        ok(m.areaVisible >= 0.99 && m.covered === 0, `${w}×${h}: sách không nhìn thấy trọn vẹn (${(m.areaVisible * 100).toFixed(0)}%, che ${m.covered})`)
        ok(m.frame.bottom <= m.controls.top + 0.5, `${w}×${h}: sách chồng lên thanh điều khiển`)
        eq(m.pageIndex, 2, `${w}×${h}: phải giữ nguyên trang 3`)
        ok(!m.hOverflow, `${w}×${h}: tràn ngang`)
      }
      ok(sizes[0].frame.h < portrait.frame.h, 'ngang phải thấp hơn dọc')
      ok(Math.abs(sizes[1].frame.w - portrait.frame.w) <= 2, `quay về dọc phải trả lại cỡ sách ban đầu (${Math.round(sizes[1].frame.w)} vs ${Math.round(portrait.frame.w)})`)
    })
    await ctx.close()
  }

  // ───────────────────────── C. Trình duyệt không hiểu svh ─────────────────────────
  t.section('C. Trình duyệt KHÔNG hỗ trợ svh (mô phỏng): dòng dự phòng vh giữ cho sách vẫn được dựng')
  for (const vp of [VIEWPORTS[2], VIEWPORTS[3], VIEWPORTS[0]]) {
    const { ctx, page } = await openReader({ width: vp.width, height: vp.height }, true, `C ${vp.name}`)
    await t.step(`${vp.name}: làm hỏng đơn vị svh (như trình duyệt cũ bỏ khai báo không hiểu) → sách vẫn dựng, cùng kích thước, vẫn thấy trọn vẹn`, async () => {
      const before = await measure(page)
      const result = await page.evaluate(() => {
        // Bản chất của "không hỗ trợ svh": trình duyệt coi khai báo là không hợp lệ và BỎ NÓ. Đổi `100svh` thành đơn vị không tồn tại để
        // trình duyệt thật bỏ khai báo đó đúng như vậy, rồi xem dòng `vh` đứng trước có còn giữ được chiều cao không.
        let replaced = 0
        for (const style of document.querySelectorAll('style')) {
          if (style.textContent?.includes('100svh')) {
            replaced += (style.textContent.match(/100svh/g) ?? []).length
            style.textContent = style.textContent.replaceAll('100svh', '100svhx')
          }
        }
        return { replaced, supportsBroken: CSS.supports('min-height', 'calc(100svhx - 1px)') }
      })
      ok(result.replaced >= 1, 'không tìm thấy khai báo svh để mô phỏng')
      eq(result.supportsBroken, false, 'đơn vị giả phải bị trình duyệt coi là không hợp lệ')
      await page.waitForTimeout(600)
      const after = await measure(page)
      eq(after.ready, 'true', 'sách không còn được dựng khi svh bị bỏ')
      ok(after.frame.w >= 130 && after.frame.h > 0, `sách bị mất/quá nhỏ: ${after.frame.w}×${after.frame.h}`)
      ok(
        Math.abs(after.frame.w - before.frame.w) <= 2 && Math.abs(after.frame.h - before.frame.h) <= 2,
        `dòng vh dự phòng phải cho cùng cỡ sách: ${Math.round(after.frame.w)}×${Math.round(after.frame.h)} vs ${Math.round(before.frame.w)}×${Math.round(before.frame.h)}`,
      )
      ok(after.areaVisible >= 0.99 && after.covered === 0, 'sách không nhìn thấy trọn vẹn khi dùng dòng vh dự phòng')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
