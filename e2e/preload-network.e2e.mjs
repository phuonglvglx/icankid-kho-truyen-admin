// KIỂM THỬ TRÌNH DUYỆT cho preload khi MẤT MẠNG (G3.3), chế độ Supabase với backend GIẢ LẬP.
// Mất mạng được mô phỏng ở HAI tầng độc lập, đúng như thực tế:
//   - tín hiệu: `navigator.onLine` + sự kiện online/offline (init script; chỉ là tín hiệu tham khảo của trình duyệt);
//   - mạng thật: hủy yêu cầu xin URL ký (Edge Function) và tải ảnh (kho ảnh) bằng route (kể cả yêu cầu đang chờ khi mạng đứt).
// Chứng minh: phát hiện nhanh khi 100 ảnh cùng mất mạng (vài yêu cầu, không đợi thử lại riêng lẻ); thông báo đúng nhóm (mất mạng /
// phiên hết hạn / máy chủ bận / hình thiếu) và KHÔNG lộ thông tin kỹ thuật; có mạng lại thì chỉ tải ảnh còn thiếu; 401/403/404/5xx
// không bị nhầm thành mất mạng; rời trang khi đang offline thì không rò rỉ yêu cầu/blob; nút Thử lại và Về thư viện hoạt động.
// KHÔNG chứng minh hành vi trên mạng di động thật (Wi-Fi không ra internet, 3G chập chờn) hay CORS/Storage thật.
// Chạy: node e2e/preload-network.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5188
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Preload khi mất mạng (backend giả lập)')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const imagePath = (n) => `uploads/img${n}.png`
const imagesOf = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [imagePath(i), { type: 'image/png', body: PNG, width: 1, height: 1 }]))
/** `n` trang, mỗi trang một chữ + một ảnh duy nhất. */
const storyOf = (id, n) => ({
  id,
  title: `Truyện ${id}`,
  pages: Array.from({ length: n }, (_, i) => [{ type: 'text', content: `Trang ${i + 1} của truyện.` }, { type: 'image', path: imagePath(i) }]),
  images: imagesOf(n),
})

/**
 * Mở context của bé + kênh điều khiển mạng.
 *  - net.down: mạng thật hỏng (hủy yêu cầu ảnh/xin URL). `delayMs`: độ trễ trước khi kiểm tra net.down (yêu cầu ĐANG CHỜ khi mạng đứt bị hủy).
 *  - net.respond(kind): ghi đè phản hồi (vd. 401 cho xin URL, 403/404/503 cho kho ảnh); null = để backend giả lập trả lời.
 *  - stats: đếm yêu cầu (kể cả bị hủy) và số lần tải THÀNH CÔNG của từng ảnh.
 */
async function openKid(backend, tag, { online = true, delayMs = 0 } = {}) {
  const net = { down: false, delayMs, respond: null, stats: { issue: 0, storage: 0, completed: {} } }
  const ctx = await browser.newContext({ viewport: { width: 690, height: 900 } })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  await ctx.route(/\/(functions\/v1\/issue-story-image-url|storage\/v1\/object\/sign\/story-images\/)/, async (route) => {
    const url = route.request().url()
    const isIssue = url.includes('issue-story-image-url')
    if (isIssue) net.stats.issue++
    else net.stats.storage++
    if (net.delayMs) await sleep(net.delayMs)
    if (net.down) return route.abort('internetdisconnected')
    const override = net.respond?.(isIssue ? 'issue' : 'storage', url)
    if (override) return route.fulfill({ ...override, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json', ...(override.headers ?? {}) } })
    if (!isIssue) {
      const name = new URL(url).pathname.split('/').pop()
      net.stats.completed[name] = (net.stats.completed[name] ?? 0) + 1
    }
    return route.fallback()
  })
  await ctx.addInitScript((initialOnline) => {
    window.__net = { online: initialOnline }
    Object.defineProperty(navigator, 'onLine', { get: () => window.__net.online, configurable: true })
    window.__setOnline = (value) => {
      window.__net.online = value
      window.dispatchEvent(new Event(value ? 'online' : 'offline'))
    }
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
  }, online)
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/, /net::ERR_INTERNET_DISCONNECTED/])
  await page.goto(`${APP}/`)
  await page.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
  await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
  await page.waitForURL(`${APP}/library`)
  return { ctx, page, net }
}
const seeded = (story) => {
  const backend = createBackend()
  backend.seedPublishedStory(story)
  return backend
}
const setOnline = (page, value) => page.evaluate((v) => window.__setOnline(v), value)
const waitProblem = (page, problem, timeout = 15000) => page.locator(`[data-preload-problem="${problem}"]`).waitFor({ timeout })
const progress = (page) => page.getByTestId('preload-progress').textContent().then((s) => s.trim())
// Sách chỉ hiển thị ảnh (chữ không hiện): bé đã được vào đọc khi sách dựng xong (data-book-ready).
const READY = '[data-book-ready="true"]'
const reading = (page) => page.waitForSelector(READY, { timeout: 20000 })
const requestsOf = (net) => net.stats.issue + net.stats.storage
const blobs = (page) => page.evaluate(() => window.__blobs)
/** Chữ hiển thị trên màn hình chờ KHÔNG được chứa thông tin kỹ thuật. */
const noTechnicalText = async (page) => {
  const text = await page.locator('main').innerText()
  ok(!/https?:\/\/|token|blob:|sb:|supabase|cors|jwt|\b(401|403|404|500|502|503)\b|exception|error/i.test(text), `màn hình chờ lộ thông tin kỹ thuật: ${text.replace(/\s+/g, ' ').slice(0, 200)}`)
}

