// KIỂM THỬ TRÌNH DUYỆT, chế độ DEMO LOCAL (VITE_DATA_SOURCE=local): nhập PDF thật → Preview Editor → xuất bản → bé đọc,
// cùng hồi quy các luồng cũ. Không dùng Supabase. Chạy:  node e2e/local.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { asFile, fixtures } from './lib/fixtures.mjs'
import { localEnv, startVite } from './lib/servers.mjs'

const PORT = 5181
const server = await startVite({ port: PORT, env: localEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Chế độ demo local')

const newPage = async (tag = 'p') => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await ctx.newPage()
  t.watch(page, tag)
  return { ctx, page }
}
const loaded = (page, selector) =>
  page.waitForFunction((s) => [...document.querySelectorAll(s)].some((i) => i.complete && i.naturalWidth > 0), selector, { timeout: 15000 })
const idbImageCount = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        const open = indexedDB.open('icankid-demo', 1)
        open.onupgradeneeded = () => open.result.createObjectStore('images', { keyPath: 'id' })
        open.onsuccess = () => {
          const req = open.result.transaction('images').objectStore('images').count()
          req.onsuccess = () => resolve(req.result)
        }
      }),
  )
const storedStories = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('icankid.stories') ?? 'null')?.stories ?? [])
/** localStorage còn chứa cả truyện mẫu: luôn tìm theo id, không lấy phần tử đầu. */
const storyById = async (page, id) => (await storedStories(page)).find((s) => s.id === id)
const choose = (page, name, bytes, mime) => page.getByLabel('File PDF truyện').setInputFiles(asFile(name, bytes, mime))
const analyze = async (page) => {
  await page.getByRole('button', { name: 'Phân tích PDF' }).click()
  await page.getByRole('heading', { name: 'Kết quả đọc PDF' }).waitFor({ timeout: 30000 })
}
const create = (page) => page.getByRole('button', { name: 'Tạo truyện và mở trình chỉnh sửa' }).click()
const importFixture = async (page, name, bytes, title) => {
  await page.goto(`${APP}/admin/stories/new`)
  await choose(page, name, bytes)
  if (title) await page.getByLabel('Tên truyện').fill(title)
  await analyze(page)
  await create(page)
  await page.waitForURL(/\/admin\/stories\/[^/]+\/preview$/, { timeout: 30000 })
  await page.getByLabel('Tên truyện').waitFor()
}

