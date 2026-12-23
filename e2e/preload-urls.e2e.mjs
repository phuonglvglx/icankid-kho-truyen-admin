// KIỂM THỬ TRÌNH DUYỆT cho độ bền URL ký của ảnh (G3.4), chế độ Supabase với backend GIẢ LẬP.
// Ảnh đi ĐƯỜNG DỰ PHÒNG (fetch bị chặn CORS → <img src=URL ký>) giữ URL ký trong <img>; trang ra/vào cửa sổ ±2 mount lại <img> với URL đó.
// Chứng minh bằng yêu cầu thật trong Chrome (bộ nhớ đệm TẮT để <img> buộc gửi lại yêu cầu):
//  A. URL cũ bị từ chối khi mount lại → xin URL MỚI cho đúng ảnh đó (một lượt gộp), ảnh hiện lại;
//  B. URL đã quá hạn THEO ĐỒNG HỒ khi mount → xin lại TRƯỚC khi hiện: KHÔNG có yêu cầu "chắc chắn lỗi" nào tới URL cũ;
//  C. ảnh 404 → không vòng lặp xin URL (đúng MỘT lượt), hiện khung "không tải được";
//  D. quyền bị từ chối thật (URL mới cũng bị từ chối) → không vòng lặp xin URL;
//  E. giai đoạn preload: 403 → thử đúng MỘT URL mới rồi báo "bị từ chối" (không còn 4 lần/ảnh, không nhầm là "máy chủ bận");
//  F. rời truyện giữa lúc đang làm mới URL → không rò rỉ yêu cầu/blob, không lỗi console.
// "Hết hạn" ở đây là MÔ PHỎNG (route trả 400/403 cho URL cũ), không phải hành vi của Storage thật.
// Chạy: node e2e/preload-urls.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5189
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Độ bền URL ký của ảnh (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const N = 8
const imageName = (i) => `img${i}.png`
const storyOf = (id, n = N) => ({
  id,
  title: `Truyện ${id}`,
  // ảnh đứng TRƯỚC chữ: mỗi trang gốc là MỘT trang hiển thị ảnh-trên-chữ (chữ trước ảnh sẽ thành một trang chữ riêng + một trang ảnh)
  pages: Array.from({ length: n }, (_, i) => [{ type: 'image', path: `uploads/${imageName(i)}` }, { type: 'text', content: `Trang ${i + 1} của truyện.` }]),
  images: Object.fromEntries(Array.from({ length: n }, (_, i) => [`uploads/${imageName(i)}`, { type: 'image/png', body: PNG, width: 1, height: 1 }])),
})
const CORS = { 'access-control-allow-origin': '*', 'content-type': 'application/json' }

/**
 * Mở context của bé + kênh điều khiển kho ảnh.
 *  net.noCors: yêu cầu loại "fetch" tới kho ảnh bị hủy (như trình duyệt chặn CORS) → ảnh đi đường dự phòng, <img> vẫn tải được.
 *  net.expireBelow: URL có `g` (số thứ tự lượt cấp) nhỏ hơn giá trị này bị từ chối với `net.expiredStatus` (mô phỏng URL hết hạn).
 *  net.denyAll / net.notFound: mọi URL bị 403 / ảnh bị 404 (kể cả URL mới).
 *  net.issueDelayMs: độ trễ của lượt xin URL.
 *  net.issue: các lượt xin URL (danh sách tên ảnh); net.gets: các yêu cầu tải ảnh { name, g, type, status }.
 */
async function openKid(backend, tag) {
  const net = { noCors: false, expireBelow: 0, expiredStatus: 400, denyAll: false, notFound: new Set(), issueDelayMs: 0, issue: [], gets: [] }
  const ctx = await browser.newContext({ viewport: { width: 690, height: 900 }, reducedMotion: 'reduce' })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  await ctx.route(/\/(functions\/v1\/issue-story-image-url|storage\/v1\/object\/sign\/story-images\/)/, async (route) => {
    const req = route.request()
    const url = req.url()
    if (url.includes('issue-story-image-url')) {
      const paths = JSON.parse(req.postData() ?? '{}').paths ?? []
      net.issue.push(paths.map((p) => p.split('/').pop()))
      if (net.issueDelayMs) await sleep(net.issueDelayMs)
      return route.fallback()
    }
    const u = new URL(url)
    const name = u.pathname.split('/').pop()
    const g = Number(u.searchParams.get('g'))
    const type = req.resourceType()
    const record = (status) => net.gets.push({ name, g, type, status })
    if (net.noCors && type === 'fetch') {
      record('cors-blocked')
      return route.abort('failed')
    }
    if (net.denyAll) {
      record(403)
      return route.fulfill({ status: 403, headers: CORS, body: '{"error":"denied"}' })
    }
    if (net.notFound.has(name)) {
      record(404)
      return route.fulfill({ status: 404, headers: CORS, body: '{"error":"not_found"}' })
    }
    if (g < net.expireBelow) {
      record(net.expiredStatus)
      return route.fulfill({ status: net.expiredStatus, headers: CORS, body: '{"error":"expired"}' })
    }
    record(200)
    // Ảnh phục vụ với no-store: nếu không, Chrome giữ ảnh trong bộ nhớ đệm ảnh của tài liệu và <img> mount lại không gửi yêu cầu nào,
    // che mất đúng tình huống cần kiểm (URL cũ bị từ chối khi mount lại).
    if (type === 'image') return route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'cache-control': 'no-store' }, body: PNG })
    return route.fallback()
  })
  await ctx.addInitScript(() => {
    window.__blobs = { created: [], revoked: [] }
    const create = URL.createObjectURL.bind(URL)
    const revoke = URL.revokeObjectURL.bind(URL)
    URL.createObjectURL = (blob) => {
      const u = create(blob)
      window.__blobs.created.push(u)
      return u
    }
    URL.revokeObjectURL = (u) => {
      window.__blobs.revoked.push(u)
      return revoke(u)
    }
  })
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/, /net::ERR_FAILED/, /CORS/])
  // Tắt bộ nhớ đệm: nếu không, Chrome có thể phục vụ <img> mount lại từ bộ nhớ đệm và che mất vấn đề URL hết hạn.
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  net.cdp = cdp
  await cdp.send('HeapProfiler.enable')
  return { ctx, page, net }
}
const seeded = (story, faults = {}) => {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  Object.assign(backend.faults, faults)
  return backend
}
const openStory = async (page, id) => {
  await page.goto(`${APP}/story/${id}`)
  await page.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
  await page.waitForTimeout(300)
}
const idx = (page) => page.locator('.book-frame').getAttribute('data-book-page-index').then(Number)
const settled = (page, i) =>
  page.waitForFunction(
    (target) => {
      const f = document.querySelector('.book-frame')
      return f && Number(f.dataset.bookPageIndex) === target && (f.dataset.bookLibPage === undefined || Number(f.dataset.bookLibPage) === target)
    },
    i,
    { timeout: 6000 },
  )
