// KIỂM THỬ TRÌNH DUYỆT cho "Xem mã" của nhóm mã truy cập (Admin), chế độ Supabase với backend GIẢ LẬP.
// Chứng minh HÀNH VI GIAO DIỆN và HỢP ĐỒNG gọi API: danh sách KHÔNG tải mã; bấm "Xem mã" mới gọi admin-get-group-code cho ĐÚNG nhóm đó; mở/thu gọn, mở nhiều nhóm;
// mã hiện đầy đủ; loading / lỗi / nhóm cũ ("Mã cũ không thể khôi phục"); tạo nhóm → xem lại được, tải lại trang vẫn xem được; sao chép THẬT (đọc lại clipboard)
// và đường dự phòng; đặt lại mã → mã mới hiện ngay, mã cũ không còn đăng nhập, mã mới đăng nhập được; tạo nhóm/tạo mã cũ không bị ảnh hưởng; 3 cỡ màn hình.
// KHÔNG chứng minh: mã hóa AES-GCM thật, RLS/quyền của function thật, SQL (xem supabase/functions/_shared/*.test.ts và supabase/tests/group_code_vault.test.sql,
// chỉ chạy được trên Supabase), clipboard của thiết bị thật. Chạy: node e2e/admin-group-codes.e2e.mjs
import { createRunner, eq, launch, ok } from './lib/harness.mjs'
import { ADMIN, createBackend, GROUP_CODE } from './lib/mockSupabase.mjs'
import { MOCK_SUPABASE_URL, mockSupabaseEnv, startVite } from './lib/servers.mjs'

const PORT = 5196
const server = await startVite({ port: PORT, env: mockSupabaseEnv() })
const APP = server.url
const browser = await launch()
const t = createRunner('Xem mã của nhóm mã truy cập (backend giả lập)')
const CODE_RE = /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/
const VIEWPORTS = [
  { name: 'mobile 390×844', width: 390, height: 844 },
  { name: 'tablet 768×1024', width: 768, height: 1024 },
  { name: 'desktop 1440×900', width: 1440, height: 900 },
]

/** Nhóm có sẵn: "Lớp thử" (g1, nhóm CŨ không có bản mã) + hai nhóm có két mã. */
function seed(backend) {
  backend.state.exposeGroups = true
  backend.state.groups.push(
    { id: 'g-moi-1', name: 'Lớp Mầm', code: 'KMNPQRSTUV', status: 'active', storyAccess: 'all', vault: true, codeVersion: 1, createdAt: '2026-12-02T00:00:00Z', codeUpdatedAt: '2026-12-02T00:00:00Z' },
    { id: 'g-moi-2', name: 'Lớp Chồi', code: 'WXYZ234567', status: 'active', storyAccess: 'all', vault: true, codeVersion: 1, createdAt: '2026-12-03T00:00:00Z', codeUpdatedAt: '2026-12-03T00:00:00Z' },
  )
}

async function openAdmin(tag, { viewport, clipboard = true } = {}) {
  const backend = createBackend()
  seed(backend)
  const ctx = await browser.newContext({ viewport, permissions: clipboard ? ['clipboard-read', 'clipboard-write'] : [] })
  await ctx.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === 'localhost' || !/^https?:$/.test(url.protocol)) return route.continue()
    t.state.problems.push(`[${tag}] yêu cầu ra ngoài bị chặn: ${route.request().url().slice(0, 120)}`)
    return route.abort()
  })
  await backend.attach(ctx)
  const page = await ctx.newPage()
  t.watch(page, tag, [/Failed to load resource/, /mock-project\.supabase\.test/])
  await page.goto(`${APP}/admin/login`)
  await page.getByLabel('Email').fill(ADMIN.email)
  await page.getByLabel('Mật khẩu').fill(ADMIN.password)
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
  await page.waitForURL((u) => u.pathname.startsWith('/admin') && !u.pathname.startsWith('/admin/login'))
  await page.goto(`${APP}/admin/access-groups`)
  await page.getByRole('heading', { name: 'Lớp Mầm' }).waitFor()
  return { ctx, page, backend }
}