try {
  // ───────────────────────── A. onLine = false trước khi bắt đầu ─────────────────────────
  t.section('A. navigator.onLine = false TRƯỚC khi preload: không tải gì, báo rõ, tự tiếp tục khi có mạng')
  {
    const story = storyOf('truyen-a', 8)
    const { ctx, page, net } = await openKid(seeded(story), 'A', { online: false })
    await t.step('Báo "Chưa có mạng" + hướng dẫn; tiến độ có giải thích (0/8 trang) chứ không đứng im; KHÔNG yêu cầu ảnh/URL nào; không lộ chi tiết kỹ thuật', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'offline')
      await page.getByText('Chưa có mạng').waitFor()
      await page.getByText(/Wi-Fi hoặc 4G/).waitFor()
      eq(await progress(page), '0/8 trang', 'tiến độ')
      eq(await page.getByText('Đang chuẩn bị truyện…').count(), 0, 'không được vừa báo đang chuẩn bị vừa báo mất mạng')
      await sleep(2500)
      eq(requestsOf(net), 0, 'không được có yêu cầu nào khi trình duyệt đã báo offline')
      await noTechnicalText(page)
      await page.getByRole('button', { name: 'Thử lại' }).waitFor()
      await page.getByRole('link', { name: 'Về thư viện' }).waitFor()
      eq(await page.locator(READY).count(), 0, 'không cho đọc khi chưa đủ ảnh')
    })
    await t.step('Có sự kiện online → TỰ phục hồi: tải đủ, vào đọc; mỗi ảnh đúng một lần', async () => {
      await setOnline(page, true)
      await reading(page)
      for (let i = 0; i < 8; i++) eq(net.stats.completed[`img${i}.png`], 1, `img${i} phải tải đúng một lần`)
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-a2', 5)
    const { ctx, page, net } = await openKid(seeded(story), 'A2', { online: false })
    await t.step('navigator nói offline nhưng mạng THẬT chạy tốt: nút "Thử lại" ghi đè và tải được (không kẹt ở màn hình mất mạng)', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'offline')
      eq(requestsOf(net), 0, 'chưa tải gì')
      await page.getByRole('button', { name: 'Thử lại' }).click()
      await reading(page)
    })
    await ctx.close()
  }

  // ───────────────────────── B. Mất mạng giữa lúc preload ─────────────────────────
  t.section('B. Mất mạng GIỮA lúc preload: dừng nhanh, báo rõ; có mạng lại chỉ tải ảnh chưa xong')
  {
    const story = storyOf('truyen-b', 24)
    const { ctx, page, net } = await openKid(seeded(story), 'B', { delayMs: 350 })
    let doneBefore = {}
    let droppedAt = 0
    await t.step('Cắt mạng khi đã tải được vài ảnh (yêu cầu đang chờ cũng đứt): báo "Chưa có mạng" trong vài giây, tiến độ giữ nguyên số trang đã xong', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.getByTestId('preload-progress').waitFor()
      const start = Date.now()
      while (Object.keys(net.stats.completed).length < 6 && Date.now() - start < 15000) await sleep(40)
      ok(Object.keys(net.stats.completed).length >= 6, 'chưa tải được ảnh nào trước khi cắt mạng')
      net.down = true
      await setOnline(page, false)
      droppedAt = Date.now()
      doneBefore = { ...net.stats.completed }
      await waitProblem(page, 'offline', 10000)
      const took = Date.now() - droppedAt
      ok(took < 6000, `báo mất mạng quá chậm: ${took} ms`)
      console.log(`      ↳ báo mất mạng sau ${took} ms; tiến độ ${await progress(page)}`)
      const [done] = (await progress(page)).split('/').map(Number)
      ok(done >= 1 && done < 24, `tiến độ phải giữ số trang đã xong: ${done}`)
      await noTechnicalText(page)
    })
    await t.step('Đã tạm dừng: không còn yêu cầu mới nào nữa (đợi 4 giây)', async () => {
      const calm = requestsOf(net)
      await sleep(4000)
      eq(requestsOf(net), calm, 'vẫn có yêu cầu sau khi tạm dừng')
      eq(await page.getByText('Chưa có mạng').count(), 1, 'vẫn báo mất mạng')
    })
    await t.step('Mạng trở lại (sự kiện online): TỰ tải tiếp, vào đọc; ảnh đã xong trước khi mất mạng KHÔNG bị tải lại', async () => {
      net.down = false
      net.delayMs = 0
      await setOnline(page, true)
      await reading(page)
      for (const [name, count] of Object.entries(doneBefore)) eq(net.stats.completed[name], count, `${name} đã xong trước khi mất mạng, không được tải lại`)
      for (let i = 0; i < 24; i++) ok(net.stats.completed[`img${i}.png`] >= 1, `img${i} phải được tải`)
    })
    await ctx.close()
  }

  // ───────────────────────── C. 100 ảnh cùng mất mạng ─────────────────────────
  t.section('C. 100 ảnh cùng mất mạng (trình duyệt vẫn báo online): phát hiện nhanh, không thử lại riêng lẻ')
  {
    const story = storyOf('truyen-c', 100)
    const { ctx, page, net } = await openKid(seeded(story), 'C')
    net.down = true // mạng chết ngay từ đầu; navigator.onLine vẫn là true (Wi-Fi không ra internet)
    await t.step('Báo mất mạng trong vài giây chỉ sau vài yêu cầu (không phải ~100 ảnh × 4 lần thử); không ảnh nào bị tính lỗi; tiến độ 0/100 được giải thích', async () => {
      const start = Date.now()
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'offline', 15000)
      const took = Date.now() - start
      await sleep(5000) // quan sát tiếp: không được có thêm yêu cầu nào
      const total = requestsOf(net)
      console.log(`      ↳ 100 ảnh mất mạng: báo sau ${took} ms; tổng yêu cầu ${total} (xin URL ${net.stats.issue}, tải ảnh ${net.stats.storage})`)
      ok(took < 8000, `phát hiện quá chậm: ${took} ms`)
      ok(total <= 30, `quá nhiều yêu cầu (${total}): preload vẫn đang thử lại hàng loạt`)
      eq(await progress(page), '0/100 trang', 'tiến độ')
      await page.getByText('Chưa có mạng').waitFor()
      eq(await page.getByText(/hình bị lỗi/).count(), 0, 'chưa tải được vì mất mạng không phải "hình bị lỗi"')
      eq(requestsOf(net), total, 'sau khi báo vẫn có yêu cầu mới')
      await noTechnicalText(page)
    })
    await ctx.close()
  }

  // ───────────────────────── D. Thử lại ─────────────────────────
  t.section('D. Nút Thử lại: mạng còn hỏng → vẫn báo mất mạng (ít yêu cầu); mạng có lại → tải tiếp, không tải lại ảnh đã xong')
  {
    const story = storyOf('truyen-d', 30)
    const { ctx, page, net } = await openKid(seeded(story), 'D', { delayMs: 200 })
    await t.step('Mất mạng giữa chừng → offline; bấm Thử lại khi mạng VẪN hỏng → quay lại offline, chỉ tốn vài yêu cầu (không vòng lặp)', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.getByTestId('preload-progress').waitFor()
      const start = Date.now()
      while (Object.keys(net.stats.completed).length < 5 && Date.now() - start < 15000) await sleep(30)
      net.down = true
      await setOnline(page, false)
      await waitProblem(page, 'offline', 10000)
      const before = requestsOf(net)
      await setOnline(page, true) // trình duyệt báo online nhưng mạng thật vẫn hỏng (Wi-Fi không ra internet)
      await waitProblem(page, 'offline', 10000)
      await page.getByRole('button', { name: 'Thử lại' }).click()
      await waitProblem(page, 'offline', 10000)
      await sleep(1500)
      const cost = requestsOf(net) - before
      ok(cost <= 24, `mỗi lần thử lại tốn ít yêu cầu, nhưng đã tốn ${cost}`)
      const calm = requestsOf(net)
      await sleep(3000)
      eq(requestsOf(net), calm, 'phải đứng yên giữa các lần thử')
    })
    await t.step('Mạng thật có lại → Thử lại → đọc được; ảnh đã tải trước đó không bị tải lại', async () => {
      const done = { ...net.stats.completed }
      net.down = false
      net.delayMs = 0
      await page.getByRole('button', { name: 'Thử lại' }).click()
      await reading(page)
      for (const [name, count] of Object.entries(done)) eq(net.stats.completed[name], count, `${name} không được tải lại`)
    })
    await t.step('"Về thư viện" luôn hoạt động ở màn hình mất mạng', async () => {
      const second = await openKid(seeded(storyOf('truyen-d2', 6)), 'D2', { online: false })
      await second.page.goto(`${APP}/story/truyen-d2`)
      await waitProblem(second.page, 'offline')
      await second.page.getByRole('link', { name: 'Về thư viện' }).click()
      await second.page.waitForURL(`${APP}/library`)
      await second.ctx.close()
    })
    await ctx.close()
  }

  // ───────────────────────── E. Không nhầm các lỗi khác thành mất mạng ─────────────────────────
  t.section('E. 401 / 403 / 404 / 5xx KHÔNG bị nhầm thành mất mạng; thông báo đúng nhóm (403 liên tục = bị từ chối)')
  {
    const story = storyOf('truyen-e1', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E1')
    net.respond = (kind) => (kind === 'issue' ? { status: 401, body: '{"error":"unauthorized"}' } : null)
    await t.step('401 khi xin URL (phiên hết hạn): KHÔNG báo mất mạng; bé được đưa về nhập lại mã với lời nhắn đúng', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.waitForURL(`${APP}/`, { timeout: 15000 })
      await page.getByText(/Phiên của bé đã hết hạn/).waitFor()
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      ok(net.stats.issue <= 2, `phiên hỏng không được thử lại hàng loạt (đã ${net.stats.issue} lần xin URL)`)
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-e2', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E2')
    net.respond = (kind) => (kind === 'storage' ? { status: 403, body: '{"error":"expired"}' } : null)
    await t.step('403 liên tục từ kho ảnh (cả URL mới cũng bị từ chối, G3.4): thử đúng MỘT URL mới rồi báo "bị từ chối" (nhờ cô giáo/bố mẹ), KHÔNG phải mất mạng và không phải máy chủ bận', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'denied', 20000)
      await page.getByText('Chưa mở được một số hình').waitFor()
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      eq(await page.getByText(/Máy chủ đang bận/).count(), 0, 'bị từ chối thật không phải máy chủ bận')
      await noTechnicalText(page)
      eq(net.stats.storage, 4 * 2, 'mỗi ảnh đúng 2 lần tải (URL cũ + một URL mới), không còn 4 lần/ảnh')
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-e3', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E3')
    net.respond = (kind, url) => (kind === 'storage' && url.includes('img2.png') ? { status: 404, body: '{"error":"not_found"}' } : null)
    await t.step('404 một ảnh: nhóm "hình thiếu" với câu chữ cũ (còn 1 trang, 1 hình lỗi), không thử lại, KHÔNG phải mất mạng', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'missing')
      const text = await page.getByRole('alert').textContent()
      ok(/Chưa tải đủ hình cho truyện/.test(text) && /Còn 1 trang chưa tải xong \(1 hình bị lỗi\)/.test(text), `thông báo: ${text}`)
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      eq(net.stats.storage, 4, 'mỗi ảnh đúng một lần (404 không thử lại)')
      await page.getByRole('button', { name: 'Thử tải lại các hình lỗi' }).waitFor()
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-e4', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E4')
    let hits = 0
    net.respond = (kind) => (kind === 'storage' && ++hits <= 2 ? { status: 503, body: '{"error":"busy"}' } : null)
    await t.step('5xx thoáng qua (2 lần 503): có thử lại hợp lý rồi đọc được, không hiện mất mạng', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await reading(page)
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      ok(net.stats.storage >= 6, `phải có thử lại (đã ${net.stats.storage})`)
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-e5', 4)
    const { ctx, page, net } = await openKid(seeded(story), 'E5')
    net.respond = (kind) => (kind === 'storage' ? { status: 503, body: '{"error":"busy"}' } : null)
    await t.step('5xx liên tục: thử lại có giới hạn (4 lần/ảnh) rồi báo "máy chủ bận" với nút thử lại; không phải mất mạng', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await waitProblem(page, 'server', 25000)
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng')
      eq(net.stats.storage, 16, '4 ảnh × (1 lần đầu + 3 lần lại)')
      await page.getByRole('button', { name: 'Thử tải lại các hình lỗi' }).waitFor()
    })
    await ctx.close()
  }

  // ───────────────────────── F. Rời trang khi đang offline ─────────────────────────
  t.section('F. Rời truyện khi đang offline: không rò rỉ yêu cầu, hẹn giờ hay blob')
  {
    const story = storyOf('truyen-f', 40)
    const { ctx, page, net } = await openKid(seeded(story), 'F', { delayMs: 250 })
    await t.step('Offline giữa chừng → về Thư viện → có mạng lại và đợi: KHÔNG có yêu cầu nào thêm; mọi blob đã thu hồi', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.getByTestId('preload-progress').waitFor()
      const start = Date.now()
      while (Object.keys(net.stats.completed).length < 6 && Date.now() - start < 15000) await sleep(30)
      net.down = true
      await setOnline(page, false)
      await waitProblem(page, 'offline', 10000)
      await page.getByRole('link', { name: 'Về thư viện' }).click()
      await page.waitForURL(`${APP}/library`)
      await sleep(600) // yêu cầu phát đi ngay trước khi rời có thể được ghi nhận muộn (độ trễ route 250 ms): đợi nó lắng xuống
      const calm = requestsOf(net)
      net.down = false
      await setOnline(page, true) // sự kiện online sau khi đã rời: engine đã gỡ lắng nghe nên không được tải lại
      await sleep(4000)
      eq(requestsOf(net), calm, 'sau khi rời truyện không được có yêu cầu mới')
      const b = await blobs(page)
      eq([...b.revoked].sort(), [...b.created].sort(), 'mọi blob: URL phải được thu hồi')
    })
    await ctx.close()
  }
  {
    const story = storyOf('truyen-f2', 40)
    const { ctx, page, net } = await openKid(seeded(story), 'F2', { delayMs: 400 })
    await t.step('Rời truyện NGAY trong lúc đang chờ các yêu cầu sau khi báo offline (chưa kịp hủy): vẫn không có yêu cầu mới và không rò blob', async () => {
      await page.goto(`${APP}/story/${story.id}`)
      await page.getByTestId('preload-progress').waitFor()
      const start = Date.now()
      while (net.stats.storage < 4 && Date.now() - start < 15000) await sleep(20)
      await setOnline(page, false) // tạm dừng; các yêu cầu đang chạy còn trong thời gian chờ
      await sleep(300)
      await page.getByRole('link', { name: 'Về thư viện' }).click()
      await page.waitForURL(`${APP}/library`)
      await sleep(600) // cho các yêu cầu đang bay (400 ms) kết thúc
      const calm = requestsOf(net)
      await setOnline(page, true)
      await sleep(4000)
      eq(requestsOf(net), calm, 'không được có yêu cầu mới sau khi rời')
      const b = await blobs(page)
      eq([...b.revoked].sort(), [...b.created].sort(), 'mọi blob: URL phải được thu hồi')
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