const goTo = async (page, target) => {
  while ((await idx(page)) !== target) {
    const cur = await idx(page)
    await page.keyboard.press(cur < target ? 'ArrowRight' : 'ArrowLeft')
    await settled(page, cur + (cur < target ? 1 : -1))
  }
}
/** Rời cửa sổ ±2 rồi quay lại trang đầu: <img> của trang 1–3 được mount LẠI. */
const remount = async (page, net) => {
  await goTo(page, 5)
  // Điện thoại thiếu bộ nhớ sẽ thu hồi bộ nhớ đệm ảnh của ảnh không còn hiển thị: mô phỏng bằng thu gom rác để <img> mount lại phải tải lại.
  for (let i = 0; i < 3; i++) await net.cdp.send('HeapProfiler.collectGarbage')
  await sleep(100)
  await goTo(page, 0)
}
const currentImages = (page) =>
  page.evaluate(() => [...document.querySelectorAll('.book-page:not([aria-hidden]) img')].map((i) => ({ ok: i.complete && i.naturalWidth > 0, src: i.getAttribute('src') ?? '' })))
const currentPageText = (page) => page.evaluate(() => document.querySelector('.book-page:not([aria-hidden])')?.textContent ?? '')
const allVisibleImagesLoaded = (page, timeout = 8000) =>
  page.waitForFunction(() => { const imgs = [...document.querySelectorAll('.book-page:not([aria-hidden]) img')]; return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0) }, null, { timeout })
const requestedNames = (net, filter = () => true) => net.gets.filter(filter).map((r) => r.name)
const blobs = (page) => page.evaluate(() => window.__blobs)