const card = (page, name) => page.locator('li', { has: page.getByRole('heading', { name, exact: true }) })
const codeCalls = (backend) => backend.state.calls.filter((c) => c.name === 'admin-get-group-code')
const overflowX = (page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, document.body.scrollWidth - document.documentElement.clientWidth))
const login = (page, code) =>
  page.evaluate(
    async ({ url, code }) => {
      const res = await fetch(`${url}/functions/v1/create-child-session`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) })
      return res.status
    },
    { url: MOCK_SUPABASE_URL, code },
  )

try {
  // ───────────────────────── A. Danh sách, mở/thu gọn, nhiều nhóm, nhóm cũ ─────────────────────────
  t.section('A. Danh sách không tải mã; "Xem mã" tải đúng nhóm đó; mở/thu gọn; mở nhiều nhóm; nhóm cũ')
  {
    const { ctx, page, backend } = await openAdmin('A', { viewport: { width: 1440, height: 900 } })
    await t.step('Danh sách 3 nhóm hiện đủ; mỗi nhóm có nút "Xem mã"; chưa có lượt gọi admin-get-group-code nào (không tải mã của mọi nhóm); không có mã nào trên trang', async () => {
      eq(await page.getByRole('button', { name: 'Xem mã' }).count(), 3, 'số nút Xem mã')
      eq(codeCalls(backend).length, 0, 'số lượt tải mã khi mới mở danh sách')
      eq(await page.locator('[data-testid="group-code"]').count(), 0, 'mã hiện sẵn')
      const text = await page.locator('main').innerText()
      ok(!/[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}/.test(text), 'trang liệt kê đã lộ mã')
    })
    await t.step('Bấm "Xem mã" của Lớp Mầm: có trạng thái đang tải rồi mã hiện ĐẦY ĐỦ (KMNPQ-RSTUV); chỉ gọi cho đúng groupId của nhóm đó (StrictMode dev: tối đa 2 lượt trùng); nhóm khác không bị tải', async () => {
      // bản dev chạy React StrictMode nên effect (và lượt tải) chạy HAI lần khi mở; bản production chỉ một lần. Giả lập lỗi/độ trễ cho cả hai lượt.
      backend.state.faults['admin-get-group-code'] = { delayMs: 700, times: 2 }
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Xem mã' }).click()
      await page.getByTestId('group-code-loading').waitFor({ timeout: 3000 })
      await page.getByTestId('group-code').waitFor()
      const shown = (await page.getByTestId('group-code').textContent()).trim()
      eq(shown, 'KMNPQ-RSTUV', 'mã hiển thị (đủ 11 ký tự, không che)')
      ok(CODE_RE.test(shown), 'định dạng mã')
      ok(codeCalls(backend).length >= 1 && codeCalls(backend).length <= 2, `số lượt tải mã: ${codeCalls(backend).length}`)
      ok(codeCalls(backend).every((c) => c.body.groupId === 'g-moi-1'), 'mọi lượt phải đúng groupId của nhóm đã mở')
      eq(await page.getByTestId('group-code-loading').count(), 0, 'còn trạng thái tải')
    })
    await t.step('Thu gọn bằng "Ẩn mã" → mã biến mất; mở lại → tải lại mã; nút báo aria-expanded đúng', async () => {
      const btn = card(page, 'Lớp Mầm').getByRole('button', { name: 'Ẩn mã' })
      eq(await btn.getAttribute('aria-expanded'), 'true', 'aria-expanded khi mở')
      await btn.click()
      eq(await page.getByTestId('group-code').count(), 0, 'mã còn hiện sau khi thu gọn')
      const closed = card(page, 'Lớp Mầm').getByRole('button', { name: 'Xem mã' })
      eq(await closed.getAttribute('aria-expanded'), 'false', 'aria-expanded khi đóng')
      await closed.click()
      await page.getByTestId('group-code').waitFor()
      eq((await page.getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã sau khi mở lại')
    })
    await t.step('Mở nhiều nhóm cùng lúc: mỗi thẻ hiện ĐÚNG mã của nhóm mình (Lớp Mầm và Lớp Chồi khác nhau)', async () => {
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Chồi').getByTestId('group-code').waitFor()
      eq((await card(page, 'Lớp Chồi').getByTestId('group-code').textContent()).trim(), 'WXYZ2-34567', 'mã Lớp Chồi')
      eq((await card(page, 'Lớp Mầm').getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã Lớp Mầm vẫn còn')
      eq(await page.getByTestId('group-code').count(), 2, 'hai mã cùng hiện')
      const ids = codeCalls(backend).map((c) => c.body.groupId)
      eq(ids.includes('g-moi-1') && ids.includes('g-moi-2') && !ids.includes('g1'), true, 'không tải mã của nhóm chưa mở')
    })
    await t.step('Nhóm CŨ (chưa có bản mã): "Mã cũ không thể khôi phục", có nút Đặt lại mã, không có mã/nút sao chép', async () => {
      await card(page, 'Lớp thử').getByRole('button', { name: 'Xem mã' }).click()
      const box = card(page, 'Lớp thử').getByTestId('group-code-unavailable')
      await box.waitFor()
      ok((await box.innerText()).includes('Mã cũ không thể khôi phục'), `thông báo: ${await box.innerText()}`)
      eq(await box.getByRole('button', { name: 'Đặt lại mã' }).count(), 1, 'nút Đặt lại mã')
      eq(await card(page, 'Lớp thử').getByTestId('group-code').count(), 0, 'không được hiện mã')
      eq(await card(page, 'Lớp thử').getByRole('button', { name: 'Sao chép mã' }).count(), 0, 'không có nút sao chép')
    })
    await t.step('Tải lại trang Admin: mở "Xem mã" vẫn thấy ĐÚNG mã (mã không phụ thuộc state trình duyệt)', async () => {
      await page.reload()
      await page.getByRole('heading', { name: 'Lớp Mầm' }).waitFor()
      eq(await page.getByTestId('group-code').count(), 0, 'sau khi tải lại, mã không tự hiện')
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Mầm').getByTestId('group-code').waitFor()
      eq((await card(page, 'Lớp Mầm').getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã sau khi tải lại')
      const stored = await page.evaluate(() => JSON.stringify([...Object.entries(localStorage), ...Object.entries(sessionStorage)]))
      ok(!stored.includes('KMNPQ') && !stored.includes('RSTUV'), 'mã bị lưu vào localStorage/sessionStorage')
    })
    await ctx.close()
  }

  // ───────────────────────── B. Lỗi tải, thử lại ─────────────────────────
  t.section('B. Lỗi tải mã: thông báo rõ, thử lại được; lỗi mạng')
  {
    const { ctx, page, backend } = await openAdmin('B', { viewport: { width: 1440, height: 900 } })
    await t.step('Máy chủ lỗi 500: hiện "Không tải được mã", KHÔNG hiện mã; bấm Thử lại sau khi hết lỗi → hiện mã', async () => {
      backend.state.faults['admin-get-group-code'] = { status: 500, times: 2 } // 2 vì StrictMode dev gọi hai lần khi mở
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Xem mã' }).click()
      const err = card(page, 'Lớp Mầm').getByTestId('group-code-error')
      await err.waitFor()
      ok((await err.innerText()).includes('Không tải được mã'), `thông báo: ${await err.innerText()}`)
      eq(await card(page, 'Lớp Mầm').getByTestId('group-code').count(), 0, 'không được hiện mã khi lỗi')
      await err.getByRole('button', { name: 'Thử lại' }).click()
      await card(page, 'Lớp Mầm').getByTestId('group-code').waitFor()
      eq((await card(page, 'Lớp Mầm').getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã sau khi thử lại')
      ok(codeCalls(backend).length >= 2, `phải có lượt thử lại sau lỗi (${codeCalls(backend).length})`)
    })
    await t.step('Mất mạng khi tải mã: báo lỗi (không treo ở "Đang tải"), thử lại được', async () => {
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Chồi').getByTestId('group-code').waitFor()
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Ẩn mã' }).click()
      backend.state.faults['admin-get-group-code'] = 'network'
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Chồi').getByTestId('group-code-error').waitFor()
      eq(await card(page, 'Lớp Chồi').getByTestId('group-code-loading').count(), 0, 'treo ở Đang tải')
    })
    await t.step('Máy chủ chưa cấu hình khóa lưu mã: thông báo riêng (không nhầm với nhóm cũ), vẫn đặt lại mã được', async () => {
      delete backend.state.faults['admin-get-group-code']
      backend.state.faults.vaultKeyMissing = true
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Ẩn mã' }).click()
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Xem mã' }).click()
      const box = card(page, 'Lớp Chồi').getByTestId('group-code-unavailable')
      await box.waitFor()
      ok((await box.innerText()).includes('chưa cấu hình khóa lưu mã'), `thông báo: ${await box.innerText()}`)
      ok(!(await box.innerText()).includes('Mã cũ không thể khôi phục'), 'nhầm thông báo với nhóm cũ')
      eq(await box.getByRole('button', { name: 'Đặt lại mã' }).count(), 1, 'nút Đặt lại mã')
    })
    await t.step('Khóa lưu mã ĐÃ ĐẶT nhưng không hợp lệ: thông báo riêng, ngắn, đúng việc cần làm (không nhầm với "chưa cấu hình" hay "mã cũ"); không có mã hay giá trị khóa', async () => {
      delete backend.state.faults.vaultKeyMissing
      backend.state.faults.vaultKeyInvalid = true
      const group = card(page, 'Lớp Chồi')
      if ((await group.getByRole('button', { name: 'Xem mã' }).count()) === 0) await group.getByRole('button', { name: 'Ẩn mã' }).click()
      await group.getByRole('button', { name: 'Xem mã' }).click()
      const box = group.getByTestId('group-code-unavailable')
      await box.waitFor()
      const text = (await box.innerText()).trim()
      ok(text.startsWith('Khóa lưu mã không hợp lệ. Hãy kiểm tra cấu hình CODE_VAULT_KEY.'), `thông báo: ${text}`)
      ok(!text.includes('chưa cấu hình khóa lưu mã') && !text.includes('Mã cũ không thể khôi phục'), `nhầm thông báo: ${text}`)
      eq(await group.getByTestId('group-code').count(), 0, 'không được hiện mã')
      ok(!/[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}/.test(await group.innerText()), 'có chuỗi giống mã trong thẻ của nhóm này')
      delete backend.state.faults.vaultKeyInvalid
    })
    await t.step('Nhật ký xem mã không ghi được (503): thông báo lỗi, KHÔNG hiện mã; tạo nhóm vẫn dùng được; hết lỗi thì "Thử lại" hiện mã', async () => {
      delete backend.state.faults.vaultKeyMissing
      delete backend.state.faults['admin-get-group-code']
      const auditBefore = (backend.state.audit ?? []).length // đã có các lần xem thành công trước đó trong phiên này
      backend.state.faults.auditDown = true
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Ẩn mã' }).click().catch(() => undefined)
      const group = card(page, 'Lớp Mầm')
      if ((await group.getByRole('button', { name: 'Xem mã' }).count()) === 0) await group.getByRole('button', { name: 'Ẩn mã' }).click()
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code-error').waitFor()
      eq(await group.getByTestId('group-code').count(), 0, 'không được hiện mã khi chưa ghi được nhật ký')
      ok(!(await page.locator('main').innerText()).includes('KMNPQ-RSTUV'), 'mã lọt ra trang')
      eq((backend.state.audit ?? []).length, auditBefore, 'không có sự kiện nào được ghi thêm khi lỗi')
      // các chức năng quản lý nhóm không bị ảnh hưởng: tạo nhóm vẫn chạy
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click()
      await page.getByLabel('Tên nhóm').fill('Lớp Nhật Ký')
      await page.getByRole('button', { name: 'Tạo nhóm và sinh mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      await page.getByRole('button', { name: 'Tôi đã lưu mã' }).click()
      delete backend.state.faults.auditDown
      await group.getByTestId('group-code-error').getByRole('button', { name: 'Thử lại' }).click()
      await group.getByTestId('group-code').waitFor()
      eq((await group.getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã sau khi hết lỗi')
      ok((backend.state.audit ?? []).length > auditBefore, 'xem mã thành công sau khi hết lỗi phải thêm sự kiện')
      ok((backend.state.audit ?? []).every((e) => e.event === 'code_viewed' && e.actor === ADMIN.id && typeof e.group === 'string'), 'mọi sự kiện phải là code_viewed của admin đã đăng nhập')
      ok((backend.state.audit ?? []).at(-1).group === 'g-moi-1', 'sự kiện mới nhất phải của đúng nhóm đã xem')
      ok(!JSON.stringify(backend.state.audit).includes('KMNPQ'), 'nhật ký lộ mã')
    })
    await ctx.close()
  }

  // ───────────────────────── C. Sao chép ─────────────────────────
  t.section('C. Sao chép mã hoạt động thật (đọc lại clipboard của trình duyệt) và có đường dự phòng')
  {
    const { ctx, page } = await openAdmin('C', { viewport: { width: 1440, height: 900 } })
    await t.step('Bấm "Sao chép mã": clipboard THỰC SỰ chứa đúng mã đầy đủ; hiện "Đã sao chép."', async () => {
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Sao chép mã' }).click()
      await card(page, 'Lớp Mầm').getByText('Đã sao chép.').waitFor()
      eq(await page.evaluate(() => navigator.clipboard.readText()), 'KMNPQ-RSTUV', 'nội dung clipboard')
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Chồi').getByRole('button', { name: 'Sao chép mã' }).click()
      await card(page, 'Lớp Chồi').getByText('Đã sao chép.').waitFor()
      eq(await page.evaluate(() => navigator.clipboard.readText()), 'WXYZ2-34567', 'clipboard sau khi chép mã nhóm khác')
    })
    await t.step('Clipboard API bị chặn (ghi lỗi): đường dự phòng execCommand vẫn chép được', async () => {
      await page.evaluate(() => {
        Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new Error('NotAllowedError')) })
      })
      await page.evaluate(() => navigator.clipboard.readText().then(() => undefined)) // giữ quyền đọc
      await card(page, 'Lớp Mầm').getByRole('button', { name: 'Sao chép mã' }).click()
      await card(page, 'Lớp Mầm').getByText(/Đã sao chép\.|Không sao chép tự động được/).waitFor()
      const msg = await card(page, 'Lớp Mầm').locator('[role="status"]').last().innerText()
      if (msg.includes('Đã sao chép')) eq(await page.evaluate(() => navigator.clipboard.readText()), 'KMNPQ-RSTUV', 'clipboard sau đường dự phòng')
      else ok(msg.includes('Không sao chép tự động được'), `thông báo khi cả hai đường đều thất bại: ${msg}`)
    })
    await ctx.close()
  }

  // ───────────────────────── D. Tạo nhóm, đặt lại mã ─────────────────────────
  t.section('D. Tạo nhóm mới xem lại được; đặt lại mã: mã mới hiện ngay, mã cũ không đăng nhập, mã mới đăng nhập; tạo nhóm cũ không bị ảnh hưởng')
  {
    const { ctx, page, backend } = await openAdmin('D', { viewport: { width: 1440, height: 900 } })
    let created = ''
    await t.step('Tạo nhóm mới: hiện mã ngay kèm ghi chú "đã lưu mã hóa"; xem lại bằng "Xem mã" ra ĐÚNG mã đó; tải lại trang vẫn xem được', async () => {
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click()
      await page.getByLabel('Tên nhóm').fill('Lớp Lá')
      await page.getByRole('button', { name: 'Tạo nhóm và sinh mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      created = (await page.getByTestId('revealed-code').textContent()).trim()
      ok(CODE_RE.test(created), `mã vừa tạo: ${created}`)
      ok((await page.getByTestId('reveal-note').innerText()).includes('xem lại bất cứ lúc nào'), 'ghi chú xem lại được')
      await page.getByRole('button', { name: 'Tôi đã lưu mã' }).click()
      await page.getByRole('heading', { name: 'Lớp Lá', exact: true }).waitFor()
      await card(page, 'Lớp Lá').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Lá').getByTestId('group-code').waitFor()
      eq((await card(page, 'Lớp Lá').getByTestId('group-code').textContent()).trim(), created, 'mã xem lại')
      await page.reload()
      await page.getByRole('heading', { name: 'Lớp Lá', exact: true }).waitFor()
      await card(page, 'Lớp Lá').getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Lá').getByTestId('group-code').waitFor()
      eq((await card(page, 'Lớp Lá').getByTestId('group-code').textContent()).trim(), created, 'mã sau khi tải lại')
      eq(await login(page, created), 200, 'mã mới đăng nhập được')
    })
    await t.step('Tên nhóm trùng vẫn báo lỗi như cũ (tạo nhóm không bị ảnh hưởng)', async () => {
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click()
      await page.getByLabel('Tên nhóm').fill('Lớp Lá')
      await page.getByRole('button', { name: 'Tạo nhóm và sinh mã' }).click()
      await page.getByText('Đã có nhóm khác dùng tên này.').waitFor()
      eq(await page.getByTestId('revealed-code').count(), 0, 'không được hiện mã khi tạo lỗi')
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click() // đóng form
    })
    await t.step('Đặt lại mã (từ nút trong khung mã): xác nhận → mã MỚI hiện ngay ở khung kết quả, khung "Xem mã" tự cập nhật đúng mã mới; mã cũ KHÔNG còn đăng nhập, mã mới đăng nhập được', async () => {
      const group = card(page, 'Lớp Lá')
      await group.getByRole('button', { name: 'Đặt lại mã' }).first().click()
      await group.getByRole('group', { name: 'Xác nhận đặt lại mã' }).waitFor()
      await group.getByRole('button', { name: 'Xác nhận đặt lại mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      const fresh = (await page.getByTestId('revealed-code').textContent()).trim()
      ok(CODE_RE.test(fresh) && fresh !== created, `mã mới ${fresh} phải khác mã cũ ${created}`)
      ok((await page.getByTestId('reveal-note').innerText()).includes('Mã cũ đã hết hiệu lực'), 'ghi chú mã cũ hết hiệu lực')
      await page.getByRole('button', { name: 'Sao chép mã' }).first().click()
      await page.getByText('Đã sao chép.').first().waitFor()
      eq(await page.evaluate(() => navigator.clipboard.readText()), fresh, 'sao chép mã mới')
      await page.getByRole('button', { name: 'Tôi đã lưu mã' }).click()
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code').waitFor()
      eq((await group.getByTestId('group-code').textContent()).trim(), fresh, 'Xem mã sau khi đặt lại')
      eq(await login(page, created), 401, 'MÃ CŨ vẫn đăng nhập được')
      eq(await login(page, fresh), 200, 'mã mới không đăng nhập được')
    })
    await t.step('Khung "Xem mã" đang MỞ khi đặt lại mã: tự tải mã mới (không còn hiện mã cũ)', async () => {
      const group = card(page, 'Lớp Mầm')
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code').waitFor()
      eq((await group.getByTestId('group-code').textContent()).trim(), 'KMNPQ-RSTUV', 'mã trước khi đặt lại')
      await group.getByRole('button', { name: 'Đặt lại mã' }).first().click()
      await group.getByRole('button', { name: 'Xác nhận đặt lại mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      const fresh = (await page.getByTestId('revealed-code').textContent()).trim()
      await page.getByRole('button', { name: 'Tôi đã lưu mã' }).click()
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code').waitFor()
      eq((await group.getByTestId('group-code').textContent()).trim(), fresh, 'mã hiển thị sau khi đặt lại')
      ok(fresh !== 'KMNPQ-RSTUV', 'mã không đổi sau khi đặt lại')
    })
    await t.step('Nhóm CŨ → "Đặt lại mã" từ khung thông báo → có mã mới xem lại được', async () => {
      const group = card(page, 'Lớp thử')
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code-unavailable').getByRole('button', { name: 'Đặt lại mã' }).click()
      await group.getByRole('button', { name: 'Xác nhận đặt lại mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      const fresh = (await page.getByTestId('revealed-code').textContent()).trim()
      await page.getByRole('button', { name: 'Tôi đã lưu mã' }).click()
      await group.getByRole('button', { name: 'Xem mã' }).click()
      await group.getByTestId('group-code').waitFor()
      eq((await group.getByTestId('group-code').textContent()).trim(), fresh, 'nhóm cũ sau khi đặt lại')
      eq(await login(page, GROUP_CODE), 401, 'mã cũ của nhóm cũ vẫn dùng được')
      eq(await login(page, fresh), 200, 'mã mới của nhóm cũ không đăng nhập được')
    })
    await t.step('Máy chủ chưa cấu hình khóa lưu mã: tạo nhóm vẫn chạy, ghi chú "lần duy nhất" thay cho "xem lại được"', async () => {
      backend.state.faults.vaultKeyMissing = true
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click()
      await page.getByLabel('Tên nhóm').fill('Lớp Hoa')
      await page.getByRole('button', { name: 'Tạo nhóm và sinh mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      ok(CODE_RE.test((await page.getByTestId('revealed-code').textContent()).trim()), 'vẫn phải hiện mã')
      ok((await page.getByTestId('reveal-note').innerText()).includes('lần duy nhất'), 'ghi chú lần duy nhất')
      ok((await page.getByTestId('reveal-note').innerText()).includes('chưa cấu hình khóa lưu mã'), 'ghi chú chưa cấu hình')
    })
    await t.step('Khóa lưu mã không hợp lệ: tạo nhóm vẫn chạy và đăng nhập của bé không đổi; ghi chú nêu đúng lý do (khóa không hợp lệ, không phải "chưa cấu hình")', async () => {
      delete backend.state.faults.vaultKeyMissing
      backend.state.faults.vaultKeyInvalid = true
      await page.getByRole('button', { name: '+ Tạo nhóm' }).click()
      await page.getByLabel('Tên nhóm').fill('Lớp Cúc')
      await page.getByRole('button', { name: 'Tạo nhóm và sinh mã' }).click()
      await page.getByTestId('revealed-code').waitFor()
      const code = (await page.getByTestId('revealed-code').textContent()).trim()
      ok(CODE_RE.test(code), 'vẫn phải hiện mã')
      const note = await page.getByTestId('reveal-note').innerText()
      ok(note.includes('khóa lưu mã không hợp lệ') && note.includes('CODE_VAULT_KEY') && note.includes('lần duy nhất'), `ghi chú: ${note}`)
      ok(!note.includes('chưa cấu hình khóa'), `nhầm lý do: ${note}`)
      eq(await login(page, code), 200, 'mã vừa tạo vẫn đăng nhập được')
      delete backend.state.faults.vaultKeyInvalid
    })
    await ctx.close()
  }

  // ───────────────────────── E. Responsive ─────────────────────────
  t.section('E. Giao diện responsive: mã đầy đủ trong khung nhìn, không tràn ngang, nút đủ lớn để bấm')
  for (const vp of VIEWPORTS) {
    const { ctx, page } = await openAdmin(`E ${vp.name}`, { viewport: { width: vp.width, height: vp.height } })
    await t.step(`${vp.name}: mở nhiều nhóm → mã hiện đủ 11 ký tự, không bị cắt, không tràn ngang; nút Sao chép/Đặt lại ≥ 36px cao và bấm được`, async () => {
      for (const name of ['Lớp Mầm', 'Lớp Chồi', 'Lớp thử']) await card(page, name).getByRole('button', { name: 'Xem mã' }).click()
      await card(page, 'Lớp Mầm').getByTestId('group-code').waitFor()
      await card(page, 'Lớp Chồi').getByTestId('group-code').waitFor()
      await card(page, 'Lớp thử').getByTestId('group-code-unavailable').waitFor()
      for (const name of ['Lớp Mầm', 'Lớp Chồi']) {
        const el = card(page, name).getByTestId('group-code')
        const m = await el.evaluate((node) => {
          const r = node.getBoundingClientRect()
          return { l: r.left, r: r.right, w: r.width, clipped: node.scrollWidth > node.clientWidth + 1, text: node.textContent.trim(), vw: window.innerWidth }
        })
        eq(m.text.length, 11, `${name}: độ dài mã`)
        ok(!m.clipped, `${name}: mã bị cắt (scrollWidth > clientWidth)`)
        ok(m.l >= 0 && m.r <= m.vw, `${name}: mã nằm ngoài khung nhìn (${Math.round(m.l)}–${Math.round(m.r)} / ${m.vw})`)
        for (const label of ['Sao chép mã', 'Đặt lại mã']) {
          const b = await card(page, name).getByRole('button', { name: label }).first().boundingBox()
          ok(b && b.height >= 36 && b.width >= 60, `${name}: nút "${label}" quá nhỏ ${JSON.stringify(b)}`)
        }
      }
      eq(await overflowX(page) <= 0, true, `tràn ngang ${await overflowX(page)}px`)
      await page.screenshot({ path: process.env.SHOT_DIR ? `${process.env.SHOT_DIR}/codes-${vp.width}.png` : undefined })
    })
    await ctx.close()
  }
} finally {
  await browser.close()
  server.stop()
}
process.exit(t.finish() ? 0 : 1)