try {
  // ───────────────────────── A. Trang Thêm truyện: kiểm tra đầu vào ─────────────────────────
  t.section('A. Kiểm tra đầu vào')
  {
    const { ctx, page } = await newPage('A')
    await page.goto(`${APP}/admin/stories/new`)
    await t.step('Cảnh báo chế độ demo: dữ liệu chỉ ở trình duyệt, PDF gốc KHÔNG được lưu', async () => {
      await page.getByText(/Chế độ demo local/).first().waitFor()
      await page.getByText(/PDF gốc KHÔNG được lưu/).waitFor()
      await page.getByText(/trình duyệt hiện tại/).waitFor()
    })
    await t.step('Ghi rõ giới hạn 20 MB và 60 trang', async () => {
      await page.getByText('Tối đa 20 MB và 60 trang').first().waitFor()
    })
    await t.step('Bỏ trống tên + file: báo lỗi, chưa đọc gì', async () => {
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByText('Vui lòng nhập tên truyện.').waitFor()
      await page.getByText('Vui lòng chọn file PDF.').waitFor()
    })
    await t.step('Sai loại file (.png) bị từ chối ngay', async () => {
      await choose(page, 'anh.png', new Uint8Array([1, 2, 3]), 'image/png')
      await page.getByText('Chỉ nhận file PDF (.pdf).').waitFor()
    })
    await t.step('File > 20 MB bị từ chối ngay, trước khi đọc nội dung', async () => {
      await choose(page, 'to.pdf', fixtures.oversize())
      await page.getByText('File lớn hơn 20 MB.').waitFor()
    })
    await t.step('Đuôi .pdf nhưng nội dung không phải PDF → báo rõ', async () => {
      await choose(page, 'gia.pdf', fixtures.notPdf())
      await page.getByLabel('Tên truyện').fill('Thử')
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByText(/không phải file PDF hợp lệ/).waitFor()
    })
    await t.step('PDF hỏng (có chữ ký %PDF- nhưng cấu trúc hỏng) → báo không đọc được', async () => {
      await choose(page, 'hong.pdf', fixtures.corrupt())
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByText(/Không đọc được file PDF này/).waitFor()
    })
    await t.step('PDF 61 trang bị từ chối với thông báo rõ (không cắt cụt âm thầm)', async () => {
      await choose(page, 'dai.pdf', fixtures.tooManyPages())
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByText(/61 trang, vượt giới hạn 60 trang/).waitFor({ timeout: 30000 })
      eq(await storedStories(page), [], 'không được tạo truyện nào')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Nhập PDF có chữ + hình → Editor ─────────────────────────
  t.section('B. Nhập PDF có chữ và hình')
  const bundle = await newPage('B')
  const page = bundle.page
  let storyUrl = ''
  await t.step('Chọn file: tên truyện tự điền từ tên file; phân tích hiện báo cáo đúng số liệu', async () => {
    await page.goto(`${APP}/admin/stories/new`)
    await choose(page, 'truyen-thu-nghiem.pdf', fixtures.story())
    eq(await page.getByLabel('Tên truyện').inputValue(), 'truyen thu nghiem', 'tên tự điền')
    await analyze(page)
    await page.locator('dt', { hasText: 'Trang có chữ' }).waitFor()
    eq(await page.locator('dd').nth(0).innerText(), '3', 'trang có chữ')
    eq(await page.locator('dd').nth(1).innerText(), '0', 'trang quét')
    eq(await page.locator('dd').nth(3).innerText(), '3', 'số ảnh trang (mỗi trang PDF một ảnh)')
    eq((await storedStories(page)).some((s) => s.id === 'truyen-thu-nghiem'), false, 'phân tích chưa được lưu gì')
  })
  await t.step('Tạo truyện → mở Preview Editor; trạng thái "Chờ duyệt"; có thông báo demo', async () => {
    await create(page)
    await page.waitForURL(/\/admin\/stories\/truyen-thu-nghiem\/preview$/, { timeout: 30000 })
    storyUrl = page.url()
    await page.getByLabel('Tên truyện').waitFor()
    eq(await page.getByLabel('Tên truyện').inputValue(), 'truyen thu nghiem', 'tên')
    await page.getByText('Chờ duyệt', { exact: true }).first().waitFor()
    await page.getByText(/Nhập từ PDF \(chế độ demo\)/).waitFor()
    await page.getByText(/PDF gốc không được lưu/).first().waitFor()
  })
  await t.step('Dữ liệu lưu đúng: status review, 3 trang, ảnh bìa là ảnh trang đầu (idb:), 3 ảnh trang trong IndexedDB, KHÔNG có PDF', async () => {
    const story = await storyById(page, 'truyen-thu-nghiem')
    eq(story.status, 'review', 'status')
    eq(story.draft.pages.length, 3, 'số trang')
    ok(story.coverImage.startsWith('idb:'), `bìa: ${story.coverImage}`)
    eq(story.published, null, 'chưa xuất bản')
    eq(await idbImageCount(page), 3, 'số ảnh trong IndexedDB')
    const imageRefs = story.draft.pages.flatMap((p) => p.blocks.filter((b) => b.type === 'image').map((b) => b.imageUrl))
    ok(imageRefs.includes(story.coverImage), 'bìa phải là hình có trong truyện')
    const keys = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)])
    ok(!keys.some((k) => /pdf/i.test(k)), `khóa lưu trữ PDF lạ: ${keys}`)
  })
  await t.step('Editor: trang 1 có ảnh trang đứng trước rồi các đoạn chữ (chữ cho giọng đọc); hình tải được', async () => {
    const blocks = await page.locator('main ul > li').evaluateAll((els) => els.map((el) => (el.querySelector('textarea') ? 'text' : 'image')))
    eq(blocks, ['image', 'text', 'text'], 'thứ tự khối trang 1')
    ok((await page.getByLabel('Nội dung Đoạn văn 2').inputValue()).includes('Tho con di tim ban'), 'nội dung đoạn 1')
    await loaded(page, 'main ul > li img')
  })
  await t.step('Ảnh bìa hiển thị (ảnh nhúng, không phải khung báo lỗi)', async () => {
    await loaded(page, 'img[alt="Ảnh bìa hiện tại"]')
  })
  await t.step('Sửa chữ → tự lưu vào bản nháp', async () => {
    await page.getByLabel('Nội dung Đoạn văn 2').fill('Đoạn đã sửa bởi admin.')
    await page.getByText(/Đã lưu/).first().waitFor({ timeout: 10000 })
    const story = await storyById(page, 'truyen-thu-nghiem')
    ok(story.draft.pages[0].blocks[1].content === 'Đoạn đã sửa bởi admin.', 'bản nháp chưa lưu')
    eq(story.published, null, 'lưu nháp không được đụng bản xuất bản')
  })
  await t.step('Danh sách truyện: dòng mới "Chờ duyệt", ảnh bìa hiển thị', async () => {
    await page.goto(`${APP}/admin/stories`)
    const row = page.locator('tbody tr', { hasText: 'truyen thu nghiem' })
    await row.getByText('Chờ duyệt').waitFor()
    await loaded(page, 'tbody tr img')
  })
  await t.step('Đổi ảnh bìa: chỉ liệt kê hình có trong truyện + hình có sẵn, KHÔNG có nút tải ảnh mới', async () => {
    await page.goto(storyUrl)
    await page.getByRole('button', { name: 'Đổi ảnh bìa' }).click()
    await page.getByRole('heading', { name: 'Chọn ảnh bìa' }).waitFor()
    eq(await page.getByRole('button', { name: /Tải ảnh từ máy/ }).count(), 0, 'nút tải ảnh trong bảng chọn bìa')
    const choices = await page.getByTestId('cover-picker').locator('button[aria-pressed]').count()
    ok(choices >= 3, `số lựa chọn bìa: ${choices}`)
  })
  await t.step('Chọn ảnh bìa khác (ảnh thứ hai của truyện) → lưu và còn nguyên sau khi tải lại', async () => {
    const before = await storyById(page, 'truyen-thu-nghiem')
    const other = before.draft.pages.flatMap((p) => p.blocks).filter((b) => b.type === 'image').map((b) => b.imageUrl).find((u) => u !== before.coverImage)
    ok(other, 'không có ảnh thứ hai')
    await page.getByTestId('cover-picker').locator('button[aria-pressed="false"]').first().click()
    await page.getByText('Đã đổi ảnh bìa.').waitFor()
    const after = await storyById(page, 'truyen-thu-nghiem')
    ok(after.coverImage !== before.coverImage, 'bìa chưa đổi')
    await page.reload()
    await loaded(page, 'img[alt="Ảnh bìa hiện tại"]')
    eq((await storyById(page, 'truyen-thu-nghiem')).coverImage, after.coverImage, 'bìa sau khi tải lại')
  })
  await bundle.ctx.close()

  // ───────────────────────── C. PDF quét / hỗn hợp, kiểm tra xuất bản ─────────────────────────
  t.section('C. PDF quét, trang trống, và chặn xuất bản khi chưa đạt')
  {
    const { ctx, page } = await newPage('C')
    await t.step('PDF toàn trang quét: báo "không có lớp văn bản", không OCR, mỗi trang có ảnh chụp', async () => {
      await page.goto(`${APP}/admin/stories/new`)
      await choose(page, 'quet.pdf', fixtures.scan())
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByRole('heading', { name: 'Kết quả đọc PDF' }).waitFor({ timeout: 30000 })
      await page.getByText('PDF này không có lớp văn bản.').waitFor()
      await page.getByText(/không tự nhận dạng chữ \(không OCR\)/).first().waitFor()
      eq(await page.locator('dd').nth(1).innerText(), '2', 'trang quét')
    })
    await t.step('PDF hỗn hợp: nhập được; trang quét có ảnh chụp để gõ lại chữ; trang trống còn nguyên', async () => {
      await importFixture(page, 'hon-hop.pdf', fixtures.mixed(), 'Truyện hỗn hợp')
      await page.getByRole('button', { name: /Trang 2/ }).click()
      await loaded(page, 'main ul > li img')
      await page.getByRole('button', { name: /Trang 3/ }).click()
      await page.getByText('Trang này chưa có nội dung.').first().waitFor()
    })
    await t.step('Xuất bản BỊ CHẶN khi còn trang trống / chưa có chữ: liệt kê vấn đề, chưa đổi gì', async () => {
      await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await page.getByRole('alertdialog', { name: 'Chưa thể xuất bản' }).waitFor()
      await page.getByText(/Trang 3 đang trống/).waitFor()
      const story = await storyById(page, 'truyen-hon-hop')
      eq(story.status, 'review', 'trạng thái không đổi')
      eq(story.published, null, 'không có bản xuất bản')
      await page.getByRole('button', { name: 'Đã hiểu' }).click()
    })
    await t.step('Ảnh bìa không thuộc truyện → xuất bản bị chặn và cảnh báo ở panel bìa', async () => {
      await page.evaluate(() => {
        const data = JSON.parse(localStorage.getItem('icankid.stories'))
        data.stories.find((s) => s.id === 'truyen-hon-hop').coverImage = 'idb:khong-thuoc-truyen'
        localStorage.setItem('icankid.stories', JSON.stringify(data))
      })
      await page.reload()
      await page.getByText(/không nằm trong truyện/).first().waitFor()
      await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await page.getByRole('alertdialog', { name: 'Chưa thể xuất bản' }).waitFor()
      await page.getByRole('alertdialog', { name: 'Chưa thể xuất bản' }).getByText(/Ảnh bìa đang dùng một hình không nằm trong truyện/).waitFor()
      await page.getByRole('button', { name: 'Đã hiểu' }).click()
    })
    await t.step('Sửa xong (đặt lại bìa, xóa trang trống) → xuất bản được sau khi xác nhận', async () => {
      await page.getByRole('button', { name: 'Đổi ảnh bìa' }).click()
      await page.getByTestId('cover-picker').locator('button[aria-pressed="false"]').first().click()
      await page.getByText('Đã đổi ảnh bìa.').waitFor()
      await page.getByRole('button', { name: /Trang 3/ }).click()
      await page.getByRole('button', { name: 'Xóa trang', exact: true }).click()
      await page.getByRole('button', { name: /Trang 2/ }).click()
      await page.getByRole('button', { name: '+ Đoạn văn' }).click()
      await page.getByLabel(/Nội dung Đoạn văn \d/).last().fill('Chữ gõ lại từ ảnh quét.')
      await page.getByText(/Đã lưu/).first().waitFor({ timeout: 10000 })
      await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await page.getByRole('alertdialog', { name: 'Xác nhận xuất bản' }).waitFor()
      eq(await page.getByRole('alertdialog', { name: 'Chưa thể xuất bản' }).count(), 0, 'còn vấn đề')
      await page.getByRole('button', { name: 'Xuất bản demo' }).click()
      await page.getByText(/Đã xuất bản demo/).waitFor()
      const story = await storyById(page, 'truyen-hon-hop')
      eq(story.status, 'published', 'status')
      ok(story.published, 'có bản xuất bản')
    })
    await ctx.close()
  }

  // ───────────────────────── D. Bé đọc truyện đã xuất bản ─────────────────────────
  t.section('D. Bé chỉ đọc truyện đã xuất bản')
  {
    const { ctx, page } = await newPage('D')
    await t.step('Nhập PDF (A) giữ ở "Chờ duyệt", PDF (B) xuất bản; bé chỉ thấy truyện đã xuất bản, ảnh bìa hiển thị', async () => {
      await importFixture(page, 'nhap.pdf', fixtures.story(), 'Truyện chỉ là nháp')
      await importFixture(page, 'xuatban.pdf', fixtures.story(), 'Truyện đã xuất bản')
      await page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await page.getByRole('button', { name: 'Xuất bản demo' }).click()
      await page.getByText(/Đã xuất bản demo/).waitFor()
      await page.goto(`${APP}/`)
      await page.getByLabel('Mã truy cập của bé').fill('BEYEU2026')
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await page.waitForURL(`${APP}/library`)
      await page.getByText('Truyện đã xuất bản').first().waitFor()
      eq(await page.getByText('Truyện chỉ là nháp').count(), 0, 'truyện nháp bị lộ cho bé')
      await loaded(page, 'a[href="/story/truyen-da-xuat-ban"] img')
    })
    await t.step('Bé mở truyện: thấy tên truyện và hình (HTML, không có PDF viewer), chữ của truyện KHÔNG hiện trong sách (chỉ dùng cho giọng đọc); mở truyện nháp bị chặn', async () => {
      await page.goto(`${APP}/story/truyen-da-xuat-ban`)
      await page.getByRole('heading', { name: 'Truyện đã xuất bản' }).waitFor()
      await loaded(page, 'main img')
      eq(await page.locator('.book-stage').getByText(/Tho con di tim ban/).count(), 0, 'chữ của truyện không được hiển thị trong sách')
      eq(await page.locator('iframe, embed, object').count(), 0, 'không được có PDF viewer')
      await page.goto(`${APP}/story/truyen-chi-la-nhap`)
      await page.getByRole('heading', { name: 'Không tìm thấy truyện' }).waitFor()
    })
    await ctx.close()
  }

  // ───────────────────────── E. Lỗi bộ nhớ trình duyệt và hủy ─────────────────────────
  t.section('E. Lỗi quota, hủy, hoàn tác')
  {
    const { ctx, page } = await newPage('E')
    await t.step('Hết bộ nhớ localStorage ở bước ghi ảnh bìa → báo rõ, HOÀN TÁC sạch (không truyện, không ảnh mồ côi)', async () => {
      await page.goto(`${APP}/admin/stories/new`)
      await choose(page, 'quota.pdf', fixtures.story())
      await analyze(page)
      await page.evaluate(() => {
        const original = Storage.prototype.setItem
        let writes = 0
        Storage.prototype.setItem = function (key, value) {
          if (key === 'icankid.stories' && ++writes === 3) throw new DOMException('full', 'QuotaExceededError') // lần 3 = đổi bìa
          return original.call(this, key, value)
        }
      })
      await create(page)
      await page.getByText(/Bộ nhớ trình duyệt đã đầy/).waitFor({ timeout: 30000 })
      await page.getByText(/đã được hoàn tác, không để lại gì/).waitFor()
      eq((await storedStories(page)).some((s) => s.id === 'quota'), false, 'truyện dở dang còn sót')
      eq(await idbImageCount(page), 0, 'ảnh mồ côi trong IndexedDB')
      await page.getByRole('button', { name: 'Tạo truyện và mở trình chỉnh sửa' }).waitFor() // vẫn thử lại được
    })
    await t.step('Hết bộ nhớ IndexedDB ở ảnh thứ hai → báo rõ, xóa ảnh thứ nhất và truyện', async () => {
      await page.evaluate(() => {
        const original = IDBObjectStore.prototype.add
        let calls = 0
        IDBObjectStore.prototype.add = function (...args) {
          if (++calls === 2) throw new DOMException('full', 'QuotaExceededError')
          return original.apply(this, args)
        }
      })
      await create(page)
      await page.getByText(/Bộ nhớ trình duyệt đã đầy, không lưu thêm ảnh được/).waitFor({ timeout: 30000 })
      eq((await storedStories(page)).some((s) => s.id === 'quota'), false, 'truyện dở dang còn sót')
      eq(await idbImageCount(page), 0, 'ảnh mồ côi trong IndexedDB')
    })
    await ctx.close()
  }
  {
    const { ctx, page } = await newPage('E2')
    await t.step('Hủy trong lúc đang mở/đọc PDF → về form, không lưu gì', async () => {
      await page.route('**/pdf.worker*', async (route) => {
        await new Promise((r) => setTimeout(r, 3000)) // giữ bước mở PDF đủ lâu để bấm Hủy
        await route.continue()
      })
      await page.goto(`${APP}/admin/stories/new`)
      await choose(page, 'huy.pdf', fixtures.story())
      await page.getByRole('button', { name: 'Phân tích PDF' }).click()
      await page.getByRole('button', { name: 'Hủy' }).click()
      await page.getByText('Đã hủy đọc PDF.').waitFor({ timeout: 20000 })
      await page.getByRole('button', { name: 'Phân tích PDF' }).waitFor()
      eq(await storedStories(page), [], 'không được lưu gì')
    })
    await ctx.close()
  }

  // ───────────────────────── F. Hồi quy các luồng cũ ─────────────────────────
  t.section('F. Hồi quy: bé nhập mã, thư viện, đọc truyện; admin; nhóm mã')
  {
    const { ctx, page } = await newPage('F')
    await t.step('Bé nhập SAI mã → thông báo thân thiện; đúng mã → vào thư viện có truyện mẫu', async () => {
      await page.goto(`${APP}/`)
      await page.getByLabel('Mã truy cập của bé').fill('SAIMA123')
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await page.getByText(/Mã chưa đúng rồi/).waitFor()
      await page.getByLabel('Mã truy cập của bé').fill('beyeu-2026')
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await page.waitForURL(`${APP}/library`)
      await page.locator('a[href^="/story/"]').first().waitFor()
      ok((await page.locator('a[href^="/story/"]').count()) >= 3, 'ít truyện mẫu')
    })
    await t.step('Thư viện: ảnh bìa tĩnh của truyện mẫu vẫn hiển thị; tìm kiếm theo tên', async () => {
      await loaded(page, 'a[href^="/story/"] img')
      await page.getByLabel('Tìm truyện').fill('tho')
      await page.getByText(/Thỏ con/).first().waitFor()
    })
    await t.step('Đọc truyện mẫu: lật trang bằng nút, hết truyện, rồi Thoát → mất quyền vào /library', async () => {
      // Khung nhìn hẹp hơn 700 px → Reader hiện MỘT trang (hai trang được kiểm ở book-spread.e2e.mjs). Reader không còn nút "Thoát": quay về thư viện rồi thoát ở header thư viện.
      await page.setViewportSize({ width: 690, height: 900 })
      await page.locator('a[href^="/story/"]').first().click()
      await page.waitForURL(/\/story\//)
      await page.getByRole('button', { name: 'Trang tiếp theo' }).first().click()
      await page.getByText(/Trang 2/).first().waitFor()
      await page.getByRole('link', { name: 'Thư viện' }).first().click()
      await page.waitForURL(`${APP}/library`)
      await page.getByRole('button', { name: /Thoát/ }).first().click()
      await page.waitForURL(`${APP}/`)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.goto(`${APP}/library`)
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).waitFor()
    })
    await t.step('Admin: tổng quan, danh sách truyện mẫu có đủ trạng thái, bộ lọc "Chờ duyệt"', async () => {
      await page.goto(`${APP}/admin`)
      await page.getByRole('heading', { name: 'Tổng quan' }).waitFor()
      await page.goto(`${APP}/admin/stories`)
      await page.locator('tbody tr').first().waitFor()
      ok((await page.locator('tbody tr').count()) >= 6, 'ít dòng truyện')
      await page.getByRole('button', { name: /Chờ duyệt/ }).click()
      ok((await page.locator('tbody tr').count()) >= 1, 'bộ lọc Chờ duyệt rỗng')
    })
    await t.step('Admin: mở editor truyện mẫu, sửa chữ → tự lưu; không có panel nguồn PDF', async () => {
      await page.goto(`${APP}/admin/stories/gau-con-ngu-dong/preview`)
      await page.getByLabel('Tên truyện').waitFor()
      eq(await page.getByText(/Nhập từ PDF/).count(), 0, 'truyện mẫu không nhập từ PDF')
      await page.getByLabel(/Nội dung Đoạn văn \d/).first().fill('Chữ đã sửa trong hồi quy.')
      await page.getByText(/Đã lưu/).first().waitFor({ timeout: 10000 })
    })
    await t.step('Nhóm mã truy cập (demo): hiển thị 4 nhóm mẫu; thao tác ghi báo rõ là chưa thực hiện', async () => {
      await page.goto(`${APP}/admin/access-groups`)
      await page.getByRole('heading', { name: 'Lớp Mầm 1', exact: true }).waitFor()
      eq(await page.locator('main ul > li h2').count(), 4, 'số nhóm')
    })
    await ctx.close()
  }

  // ───────────────────────── G. Xóa truyện chưa xuất bản và dọn ảnh ─────────────────────────
  t.section('G. Xóa truyện chưa xuất bản và "Dọn ảnh không dùng" (demo local)')
  {
    const { ctx, page } = await newPage('G')
    const deleteSection = page.getByRole('region', { name: 'Xóa truyện' })
    await t.step('Truyện chờ duyệt xóa được ở cuối editor (có xác nhận, nêu rõ ảnh được dọn riêng); sau đó biến mất khỏi danh sách', async () => {
      await importFixture(page, 'xoa.pdf', fixtures.story(), 'Truyện thử xóa')
      eq((await storyById(page, 'truyen-thu-xoa')).status, 'review', 'đang chờ duyệt')
      eq(await idbImageCount(page), 3, 'ảnh trong IndexedDB')
      await deleteSection.getByRole('button', { name: 'Xóa truyện' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Xác nhận xóa truyện' })
      await dialog.getByText(/xóa khỏi trình duyệt này/).waitFor()
      await dialog.getByText(/Dọn ảnh không dùng/).waitFor()
      eq(await dialog.getByText(/PDF gốc/).count(), 0, 'demo local không có PDF gốc để nhắc')
      await dialog.getByRole('button', { name: 'Xóa truyện', exact: true }).click()
      await page.waitForURL(`${APP}/admin/stories`)
      eq(await storyById(page, 'truyen-thu-xoa'), undefined, 'truyện còn trong localStorage')
      await page.locator('tbody tr').first().waitFor()
      eq(await page.getByText('Truyện thử xóa').count(), 0, 'truyện còn trong danh sách')
    })
    await t.step('Ảnh chưa bị xóa ngay; "Dọn ảnh không dùng" giữ ảnh mới (ân hạn 10 phút)', async () => {
      eq(await idbImageCount(page), 3, 'ảnh vẫn còn')
      await page.goto(`${APP}/admin`)
      await page.getByRole('button', { name: 'Dọn ảnh không dùng' }).click()
      await page.getByText(/Không có ảnh nào cần dọn/).waitFor()
      eq(await idbImageCount(page), 3, 'ảnh trong ân hạn không được xóa')
    })
    await t.step('Truyện mẫu ĐÃ xuất bản: không có nút xóa, có hướng dẫn gỡ khỏi thư viện', async () => {
      await page.goto(`${APP}/admin/stories/tho-con-va-cu-ca-rot-vang/preview`)
      await page.getByLabel('Tên truyện').waitFor()
      await deleteSection.getByText(/đang xuất bản nên chưa xóa được/).waitFor()
      eq(await deleteSection.getByRole('button', { name: 'Xóa truyện' }).count(), 0, 'không được có nút xóa')
    })
    await ctx.close()
  }

  // ───────────────────────── H. Demo local khi trình duyệt báo offline ─────────────────────────
  t.section('H. Demo local, navigator.onLine = false: ảnh cục bộ/tĩnh vẫn được thử tải và đọc được (không tạm dừng sớm); ảnh tĩnh KHÔNG tải được thì báo mất mạng')
  {
    // Trình duyệt báo offline (tín hiệu tham khảo); máy chủ dev vẫn trả lời được ảnh cùng origin và IndexedDB không cần mạng.
    const offlineInit = () => {
      window.__net = { online: false }
      Object.defineProperty(navigator, 'onLine', { get: () => window.__net.online, configurable: true })
      window.__setOnline = (value) => {
        window.__net.online = value
        window.dispatchEvent(new Event(value ? 'online' : 'offline'))
      }
    }
    const enterLibrary = async (page) => {
      await page.goto(`${APP}/`)
      await page.getByLabel('Mã truy cập của bé').fill('BEYEU2026')
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await page.waitForURL(`${APP}/library`)
    }
    const { ctx, page } = await newPage('H')
    await t.step('Truyện mẫu (ảnh tĩnh cùng origin) khi onLine=false: KHÔNG báo "Chưa có mạng"; ảnh được thử tải thật; vào đọc được và ảnh hiện', async () => {
      await page.addInitScript(offlineInit)
      await enterLibrary(page)
      const imageRequests = []
      page.on('request', (r) => r.resourceType() === 'image' && imageRequests.push(r.url()))
      await page.goto(`${APP}/story/tho-con-va-cu-ca-rot-vang`)
      await page.waitForSelector('[data-book-ready="true"]', { timeout: 20000 })
      eq(await page.getByText('Chưa có mạng').count(), 0, 'không được báo mất mạng khi ảnh không cần mạng')
      await loaded(page, 'main img')
      ok(imageRequests.some((u) => u.includes('/illustrations/')), `ảnh tĩnh phải được thử tải thật: ${imageRequests.length} yêu cầu ảnh`)
    })
    await t.step('Truyện nhập từ PDF (ảnh trong IndexedDB) khi onLine=false: đọc được và ảnh hiện (không cần mạng)', async () => {
      // Nhập và xuất bản khi còn online, rồi CÙNG trang đó chuyển sang tín hiệu offline (không sao chép bộ nhớ sang context khác: IndexedDB xuất/nhập
      // qua storageState không giữ nguyên dữ liệu ảnh).
      const second = await newPage('H-import')
      await importFixture(second.page, 'offline.pdf', fixtures.story(), 'Truyện đọc offline')
      await second.page.getByRole('button', { name: 'Xuất bản', exact: true }).click()
      await second.page.getByRole('button', { name: 'Xuất bản demo' }).click()
      await second.page.getByText(/Đã xuất bản demo/).waitFor()
      await second.page.addInitScript(offlineInit) // áp dụng cho các lần tải trang sau
      await enterLibrary(second.page)
      await second.page.goto(`${APP}/story/truyen-doc-offline`)
      await second.page.waitForSelector('[data-book-ready="true"]', { timeout: 20000 })
      eq(await second.page.getByText('Chưa có mạng').count(), 0, 'ảnh IndexedDB không cần mạng')
      await loaded(second.page, 'main img')
      await second.ctx.close()
    })
    await ctx.close()
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } })
    const page = await ctx.newPage()
    t.watch(page, 'H3', [/Failed to load resource/, /net::ERR/])
    let blocked = true
    let attempts = 0
    await page.route('**/illustrations/**', (route) => {
      if (!blocked) return route.continue()
      attempts++
      return route.abort('internetdisconnected')
    })
    await page.addInitScript(() => {
      window.__net = { online: false }
      Object.defineProperty(navigator, 'onLine', { get: () => window.__net.online, configurable: true })
      window.__setOnline = (value) => {
        window.__net.online = value
        window.dispatchEvent(new Event(value ? 'online' : 'offline'))
      }
    })
    await t.step('Ảnh tĩnh THẬT SỰ không tải được khi onLine=false: báo "Chưa có mạng" sau vài lần thử (không báo "hình lỗi", không thử lại hàng loạt); có mạng lại thì tự tải tiếp', async () => {
      await page.goto(`${APP}/`)
      await page.getByLabel('Mã truy cập của bé').fill('BEYEU2026')
      await page.getByRole('button', { name: /Vào thư viện truyện/ }).click()
      await page.waitForURL(`${APP}/library`)
      attempts = 0
      await page.goto(`${APP}/story/tho-con-va-cu-ca-rot-vang`)
      await page.locator('[data-preload-problem="offline"]').waitFor({ timeout: 15000 })
      const atDetection = attempts
      ok(atDetection >= 1 && atDetection <= 8, `chỉ vài lần thử trước khi dừng (đã ${atDetection})`)
      eq(await page.getByText(/hình bị lỗi/).count(), 0, 'không phải "hình bị lỗi"')
      await page.waitForTimeout(3000)
      eq(attempts, atDetection, 'sau khi dừng không còn yêu cầu nào')
      blocked = false
      await page.evaluate(() => window.__setOnline(true))
      await page.waitForSelector('[data-book-ready="true"]', { timeout: 20000 })
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
const passed = t.finish()
process.exit(passed ? 0 : 1)