try {
  // ───────────────────────── A. URL cũ bị từ chối khi mount lại ─────────────────────────
  t.section('A. Đường dự phòng: <img> mount lại với URL cũ bị từ chối → xin URL MỚI cho đúng ảnh đó')
  {
    const story = storyOf('truyen-a')
    const backend = seeded(story)
    const { ctx, page, net } = await openKid(backend, 'A')
    net.noCors = true
    let issuesAtReady = 0
    let oldSrc = ''
    await t.step('Preload xong qua đường dự phòng: ảnh dùng URL ký trực tiếp (không blob)', async () => {
      await openStory(page, story.id)
      const imgs = await currentImages(page)
      ok(imgs.length >= 1 && imgs.every((i) => i.ok), 'ảnh trang hiện tại phải hiện')
      ok(imgs.every((i) => i.src.startsWith('https://mock-project.supabase.test/storage/')), `ảnh phải dùng URL ký: ${imgs.map((i) => i.src.slice(0, 40))}`)
      eq((await blobs(page)).created.length, 0, 'đường dự phòng không tạo blob')
      issuesAtReady = net.issue.length
      oldSrc = imgs[0].src
    })
    await t.step('URL cũ bị từ chối (400) rồi lật đi lật lại: ảnh vẫn HIỆN; chỉ ảnh bị lỗi được xin URL mới, gộp thành ít lượt; ảnh tải bằng URL MỚI', async () => {
      net.expireBelow = backend.state.signSeq + 1 // mọi URL đã cấp tới giờ coi là hết hạn; URL cấp sau còn dùng được
      net.gets.length = 0
      await remount(page, net)
      await allVisibleImagesLoaded(page)
      const refreshCalls = net.issue.slice(issuesAtReady)
      console.log(`      ↳ yêu cầu tải ảnh: ${JSON.stringify(net.gets.map((r) => `${r.name}:g${r.g}:${r.status}`))}`)
      console.log(`      ↳ lượt xin URL để làm mới: ${JSON.stringify(refreshCalls)}`)
      ok(requestedNames(net, (r) => r.status === 400).length >= 1, 'phép thử vô nghĩa: không có yêu cầu nào tới URL cũ bị từ chối')
      // Đi từng trang nên ba ảnh mount cách nhau hàng trăm ms: mỗi ảnh một lượt là hợp lý. Điều quan trọng: mỗi ảnh đúng MỘT lần, chỉ ảnh lỗi.
      const flat = refreshCalls.flat()
      eq(new Set(flat).size, flat.length, `không ảnh nào được xin hai lần: ${flat}`)
      ok(flat.length >= 1 && flat.length <= 3 && !flat.some((n) => ['img5.png', 'img6.png', 'img7.png'].includes(n)), `chỉ xin URL cho ảnh bị lỗi, không xin cho cả truyện: ${flat}`)
      const imgs = await currentImages(page)
      ok(imgs.every((i) => i.ok), 'mọi ảnh trang hiện tại phải hiện sau khi làm mới')
      ok(!imgs.some((i) => i.src === oldSrc), 'ảnh phải dùng URL mới')
      eq(await currentPageText(page).then((x) => /Không tải được hình này/.test(x)), false, 'không được hiện khung lỗi')
    })
    await t.step('Làm mới xong thì lần lật sau dùng lại URL MỚI: không xin thêm, không có yêu cầu bị từ chối nữa', async () => {
      const issues = net.issue.length
      net.gets.length = 0
      await remount(page, net)
      await allVisibleImagesLoaded(page)
      eq(net.issue.length, issues, 'không được xin URL thêm')
      eq(requestedNames(net, (r) => r.status !== 200).length, 0, 'không còn yêu cầu bị từ chối')
    })
    await ctx.close()
  }

  t.section('A2. Nhiều ảnh lỗi CÙNG LÚC → gộp thành MỘT lượt xin URL (context riêng, chưa có lần làm mới nào trước đó)')
  {
    const story = storyOf('truyen-a2')
    const backend = seeded(story)
    const { ctx, page, net } = await openKid(backend, 'A2')
    net.noCors = true
    await t.step('Nhiều ảnh lỗi CÙNG LÚC (nhảy từ trang cuối về trang đầu bằng "Đọc lại": ba ảnh mount cùng lúc) → gộp thành MỘT lượt xin URL', async () => {
      await openStory(page, story.id)
      await goTo(page, N - 1)
      for (let i = 0; i < 3; i++) await net.cdp.send('HeapProfiler.collectGarbage')
      net.expireBelow = backend.state.signSeq + 1 // các URL đã cấp (kể cả bản làm mới ở bước trước) giờ coi là hết hạn
      const before = net.issue.length
      net.gets.length = 0
      await page.getByRole('button', { name: /Đọc lại/ }).click()
      await settled(page, 0)
      await allVisibleImagesLoaded(page)
      const calls = net.issue.slice(before)
      console.log(`      ↳ lượt xin URL khi ba ảnh lỗi cùng lúc: ${JSON.stringify(calls)}`)
      ok(requestedNames(net, (r) => r.status === 400).length >= 3, 'ba ảnh phải cùng bị từ chối URL cũ (phép thử hợp lệ)')
      eq(calls.length, 1, `phải gộp thành MỘT lượt xin URL (đã ${calls.length})`)
      eq(new Set(calls[0]).size, calls[0].length, 'không có đường dẫn trùng trong lượt xin')
      ok(calls[0].length >= 3, `lượt xin phải gồm các ảnh bị lỗi: ${calls[0]}`)
    })
    await ctx.close()
  }

  // ───────────────────────── B. Quá hạn theo đồng hồ ─────────────────────────
  t.section('B. URL đã quá hạn THEO ĐỒNG HỒ khi mount: xin lại TRƯỚC khi hiện (không gửi yêu cầu chắc chắn lỗi)')
  {
    const story = storyOf('truyen-b')
    const backend = seeded(story, { issueTtlMs: 14_000 })
    const { ctx, page, net } = await openKid(backend, 'B')
    net.noCors = true
    await t.step('Đợi URL quá hạn theo đồng hồ (15 s) rồi lật đi lật lại: KHÔNG có yêu cầu nào tới URL cũ; xin URL mới đúng ảnh; ảnh hiện', async () => {
      await openStory(page, story.id)
      await goTo(page, 5) // rời trang đầu để ảnh trang 1–3 bị gỡ khỏi DOM
      const issues = net.issue.length
      await sleep(15_500) // quá hạn (14 s) tính từ lúc cấp
      net.gets.length = 0
      net.expireBelow = backend.state.signSeq + 1 // và máy chủ cũng từ chối URL cũ (nếu có yêu cầu nào tới nó thì sẽ bị ghi nhận 400)
      await goTo(page, 0)
      await allVisibleImagesLoaded(page, 10000)
      const toOld = net.gets.filter((r) => r.status === 400)
      console.log(`      ↳ yêu cầu tới URL cũ (chắc chắn lỗi): ${toOld.length}; lượt xin URL mới: ${JSON.stringify(net.issue.slice(issues))}`)
      eq(toOld.length, 0, 'không được gửi yêu cầu tới URL đã quá hạn')
      const refresh = net.issue.slice(issues)
      eq(refresh.length, 1, `ba ảnh quá hạn mount cùng lúc → MỘT lượt xin URL (đã ${refresh.length})`)
      ok((await currentImages(page)).every((i) => i.ok), 'ảnh phải hiện')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Ảnh 404 ─────────────────────────
  t.section('C. Ảnh 404 (không tồn tại): không vòng lặp xin URL; hiện khung "không tải được"')
  {
    const story = storyOf('truyen-c')
    const { ctx, page, net } = await openKid(seeded(story), 'C')
    net.noCors = true
    await t.step('Ảnh img1 bị 404 sau khi preload: đúng MỘT lượt xin URL mới cho nó rồi chặn, dù lật lại nhiều lần; ảnh khác không bị ảnh hưởng', async () => {
      await openStory(page, story.id)
      const issues = net.issue.length
      net.notFound.add('img1.png') // mọi yêu cầu tới img1 (cả URL cũ lẫn URL mới) đều 404; các ảnh khác bình thường
      net.gets.length = 0
      await remount(page, net)
      await sleep(800)
      const first = net.issue.slice(issues)
      console.log(`      ↳ lượt xin URL sau lần mount đầu: ${JSON.stringify(first)}`)
      ok(first.flat().includes('img1.png'), 'img1 lỗi nên phải thử xin URL mới một lần')
      ok(first.length <= 2, `chỉ vài lượt (đã ${first.length})`)
      for (let i = 0; i < 4; i++) {
        await remount(page, net)
        await sleep(300)
      }
      const total = net.issue.slice(issues).flat().filter((n) => n === 'img1.png').length
      eq(total, 1, `img1 chỉ được xin URL mới đúng MỘT lần (đã ${total})`)
      await goTo(page, 1)
      ok(/Không tải được hình này/.test(await currentPageText(page)), 'trang có img1 phải hiện khung "không tải được"')
      await goTo(page, 0)
      ok((await currentImages(page)).every((i) => i.ok), 'ảnh trang đầu vẫn hiện bình thường')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Quyền bị từ chối thật ─────────────────────────
  t.section('D. Quyền bị từ chối thật (URL MỚI cũng bị từ chối): không vòng lặp xin URL')
  {
    const story = storyOf('truyen-d')
    const { ctx, page, net } = await openKid(seeded(story), 'D')
    net.noCors = true
    await t.step('Mọi URL bị 403 sau khi preload: mỗi ảnh đúng MỘT lượt xin rồi chặn; lật nhiều lần không xin thêm', async () => {
      await openStory(page, story.id)
      const issues = net.issue.length
      net.denyAll = true
      await remount(page, net)
      await sleep(1000)
      const afterFirst = net.issue.length
      const perImage = {}
      for (const n of net.issue.slice(issues).flat()) perImage[n] = (perImage[n] ?? 0) + 1
      console.log(`      ↳ số lần xin URL mới theo ảnh: ${JSON.stringify(perImage)}; tổng lượt: ${afterFirst - issues}`)
      ok(Object.values(perImage).every((c) => c === 1), `mỗi ảnh chỉ một lần: ${JSON.stringify(perImage)}`)
      for (let i = 0; i < 4; i++) {
        await remount(page, net)
        await sleep(300)
      }
      eq(net.issue.length, afterFirst, 'không được xin URL thêm khi lật lại')
      ok(/Không tải được hình này/.test(await currentPageText(page)), 'hiện khung "không tải được"')
    })
    await ctx.close()
  }

  // ───────────────────────── E. 403 ở giai đoạn preload ─────────────────────────
  t.section('E. Preload gặp 403: đúng MỘT URL mới rồi báo "bị từ chối" (không còn 4 lần/ảnh, không nhầm là "máy chủ bận")')
  {
    const story = storyOf('truyen-e', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E')
    net.denyAll = true
    await t.step('Mọi URL bị 403: báo "Chưa mở được một số hình" (nhờ cô giáo/bố mẹ), nút Thử lại; mỗi ảnh đúng 2 lần tải', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.locator('[data-preload-problem="denied"]').waitFor({ timeout: 20000 })
      await page.getByText('Chưa mở được một số hình').waitFor()
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      eq(await page.getByText(/Máy chủ đang bận/).count(), 0, 'không được báo máy chủ bận')
      const perImage = {}
      for (const r of net.gets) perImage[r.name] = (perImage[r.name] ?? 0) + 1
      console.log(`      ↳ số lần tải theo ảnh: ${JSON.stringify(perImage)}; số lượt xin URL: ${net.issue.length}`)
      ok(Object.values(perImage).every((c) => c === 2), `mỗi ảnh đúng 2 lần (URL cũ + một URL mới): ${JSON.stringify(perImage)}`)
      await page.getByRole('button', { name: 'Thử lại' }).waitFor()
      await page.getByRole('link', { name: 'Về thư viện' }).waitFor()
      const text = await page.locator('main').innerText()
      ok(!/https?:\/\/|token|jwt|\b403\b/i.test(text), 'không lộ thông tin kỹ thuật')
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-e2', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E2')
    net.expireBelow = 3 // vài URL đầu bị coi là hết hạn một lần
    await t.step('URL hết hạn thoáng qua trong lúc preload: thử một URL mới rồi đọc được, không báo lỗi', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.waitForSelector('[data-book-ready="true"]', { timeout: 20000 }) // sách chỉ hiển thị ảnh: chữ không hiện nên chờ sách dựng xong
      eq(await page.locator('[data-preload-problem]').count(), 0, 'không được báo lỗi')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Rời truyện khi đang làm mới ─────────────────────────
  t.section('F. Rời truyện giữa lúc đang làm mới URL: không rò rỉ yêu cầu, blob hay lỗi')
  {
    const story = storyOf('truyen-f')
    const backend = seeded(story)
    const { ctx, page, net } = await openKid(backend, 'F')
    net.noCors = true
    await t.step('Đang chờ lượt xin URL mới (trễ 2 s) thì về Thư viện: không có yêu cầu tải ảnh nào sau đó; mọi blob đã thu hồi; không lỗi console', async () => {
      await openStory(page, story.id)
      await goTo(page, 5)
      net.expireBelow = backend.state.signSeq + 1 // URL cũ bị từ chối → <img> lỗi → bắt đầu làm mới
      net.issueDelayMs = 2000
      await goTo(page, 0) // mount lại → <img> lỗi → bắt đầu làm mới (xin URL trễ 2 s)
      await sleep(500)
      await page.getByRole('link', { name: 'Thư viện' }).first().click()
      await page.waitForURL(`${APP}/library`)
      net.gets.length = 0
      await sleep(3500) // quá thời gian trễ: nếu làm mới không bị hủy thì sẽ có yêu cầu tải ảnh bằng URL mới
      eq(net.gets.length, 0, 'sau khi rời không được có yêu cầu tải ảnh nào')
      const b = await blobs(page)
      eq([...b.revoked].sort(), [...b.created].sort(), 'không còn blob: nào chưa thu hồi')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
