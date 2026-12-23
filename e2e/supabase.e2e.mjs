// KIỂM THỬ TRÌNH DUYỆT, chế độ SUPABASE với backend GIẢ LẬP (xem e2e/lib/mockSupabase.mjs): nhập PDF → lưu PDF gốc + story_sources +
// ảnh + bản nháp, hoàn tác khi lỗi, xuất bản, và luồng đọc của bé. Đây là kiểm thử GIAO DIỆN/HỢP ĐỒNG API trên mock: nó KHÔNG chứng minh
// RLS, Storage hay Edge Function thật hoạt động. Không bao giờ nối tới project Supabase thật. Chạy:  node e2e/supabase.e2e.mjs
import { createHash } from 'node:crypto'
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { asFile, fixtures } from './lib/fixtures.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { FAKE_ANON_KEY, mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5182
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Chế độ Supabase (backend giả lập)')

/** Mở một context đã gắn backend giả lập; mọi yêu cầu ra ngoài localhost/mock đều bị chặn và ghi nhận. */
async function open(backend, tag) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    // chrome:// và chrome-extension:// là trình xem PDF dựng sẵn của Chrome trong tab "Mở PDF gốc", không phải mạng ngoài
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  const page = await ctx.newPage()
  // Lỗi cố ý do phép thử tiêm: tải lên thất bại / mạng đứt sinh ra dòng "Failed to load resource" trong console
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/])
  return { ctx, page }
}
const login = async (page) => {
  await page.goto(`${APP}/admin/login`)
  await page.getByLabel('Email').fill(ADMIN.email)
  await page.getByLabel('Mật khẩu').fill(ADMIN.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  // Về /admin, hoặc về đúng trang đã yêu cầu trước khi bị chuyển sang đăng nhập (đó là hành vi đúng của ứng dụng)
  await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
}
const loaded = (page, selector) =>
  page.waitForFunction((s) => [...document.querySelectorAll(s)].some((i) => i.complete && i.naturalWidth > 0), selector, { timeout: 15000 })
const choose = (page, name, bytes) => page.getByLabel('File PDF truyện').setInputFiles(asFile(name, bytes))
const analyze = async (page) => {
  await page.getByRole('button', { name: 'Phân tích PDF' }).click()
  await page.getByRole('heading', { name: 'Kết quả đọc PDF' }).waitFor({ timeout: 30000 })
}
const create = (page) => page.getByRole('button', { name: 'Tạo truyện và mở trình chỉnh sửa' }).click()
const startImport = async (page, name, bytes, title) => {
  await page.goto(`${APP}/admin/stories/new`)
  await choose(page, name, bytes)
  if (title) await page.getByLabel('Tên truyện').fill(title)
  await analyze(page)
}
const importOk = async (page, name, bytes, title) => {
  await startImport(page, name, bytes, title)
  await create(page)
  await page.waitForURL(/\/admin\/stories\/[^/]+\/preview$/, { timeout: 30000 })
  await page.getByLabel('Tên truyện').waitFor()
  return page.url().split('/').at(-2)
}
const order = (names, wanted) => {
  let at = -1
  for (const w of wanted) {
    const next = names.indexOf(w, at + 1)
    if (next === -1) throw new Error(`thiếu bước "${w}" (hoặc sai thứ tự) trong: ${names.join(' → ')}`)
    at = next
  }
}

try {
  // ───────────────────────── A. Luồng nhập thành công ─────────────────────────
  t.section('A. Nhập PDF thành công: lưu PDF gốc riêng tư, story_sources, ảnh, bản nháp')
  const backend = createBackend()
  const A = await open(backend, 'A')
  const page = A.page
  const pdf = fixtures.story()
  let storyId = ''
  await login(page)
  await t.step('Trang Thêm truyện nói rõ PDF gốc lưu riêng tư, bé không thấy PDF', async () => {
    await page.goto(`${APP}/admin/stories/new`)
    await page.getByText(/PDF gốc được lưu riêng tư/).waitFor()
    eq(await page.getByText(/Chế độ demo local/).count(), 0, 'không được hiện cảnh báo demo')
  })
  await t.step('Phân tích → báo cáo; tạo truyện → mở Preview Editor', async () => {
    await startImport(page, 'story.pdf', pdf, 'Truyện Supabase')
    await create(page)
    await page.waitForURL(/\/admin\/stories\/truyen-supabase\/preview$/, { timeout: 30000 })
    storyId = 'truyen-supabase'
    await page.getByLabel('Tên truyện').waitFor()
  })
  await t.step('Thứ tự gọi API đúng: tạo truyện → PDF gốc → story_sources → từng ảnh → bản nháp → ảnh bìa → trạng thái review', async () => {
    order(backend.callNames(), ['admin_create_story', 'upload:story-pdfs', 'story_sources-insert', 'upload:story-images', 'story_images-insert', 'upload:story-images', 'story_images-insert', 'admin_save_draft', 'stories-update', 'admin_set_story_status'])
    eq(backend.state.calls.find((c) => c.name === 'admin_set_story_status').body, { p_story_id: storyId, p_status: 'review' }, 'tham số trạng thái')
    eq(backend.state.calls.find((c) => c.name === 'admin_create_story').body.p_category, 'animals', 'danh mục')
  })
  await t.step('Truyện: status "review" (chưa xuất bản), 3 trang, bìa là ảnh trang đầu và nằm trong truyện', async () => {
    const story = backend.story(storyId)
    eq(story.status, 'review', 'status')
    eq(story.published, null, 'chưa xuất bản')
    eq(story.draft.pages.length, 3, 'số trang')
    ok(/^uploads\/[A-Za-z0-9._-]+$/.test(story.cover_image), `bìa: ${story.cover_image}`)
    const used = story.draft.pages.flatMap((p) => p.blocks).filter((b) => b.type === 'image').map((b) => b.image_path)
    ok(used.includes(story.cover_image), 'bìa phải là hình có trong truyện')
    eq(used[0], story.cover_image, 'bìa là ảnh trang ĐẦU TIÊN')
  })
  await t.step('PDF gốc: đúng MỘT tệp trong bucket story-pdfs, đúng khuôn tên, loại application/pdf, đúng dung lượng', async () => {
    eq(backend.objectCount('story-pdfs'), 1, 'số tệp PDF')
    const [[path, obj]] = [...backend.state.objects['story-pdfs']]
    ok(/^sources\/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$/.test(path), path)
    eq(obj.type, 'application/pdf', 'loại tệp')
    eq(obj.size, pdf.length, 'dung lượng')
  })
  await t.step('story_sources: tên tệp, dung lượng, số trang, SHA-256 đúng; báo cáo chỉ có số liệu, KHÔNG chứa nội dung truyện', async () => {
    const row = backend.state.sources.get(storyId)
    eq(row.original_name, 'story.pdf', 'tên tệp')
    eq(row.size_bytes, pdf.length, 'size')
    eq(row.page_count, 3, 'trang')
    eq(row.sha256, createHash('sha256').update(pdf).digest('hex'), 'sha256')
    eq([...backend.state.objects['story-pdfs'].keys()], [row.path], 'path khớp tệp trong bucket')
    eq(row.extraction.report.textPages, 3, 'trang có chữ trong báo cáo')
    eq(row.extraction.report.imageCount, 3, 'số ảnh trang trong báo cáo')
    ok(!JSON.stringify(row.extraction).includes('Tho con'), 'báo cáo lộ nội dung truyện')
  })
  await t.step('Ảnh: 3 ảnh trang trong story-images (WebP/JPEG, ≤ 4 MB, đủ siêu dữ liệu); KHÔNG có PDF trong story-images', async () => {
    eq(backend.objectCount('story-images'), 3, 'số ảnh')
    eq(backend.state.images.size, 3, 'số dòng story_images')
    for (const [, obj] of backend.state.objects['story-images']) {
      ok(['image/webp', 'image/jpeg'].includes(obj.type), obj.type)
      ok(obj.size > 0 && obj.size <= 4 * 1024 * 1024, `dung lượng ảnh ${obj.size}`)
    }
    for (const [path] of backend.state.objects['story-images']) ok(!path.endsWith('.pdf'), 'PDF nằm nhầm trong story-images')
  })
  await t.step('Bảo mật phía trình duyệt: chỉ dùng khóa anon + JWT admin; không có service_role; PDF chỉ được chạm bằng phiên ADMIN', async () => {
    for (const r of backend.state.requests) {
      eq(r.apikey, FAKE_ANON_KEY, `apikey của ${r.path}`)
      ok(!/service/i.test(r.authorization + r.apikey), 'xuất hiện service_role?')
      if (r.path.includes('story-pdfs')) ok(r.authorization.startsWith('Bearer admin.'), `PDF bị truy cập không phải bằng admin: ${r.path}`)
    }
  })
  await t.step('Editor: nhắc "lưu lên máy chủ" (không còn chữ "bản demo"); panel nguồn PDF có tên tệp, số trang', async () => {
    await page.getByText(/tự động lưu\s+lên máy chủ/).waitFor()
    eq(await page.getByText(/bản demo, chưa lên máy chủ/).count(), 0, 'còn chữ demo sai')
    await page.getByText(/Nhập từ PDF:/).waitFor()
    await page.getByText(/story\.pdf \(3 trang/).waitFor()
    await page.getByText('Chờ duyệt', { exact: true }).first().waitFor()
  })
  await t.step('Ảnh bìa và hình trong truyện hiển thị qua URL ký ngắn hạn của admin', async () => {
    await loaded(page, 'img[alt="Ảnh bìa hiện tại"]')
    await loaded(page, 'main ul > li img')
  })
  await t.step('"Mở PDF gốc" xin URL ký ngắn hạn cho bucket story-pdfs (không URL công khai)', async () => {
    const popup = page.context().waitForEvent('page')
    await page.getByRole('button', { name: 'Mở PDF gốc' }).click()
    await popup
    await page.waitForTimeout(500)
    const urls = backend.state.requests.filter((r) => r.path.includes('/object/sign/story-pdfs/')).map((r) => r.path)
    ok(urls.length >= 1, 'không xin URL ký')
    ok(!backend.state.requests.some((r) => r.path.includes('/object/public/')), 'có truy cập URL công khai')
  })
  await t.step('Sửa chữ → tự lưu lên máy chủ bằng admin_save_draft', async () => {
    backend.clearCalls()
    await page.getByLabel('Nội dung Đoạn văn 2').fill('Đoạn đã sửa trên Supabase.')
    await page.getByText(/Đã lưu/).first().waitFor({ timeout: 10000 })
    ok(backend.callNames().includes('admin_save_draft'), 'chưa gọi admin_save_draft')
    eq(backend.story(storyId).draft.pages[0].blocks[1].content, 'Đoạn đã sửa trên Supabase.', 'bản nháp trên máy chủ')
    eq(backend.story(storyId).published, null, 'lưu nháp không được xuất bản')
  })
  await t.step('Ảnh bìa không thuộc truyện → xuất bản BỊ CHẶN (máy chủ không có thay đổi nào)', async () => {
    const original = backend.story(storyId).cover_image
    backend.story(storyId).cover_image = 'uploads/khong-thuoc-truyen.webp'
    await page.reload()
    await page.getByText(/không nằm trong truyện/).first().waitFor()
    backend.clearCalls()
    await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
    await page.getByRole('alertdialog', { name: 'Chưa thể xuất bản' }).waitFor()
    ok(!backend.callNames().includes('admin_publish'), 'đã gọi admin_publish khi chưa đạt')
    await page.getByRole('button', { name: 'Đã hiểu' }).click()
    backend.story(storyId).cover_image = original
    await page.reload()
    await page.getByLabel('Tên truyện').waitFor()
  })
  await t.step('Xuất bản khi đã đạt: hộp xác nhận KHÔNG ghi "demo"; sau xác nhận gọi admin_publish; thông báo không ghi "demo"', async () => {
    await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Xác nhận xuất bản' })
    await dialog.waitFor()
    eq(await dialog.getByText(/demo/i).count(), 0, 'còn chữ demo trong hộp xác nhận')
    backend.clearCalls()
    await dialog.getByRole('button', { name: 'Xuất bản', exact: true }).click()
    await page.getByText(/Đã xuất bản: các nhóm được phép xem/).waitFor()
    ok(backend.callNames().includes('admin_publish'), 'chưa gọi admin_publish')
    eq(backend.story(storyId).status, 'published', 'status')
    ok(backend.story(storyId).published, 'bản xuất bản')
  })
  // truyện thứ hai: để ở "Chờ duyệt" (chưa xuất bản)
  let draftId = ''
  await t.step('Nhập truyện thứ hai và để ở "Chờ duyệt" (không xuất bản)', async () => {
    draftId = await importOk(page, 'nhap.pdf', fixtures.story(), 'Truyện chưa xuất bản')
    eq(backend.story(draftId).status, 'review', 'status')
  })
  await t.step('Cùng một tên truyện → mã truyện không trùng (thêm hậu tố), không ghi đè', async () => {
    const again = await importOk(page, 'trung.pdf', fixtures.story(), 'Truyện Supabase')
    ok(again !== storyId && again.startsWith('truyen-supabase-'), `mã mới: ${again}`)
    eq(backend.story(storyId).status, 'published', 'truyện cũ không bị đụng')
  })
  await A.ctx.close()

  // ───────────────────────── B. Bé chỉ đọc truyện đã xuất bản ─────────────────────────
  t.section('B. Luồng của bé (Edge Function GIẢ LẬP): chỉ truyện đã xuất bản')
  {
    const B = await open(backend, 'B')
    const kid = B.page
    const adminRequests = backend.state.requests.length // mọi yêu cầu từ đây trở đi là của phiên BÉ
    await t.step('Bé nhập mã nhóm → thư viện chỉ có truyện ĐÃ xuất bản; ảnh bìa tải qua issue-story-image-url', async () => {
      backend.clearCalls()
      await kid.goto(`${APP}/`)
      await kid.getByLabel('Mã truy cập của bé').fill(GROUP_CODE)
      await kid.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await kid.waitForURL(`${APP}/library`)
      await kid.getByText('Truyện Supabase').first().waitFor()
      eq(await kid.getByText('Truyện chưa xuất bản').count(), 0, 'truyện nháp bị lộ')
      await loaded(kid, 'a[href="/story/truyen-supabase"] img')
      const cover = backend.story(storyId).cover_image
      ok(backend.state.calls.some((c) => c.name === 'issue-story-image-url' && c.body.paths.includes(cover)), 'chưa xin URL ảnh bìa')
    })
    await t.step('Bé đọc truyện đã xuất bản: chỉ thấy hình (HTML, không có PDF viewer), chữ không hiện trong sách (chỉ dùng cho giọng đọc); mở truyện chưa xuất bản → không tìm thấy', async () => {
      await kid.goto(`${APP}/story/${storyId}`)
      await kid.waitForSelector('[data-book-ready="true"]', { timeout: 30000 })
      await loaded(kid, 'main img')
      eq(await kid.locator('.book-stage').getByText(/Đoạn đã sửa trên Supabase/).count(), 0, 'chữ của truyện không được hiển thị trong sách')
      eq(await kid.locator('iframe, embed, object').count(), 0, 'không được có PDF viewer')
      await kid.goto(`${APP}/story/${draftId}`)
      await kid.getByRole('heading', { name: 'Không tìm thấy truyện' }).waitFor()
    })
    await t.step('Bé KHÔNG bao giờ chạm vào PDF gốc: mọi yêu cầu tới story-pdfs đều do admin', async () => {
      const kidRequests = backend.state.requests.slice(adminRequests)
      ok(kidRequests.length > 0, 'phép thử vô nghĩa nếu bé chưa gửi yêu cầu nào')
      eq(kidRequests.filter((r) => r.path.includes('story-pdfs')).map((r) => r.path), [], 'bé chạm vào story-pdfs')
      ok(backend.state.requests.slice(0, adminRequests).some((r) => r.path.includes('story-pdfs')), 'đối chứng: admin có chạm story-pdfs')
      ok(kidRequests.every((r) => !r.authorization.startsWith('Bearer admin.')), 'phiên bé không được mang JWT admin')
    })
    await B.ctx.close()
  }

  // ───────────────────────── C. Lỗi và hoàn tác ─────────────────────────
  t.section('C. Lỗi upload / quota / mạng / quyền: báo rõ và HOÀN TÁC')
  const failureCase = async (name, faults, expectText, check) => {
    await t.step(name, async () => {
      const be = createBackend()
      Object.assign(be.faults, faults)
      const { ctx, page: p } = await open(be, 'C')
      await login(p)
      await startImport(p, 'loi.pdf', fixtures.story(), 'Truyện lỗi')
      await create(p)
      await p.getByRole('alert').filter({ hasText: 'Chưa làm xong' }).waitFor({ timeout: 30000 })
      await p.getByRole('alert').filter({ hasText: expectText }).waitFor()
      await check(be, p)
      await ctx.close()
    })
  }
  const cleaned = async (be, p) => {
    await p.getByText(/đã được hoàn tác, không để lại gì/).waitFor()
    eq(be.state.stories.size, 0, 'truyện dở dang còn sót')
    eq(be.state.sources.size, 0, 'story_sources còn sót')
    eq(be.objectCount('story-pdfs'), 0, 'PDF còn sót')
    eq(be.objectCount('story-images'), 0, 'ảnh còn sót')
    eq(be.state.images.size, 0, 'dòng story_images còn sót')
    await p.getByRole('button', { name: 'Tạo truyện và mở trình chỉnh sửa' }).waitFor() // vẫn thử lại được
  }
  await failureCase('Kho từ chối PDF vì quá dung lượng (413) → thông báo rõ; hoàn tác sạch', { pdfUpload: { status: 413, message: 'The object exceeded the maximum allowed size' } }, /vượt dung lượng cho phép/, cleaned)
  await failureCase('Kho từ chối loại tệp (415) → thông báo rõ; hoàn tác sạch', { pdfUpload: { status: 415, message: 'mime type application/zip is not supported' } }, /không nhận loại tệp/, cleaned)
  await failureCase('Hết phiên / không có quyền tải PDF (403) → báo đăng nhập lại; hoàn tác sạch', { pdfUpload: { status: 403, message: 'new row violates row-level security policy' } }, /không có quyền tải PDF gốc lên/, cleaned)
  await failureCase('Mạng đứt đúng lúc tải PDF → báo "mất kết nối"; hoàn tác sạch', { pdfUpload: 'network' }, /Mất kết nối khi tải PDF gốc lên/, cleaned)
  await failureCase('Lưu story_sources lỗi (RLS) SAU khi PDF đã lên → xóa PDF và truyện', { sourceRow: { status: 403, code: '42501', message: 'permission denied' } }, /không có quyền/, cleaned)
  await failureCase('Ảnh thứ hai tải lỗi (500) → xóa ảnh thứ nhất, PDF và truyện', { imageUpload: { status: 500, nth: 2, message: 'internal' } }, /Không có thể|Có lỗi khi làm việc với máy chủ|Không tải được ảnh lên|kho lưu trữ|Không tải/, cleaned)
  await failureCase('Ghi bản nháp lỗi (RPC 500) → xóa ảnh, PDF và truyện', { admin_save_draft: { status: 500, message: 'lỗi lưu nháp giả lập' } }, /lỗi lưu nháp giả lập|Không lưu được bản nháp/, cleaned)
  await failureCase('Đổi ảnh bìa lỗi → hoàn tác toàn bộ', { coverUpdate: { status: 500, message: 'lỗi đổi bìa giả lập' } }, /lỗi đổi bìa giả lập|Không đổi được ảnh bìa/, cleaned)
  await failureCase('Đặt trạng thái review lỗi ở bước cuối → hoàn tác toàn bộ', { admin_set_story_status: { status: 500, message: 'lỗi trạng thái giả lập' } }, /lỗi trạng thái giả lập|Không đổi được trạng thái/, cleaned)
  await failureCase(
    'Hoàn tác CŨNG lỗi (xóa tệp thất bại) → báo rõ phần còn sót, truyện vẫn bị xóa',
    { pdfUpload: { status: 500, message: 'x' }, removeObject: { status: 500, times: 50, message: 'không xóa được' } },
    /Không tải được PDF gốc lên/,
    async (be, p) => {
      await p.getByText(/Chưa hoàn tác được hết\. Còn sót lại:/).waitFor()
      await p.getByText('PDF gốc', { exact: true }).waitFor()
      eq(be.state.stories.size, 0, 'truyện phải được xóa dù PDF chưa xóa được')
    },
  )

  // ───────────────────────── D. Truyện "đang xử lý" mồ côi → hủy ─────────────────────────
  t.section('D. Nhập dở dang (đóng tab giữa chừng): xem trạng thái và xóa')
  {
    const be = createBackend()
    const { ctx, page: p } = await open(be, 'D')
    await login(p)
    // mô phỏng một lần nhập bị gián đoạn: truyện "processing" + PDF + story_sources đã có
    be.state.stories.set('dang-do', { id: 'dang-do', category: 'animals', cover_image: '/illustrations/s1-cover.svg', status: 'processing', created_at: new Date().toISOString(), updated_at: new Date().toISOString(), draft: { title: 'Dở dang', description: '', pages: [] }, published: null })
    const path = 'sources/dang-do.pdf'
    be.state.objects['story-pdfs'].set(path, { type: 'application/pdf', size: 10, body: Buffer.from('%PDF-') })
    be.state.sources.set('dang-do', { story_id: 'dang-do', path, original_name: 'a.pdf', size_bytes: 10, page_count: 1, sha256: 'a'.repeat(64), extraction: {}, created_at: new Date().toISOString() })
    await t.step('Danh sách: dòng "Đang xử lý PDF…" có liên kết "Xem trạng thái"', async () => {
      await p.goto(`${APP}/admin/stories`)
      const row = p.locator('tbody tr', { hasText: 'Dở dang' })
      await row.getByText('Đang xử lý PDF…').waitFor()
      await row.getByRole('link', { name: 'Xem trạng thái' }).click()
      await p.getByRole('heading', { name: 'PDF đang được xử lý' }).waitFor()
    })
    await t.step('Xóa truyện đang xử lý: phải xác nhận; xóa PDF gốc + story_sources + truyện', async () => {
      await p.getByRole('button', { name: 'Xóa truyện đang xử lý' }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận xóa truyện đang xử lý' }).waitFor()
      eq(be.state.stories.size, 1, 'chưa xác nhận thì chưa xóa')
      await p.getByRole('button', { name: 'Xóa truyện', exact: true }).click()
      await p.waitForURL(`${APP}/admin/stories`)
      eq(be.state.stories.size, 0, 'truyện chưa bị xóa')
      eq(be.objectCount('story-pdfs'), 0, 'PDF gốc chưa bị xóa')
      eq(be.state.sources.size, 0, 'story_sources chưa bị xóa')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Xóa truyện chưa xuất bản + dọn ảnh ─────────────────────────
  t.section('F. Xóa truyện chưa xuất bản (PDF gốc bị xóa) và dọn ảnh không dùng')
  {
    const be = createBackend()
    const { ctx, page: p } = await open(be, 'F')
    await login(p)
    const deleteSection = p.getByRole('region', { name: 'Xóa truyện' })
    let keepId = ''
    let testId = ''
    await t.step('Chuẩn bị: một truyện GIỮ LẠI (đã nhập, chờ duyệt) và một truyện THỬ (chờ duyệt)', async () => {
      keepId = await importOk(p, 'giu.pdf', fixtures.story(), 'Truyện giữ lại')
      testId = await importOk(p, 'thu.pdf', fixtures.story(), 'Truyện thử xóa')
      eq(be.objectCount('story-pdfs'), 2, 'hai PDF gốc')
      eq(be.objectCount('story-images'), 6, 'sáu ảnh (3 mỗi truyện)')
    })
    await t.step('Truyện chờ duyệt có nút "Xóa truyện" ở cuối editor; Hủy thì không xóa gì', async () => {
      await deleteSection.getByRole('button', { name: 'Xóa truyện' }).click()
      const dialog = p.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' })
      await dialog.waitFor()
      await dialog.getByText(/PDF gốc/).waitFor()
      await dialog.getByText(/Dọn ảnh không dùng/).waitFor()
      await dialog.getByRole('button', { name: 'Hủy' }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' }).waitFor({ state: 'detached' })
      ok(be.story(testId), 'truyện phải còn')
      eq(be.objectCount('story-pdfs'), 2, 'PDF còn')
    })
    await t.step('Xóa (đang có chỉnh sửa chưa lưu): xóa truyện + story_sources + PDF gốc; KHÔNG có lần lưu nháp nào sau khi xóa', async () => {
      await p.getByLabel('Nội dung Đoạn văn 2').fill('Chữ vừa sửa, chưa kịp tự lưu.')
      be.clearCalls()
      await deleteSection.getByRole('button', { name: 'Xóa truyện' }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' }).getByRole('button', { name: 'Xóa truyện', exact: true }).click()
      await p.waitForURL(`${APP}/admin/stories`)
      await p.waitForTimeout(2500) // quá hạn tự lưu (1,2 giây): nếu còn lưu nốt thì sẽ thấy admin_save_draft ở đây
      const names = be.callNames()
      const at = names.indexOf('stories-delete')
      ok(at >= 0, `chưa gọi xóa truyện: ${names.join(', ')}`)
      eq(names.slice(at + 1).filter((n) => n === 'admin_save_draft'), [], 'lưu nháp sau khi xóa')
      eq(be.state.stories.has(testId), false, 'truyện thử còn')
      eq(be.state.sources.has(testId), false, 'story_sources còn')
      eq(be.objectCount('story-pdfs'), 1, 'chỉ còn PDF của truyện giữ lại')
      eq([...be.state.sources.keys()], [keepId], 'nguồn còn lại là của truyện giữ lại')
      eq([...be.state.objects['story-pdfs'].keys()], [be.state.sources.get(keepId).path], 'PDF còn lại đúng của truyện giữ lại')
    })
    await t.step('Ảnh của truyện đã xóa CHƯA bị xóa (đợi "Dọn ảnh không dùng"); truyện giữ lại nguyên vẹn', async () => {
      eq(be.objectCount('story-images'), 6, 'ảnh trong Storage')
      eq(be.state.images.size, 6, 'dòng story_images')
      eq(be.story(keepId).status, 'review', 'truyện giữ lại')
      eq(be.story(keepId).draft.pages.length, 3, 'nội dung truyện giữ lại')
    })
    await t.step('Dọn ảnh: ảnh mới tải lên (< 10 phút) được giữ lại, không xóa gì', async () => {
      await p.goto(`${APP}/admin`)
      await p.getByRole('button', { name: 'Dọn ảnh không dùng' }).click()
      await p.getByText(/Không có ảnh nào cần dọn/).waitFor()
      eq(be.objectCount('story-images'), 6, 'không được xóa ảnh trong ân hạn')
    })
    await t.step('Dọn ảnh sau ân hạn: chỉ 3 ảnh của truyện đã xóa bị xóa (Storage + story_images); ảnh truyện giữ lại còn', async () => {
      for (const row of be.state.images.values()) row.created_at = new Date(Date.now() - 20 * 60 * 1000).toISOString()
      await p.reload()
      await p.getByRole('button', { name: 'Dọn ảnh không dùng' }).click()
      const dialog = p.getByRole('alertdialog', { name: 'Xác nhận dọn ảnh' })
      await dialog.waitFor({ timeout: 8000 })
      const text = (await dialog.innerText()).replace(/\s+/g, ' ')
      ok(/Sẽ xóa 3 ảnh không dùng/.test(text), `hộp xác nhận: ${text}`)
      ok(/Giữ lại: 3 ảnh đang nằm trong bản nháp/.test(text), `hộp xác nhận: ${text}`)
      await dialog.getByText(/Giữ lại: 3 ảnh đang nằm trong bản nháp/).waitFor()
      eq(be.objectCount('story-images'), 6, 'chưa xác nhận thì chưa xóa')
      await dialog.getByRole('button', { name: 'Xóa 3 ảnh' }).click()
      await p.getByText(/Đã dọn 3 ảnh không dùng/).first().waitFor({ timeout: 10000 })
      eq(be.objectCount('story-images'), 3, 'ảnh trong Storage')
      eq(be.state.images.size, 3, 'dòng story_images')
      const used = new Set(be.story(keepId).draft.pages.flatMap((pg) => pg.blocks).filter((b) => b.type === 'image').map((b) => b.image_path))
      eq([...be.state.objects['story-images'].keys()].sort(), [...used].sort(), 'ảnh còn lại phải đúng ảnh của truyện giữ lại')
      ok(used.has(be.story(keepId).cover_image), 'bìa truyện giữ lại còn nguyên')
    })
    await t.step('Truyện ĐÃ xuất bản: không có nút xóa, chỉ có hướng dẫn gỡ khỏi thư viện', async () => {
      await p.goto(`${APP}/admin/stories/${keepId}/preview`)
      await p.getByLabel('Tên truyện').waitFor()
      await p.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận xuất bản' }).getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await p.getByText(/Đã xuất bản: các nhóm được phép xem/).waitFor()
      eq(be.story(keepId).status, 'published', 'đã xuất bản')
      await deleteSection.getByText(/đang xuất bản nên chưa xóa được/).waitFor()
      eq(await deleteSection.getByRole('button', { name: 'Xóa truyện' }).count(), 0, 'không được có nút xóa')
    })
    await t.step('Database/repository vẫn chặn khi editor "cũ": truyện vừa được xuất bản ở nơi khác → xóa bị từ chối, PDF gốc còn nguyên', async () => {
      // Mô phỏng: editor mở lúc chưa xuất bản, nhưng truyện đã được xuất bản từ tab khác trước khi bấm xóa.
      const other = createBackend()
      const o = await open(other, 'F2')
      await login(o.page)
      const id = await importOk(o.page, 'cu.pdf', fixtures.story(), 'Truyện editor cũ')
      const section = o.page.getByRole('region', { name: 'Xóa truyện' })
      await section.getByRole('button', { name: 'Xóa truyện' }).click()
      const serverStory = other.story(id)
      serverStory.status = 'published'
      serverStory.published = { ...structuredClone(serverStory.draft), at: new Date().toISOString() }
      await o.page.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' }).getByRole('button', { name: 'Xóa truyện', exact: true }).click()
      await o.page.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' }).getByRole('alert').waitFor()
      await o.page.getByText(/đang xuất bản nên không xóa được/).first().waitFor()
      ok(other.story(id), 'truyện đã xuất bản phải còn')
      eq(other.objectCount('story-pdfs'), 1, 'PDF gốc của truyện đã xuất bản phải còn')
      eq(other.state.sources.has(id), true, 'story_sources phải còn')
      await o.ctx.close()
    })
    await t.step('Gỡ khỏi thư viện → truyện về nháp → xóa được (đúng quy trình dọn truyện thử)', async () => {
      await p.getByRole('button', { name: 'Gỡ khỏi thư viện' }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận gỡ khỏi thư viện' }).getByRole('button', { name: 'Gỡ khỏi thư viện' }).click()
      await deleteSection.getByRole('button', { name: 'Xóa truyện' }).click()
      await p.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' }).getByRole('button', { name: 'Xóa truyện', exact: true }).click()
      await p.waitForURL(`${APP}/admin/stories`)
      eq(be.state.stories.size, 0, 'không còn truyện nào')
      eq(be.objectCount('story-pdfs'), 0, 'không còn PDF nào')
      eq(be.state.sources.size, 0, 'không còn story_sources')
      eq(be.objectCount('story-images'), 3, 'ảnh chờ dọn')
    })
    await t.step('Sau khi xóa hết truyện, "Dọn ảnh không dùng" dọn nốt 3 ảnh cuối → Storage và story_images sạch', async () => {
      for (const row of be.state.images.values()) row.created_at = new Date(Date.now() - 20 * 60 * 1000).toISOString()
      await p.goto(`${APP}/admin`)
      // Các tab editor mà bài kiểm thử đóng đột ngột (page.goto) để lại "hợp đồng thuê" giữ ảnh tối đa 5 phút (LEASE_TTL_MS, theo thiết kế:
      // editor biến mất mà không dọn). Mô phỏng việc hợp đồng đã hết hạn; còn xóa bằng nút trong editor thì hợp đồng được trả ngay.
      await p.evaluate(() => localStorage.removeItem('icankid.editor-leases'))
      await p.reload()
      await p.getByRole('button', { name: 'Dọn ảnh không dùng' }).click()
      const dialog = p.getByRole('alertdialog', { name: 'Xác nhận dọn ảnh' })
      await dialog.waitFor({ timeout: 8000 }).catch(async () => {
        throw new Error('không thấy hộp xác nhận dọn ảnh; trang: ' + (await p.locator('body').innerText()).replace(/\n+/g, ' | ').split('Lưu trữ ảnh').at(-1).slice(0, 500))
      })
      await dialog.getByRole('button', { name: 'Xóa 3 ảnh' }).click()
      await p.getByText(/Đã dọn 3 ảnh không dùng/).first().waitFor({ timeout: 10000 })
      eq(be.objectCount('story-images'), 0, 'ảnh trong Storage')
      eq(be.state.images.size, 0, 'dòng story_images')
    })
    await ctx.close()
  }

  // ───────────────────────── E. Hồi quy đăng nhập admin ─────────────────────────
  t.section('E. Hồi quy: đăng nhập admin, danh sách truyện')
  {
    const be = createBackend()
    const { ctx, page: p } = await open(be, 'E')
    await t.step('Sai mật khẩu bị từ chối; chưa đăng nhập thì /admin/stories/new về trang đăng nhập', async () => {
      await p.goto(`${APP}/admin/stories/new`)
      await p.waitForURL(`${APP}/admin/login`)
      await p.getByLabel('Email').fill(ADMIN.email)
      await p.getByLabel('Mật khẩu').fill('sai-mat-khau')
      await p.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
      await p.getByRole('alert').first().waitFor()
      eq(be.objectCount('story-pdfs'), 0, 'không được tải gì lên khi chưa đăng nhập')
    })
    await t.step('Đăng nhập đúng → danh sách truyện (trống) và trang Thêm truyện mở được', async () => {
      await login(p)
      await p.goto(`${APP}/admin/stories`)
      await p.getByText('Chưa có truyện nào ở trạng thái này').waitFor()
      await p.getByRole('link', { name: '+ Thêm truyện' }).click()
      await p.getByRole('heading', { name: 'Thêm truyện mới' }).waitFor()
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
const passed = t.finish()
process.exit(passed ? 0 : 1)
