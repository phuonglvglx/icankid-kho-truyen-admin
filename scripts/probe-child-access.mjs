// KIỂM TRA THỰC TẾ hệ thống mã truy cập nhóm bằng API thật (Edge Functions + RPC + Storage) của project Supabase.
// Dùng SAU KHI đã áp dụng migration 20261208000005 + 20261208000006, đặt secret CODE_PEPPER/ALLOWED_ORIGINS và deploy 8 Edge Functions.
// KHUYẾN NGHỊ: chạy trên STAGING trước. Chỉ chạy trên project thật khi đã đọc kỹ phần "ẢNH HƯỞNG" bên dưới.
//
// Chạy:
//   PROBE_ADMIN_EMAIL=... PROBE_ADMIN_PASSWORD=... node --env-file=.env scripts/probe-child-access.mjs [cờ]
//
// Cờ (đều KHÔNG bật mặc định):
//   --with-rate-limit        Thử giới hạn tốc độ nhập mã (burst đồng thời, mã đúng khi đang bị chặn, giả mạo header IP).
//   --expect-ip-limiting     Bạn đã đặt secret CLIENT_IP_HEADER trên server: hạn mức mỗi IP là 8 lần sai. Nếu KHÔNG đặt cờ này,
//                            script giả định server chạy chế độ "global" (không có IP đáng tin): hạn mức 100 lần sai.
//   --allow-global-block     BẮT BUỘC khi dùng --with-rate-limit mà không có --expect-ip-limiting: ở chế độ global, bài thử sẽ
//                            chặn việc nhập mã của TOÀN BỘ người dùng project trong tối đa ~10 phút. Chỉ dùng trên staging.
//
// ẢNH HƯỞNG khi dùng --with-rate-limit:
//   * Chế độ IP: IP/đường mạng của máy chạy script bị chặn 1+ phút (chạy lặp lại thì thời gian chặn tăng dần tới 60 phút).
//   * Chế độ global: mọi người dùng nhập mã bị chặn tới ~10 phút.
//   * Không thay đổi cấu hình giới hạn (các hằng số nằm trong hàm SQL, không thể đổi qua API). Chỉ tạo/đổi các dòng đếm trong rate_limits.
//
// AN TOÀN DỮ LIỆU:
//  * Chỉ TẠO các nhóm thử tên "probe-<ngẫu nhiên>-…" (và phiên của chúng) rồi XÓA CHÍNH các nhóm đó ở cuối, KỂ CẢ khi script
//    lỗi giữa chừng (khối finally bao cả bước tạo nhóm). Sau khi xóa, script quét lại theo đúng tiền tố ngẫu nhiên của lần chạy
//    này để chắc chắn không còn sót (kể cả nhóm đã được tạo nhưng phản hồi bị mất). Không đụng tới nhóm, truyện, ảnh có sẵn.
//  * Cần tài khoản admin thật (đã nằm trong admin_users) để tạo nhóm. Không in khóa, mật khẩu, mã truy cập hay token.
//  * Hạng mục KHÔNG thể kiểm tra qua API công khai được ghi rõ là SKIP kèm lý do — không tính là đạt.
import { randomBytes, randomInt } from 'node:crypto'

const BASE = (process.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
const ANON = process.env.VITE_SUPABASE_ANON_KEY ?? ''
const EMAIL = process.env.PROBE_ADMIN_EMAIL ?? ''
const PASSWORD = process.env.PROBE_ADMIN_PASSWORD ?? ''
const ORIGIN = process.env.PROBE_ORIGIN ?? '' // đặt nếu ALLOWED_ORIGINS không chấp nhận yêu cầu không có Origin
const RATE = process.argv.includes('--with-rate-limit')
const EXPECT_IP = process.argv.includes('--expect-ip-limiting')
const ALLOW_GLOBAL_BLOCK = process.argv.includes('--allow-global-block')
if (!BASE || !ANON || !EMAIL || !PASSWORD) {
  console.error('Thiếu VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY / PROBE_ADMIN_EMAIL / PROBE_ADMIN_PASSWORD.')
  process.exit(2)
}
if (RATE && !EXPECT_IP && !ALLOW_GLOBAL_BLOCK) {
  console.error(
    '--with-rate-limit mà KHÔNG có --expect-ip-limiting nghĩa là server đang chạy chế độ "global": bài thử sẽ chặn nhập mã của\n' +
      'TOÀN BỘ người dùng project trong tối đa ~10 phút. Hãy:\n' +
      '  • chạy trên STAGING và thêm --allow-global-block, hoặc\n' +
      '  • nếu đã đặt secret CLIENT_IP_HEADER, thêm --expect-ip-limiting (chỉ chặn IP của máy này).',
  )
  process.exit(2)
}

const results = []
const record = (n, name, verdict, detail = '') => {
  results.push({ n, name, verdict, detail })
  const mark = { PASS: '✓', FAIL: '✗', SKIP: '–' }[verdict]
  console.log(`  ${mark} ${String(n).padStart(2)}. ${name}${detail ? `\n        ${detail}` : ''}`)
}
const check = (n, name, ok, detail = '') => record(n, name, ok ? 'PASS' : 'FAIL', detail)

async function http(url, { method = 'POST', headers = {}, body } = {}) {
  try {
    const res = await fetch(url, {
      method,
      headers: { apikey: ANON, ...(ORIGIN ? { origin: ORIGIN } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* không phải JSON */ }
    return { status: res.status, json, text, headers: res.headers }
  } catch (e) {
    return { status: 0, json: null, text: String(e?.message ?? e), headers: new Headers() }
  }
}
const fn = (name, body, token, extra = {}) => http(`${BASE}/functions/v1/${name}`, { body: body ?? {}, headers: { ...(token ? { 'x-child-session': token } : {}), ...extra } })
const rpc = (name, body, bearer) => http(`${BASE}/rest/v1/rpc/${name}`, { body: body ?? {}, headers: bearer ? { authorization: `Bearer ${bearer}` } : {} })
const rest = (path, bearer) => http(`${BASE}/rest/v1/${path}`, { method: 'GET', headers: bearer ? { authorization: `Bearer ${bearer}` } : {} })

// Mã SAI nhưng ĐÚNG ĐỊNH DẠNG (10 ký tự trong bảng 31 ký tự của server). Mã sai định dạng bị server loại trước khi chạm database
// nên KHÔNG được tính là lần sai: dùng chúng sẽ làm bài thử giới hạn tốc độ cho kết quả sai. Xác suất trùng mã thật ≈ 0.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const wrongCode = () => Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
// IPv4 công cộng ngẫu nhiên (tránh dải nội bộ mà server từ chối) để thử giả mạo header
const FIRST_OCTETS = [34, 52, 80, 91, 104, 151, 185, 203]
const fakeIp = () => `${FIRST_OCTETS[randomInt(FIRST_OCTETS.length)]}.${randomInt(256)}.${randomInt(256)}.${1 + randomInt(254)}`

// ── Đăng nhập admin ──
const login = await http(`${BASE}/auth/v1/token?grant_type=password`, { body: { email: EMAIL, password: PASSWORD } })
const adminToken = login.json?.access_token
if (!adminToken) {
  console.error(`Không đăng nhập được admin (HTTP ${login.status}). Kiểm tra PROBE_ADMIN_EMAIL / PROBE_ADMIN_PASSWORD.`)
  process.exit(2)
}

// Mọi nhóm thử mang tiền tố riêng của LẦN CHẠY NÀY; chỉ những nhóm đó mới bị xóa.
const tag = randomBytes(4).toString('hex')
const prefix = `probe-${tag}-`
const createdIds = []
async function newGroup(label) {
  const r = await fn('admin-create-group', { name: `${prefix}${label}` }, null, { authorization: `Bearer ${adminToken}` })
  const id = r.json?.group?.id
  if (id) createdIds.push(id) // ghi nhận NGAY khi tạo được, trước mọi bước có thể lỗi
  if (r.status !== 201 || !r.json?.code || !id) throw new Error(`Không tạo được nhóm thử "${label}": HTTP ${r.status} ${r.json?.error ?? ''}`)
  return { id, code: r.json.code }
}
const signIn = async (code) => (await fn('create-child-session', { code })).json?.sessionToken ?? null

let aborted = false
try {
  console.log('\nChuẩn bị: tạo nhóm thử')
  const A = await newGroup('A') // xem tất cả truyện đã xuất bản
  const B = await newGroup('B') // để kiểm tra "reset/khóa nhóm này không ảnh hưởng nhóm kia"
  const C = await newGroup('C') // chỉ xem truyện được chọn (không chọn truyện nào)
  console.log('  đã tạo 3 nhóm thử (mã không được in ra)')

  console.log('\nKết quả')
  // 1, 2
  const tokenA = await signIn(A.code)
  check(1, 'Mã đúng → nhận phiên hợp lệ', !!tokenA)
  const wrong = await fn('create-child-session', { code: wrongCode() })
  check(2, 'Mã sai → 401 invalid_code', wrong.status === 401 && wrong.json?.error === 'invalid_code', `HTTP ${wrong.status}`)

  // 16 (phía máy chủ): "tải lại trang" = xác thực lại cùng một token
  const again = await fn('validate-child-session', {}, tokenA)
  check(16, 'Phiên vẫn hợp lệ khi xác thực lại (giống tải lại trang)', again.status === 200 && again.json?.valid === true, `HTTP ${again.status}`)

  // dữ liệu truyện
  const listA = await fn('child-list-stories', {}, tokenA)
  const storiesA = listA.json?.stories ?? []
  check(4, 'Phiên hợp lệ: nhóm xem-tất-cả đọc được danh sách truyện đã xuất bản', listA.status === 200, `HTTP ${listA.status}, ${storiesA.length} truyện`)
  const published = new Set(storiesA.map((s) => s.id))

  // 9: không thấy bản nháp
  const all = await rest('stories?select=id,story_versions(kind,story_pages(story_blocks(image_path)))', adminToken)
  const draftOnly = (all.json ?? []).filter((s) => !s.story_versions?.some((v) => v.kind === 'published'))
  const leaked = draftOnly.filter((s) => published.has(s.id)).length
  check(9, 'Danh sách của bé không chứa truyện chưa xuất bản (bản nháp)', leaked === 0, `${draftOnly.length} truyện chỉ có bản nháp`)
  if (draftOnly[0]) {
    const g = await fn('child-get-story', { id: draftOnly[0].id }, tokenA)
    const missing = await fn('child-get-story', { id: 'probe-khong-ton-tai' }, tokenA)
    check(9, 'Đọc truyện chưa xuất bản → 404, giống hệt truyện không tồn tại', g.status === 404 && missing.status === 404 && JSON.stringify(g.json) === JSON.stringify(missing.json), `HTTP ${g.status}/${missing.status}`)
  } else {
    record(9, 'Đọc truyện chỉ có bản nháp', 'SKIP', 'không có truyện nào chỉ-có-bản-nháp để thử')
  }

  // 14: ảnh
  const noSession = await fn('issue-story-image-url', { paths: ['uploads/x.webp'] })
  check(14, 'Xin URL ảnh không có phiên → 401', noSession.status === 401, `HTTP ${noSession.status}`)
  const firstId = storiesA[0]?.id
  const story = firstId ? (await fn('child-get-story', { id: firstId }, tokenA)).json?.story : null
  const pubPaths = (story?.pages ?? []).flatMap((p) => p.blocks).filter((b) => b.type === 'image' && String(b.imagePath).startsWith('uploads/')).map((b) => b.imagePath)
  if (pubPaths[0]) {
    const ok = await fn('issue-story-image-url', { paths: [pubPaths[0]] }, tokenA)
    const img = ok.json?.images?.[0]
    check(14, 'Phiên hợp lệ + ảnh của truyện đã xuất bản → có URL ký', ok.status === 200 && !!img?.url, `HTTP ${ok.status}`)
    if (img?.url) {
      const fetched = await http(img.url, { method: 'GET', headers: { apikey: '' } })
      check(14, 'URL ký tải được ảnh', fetched.status === 200, `HTTP ${fetched.status}`)
      const ttl = img.expiresAt ? (Date.parse(img.expiresAt) - Date.now()) / 1000 : NaN
      check(14, 'URL ký ngắn hạn (≤ 10 phút)', ttl > 0 && ttl <= 601, `còn khoảng ${Math.round(ttl)} giây`)
    }
    const pub = await http(`${BASE}/storage/v1/object/public/story-images/${pubPaths[0]}`, { method: 'GET' })
    check(14, 'Bucket vẫn riêng tư: đường dẫn công khai không tải được', pub.status !== 200, `HTTP ${pub.status}`)
    const tokenC0 = await signIn(C.code)
    await rpc('admin_set_group_stories', { p_group_id: C.id, p_story_access: 'selected', p_story_ids: [] }, adminToken)
    const denied = await fn('issue-story-image-url', { paths: [pubPaths[0]] }, tokenC0)
    check(14, 'Nhóm không được xem truyện đó → không có URL ảnh', denied.status === 200 && (denied.json?.images ?? []).length === 0, `HTTP ${denied.status}`)
    const listC = await fn('child-list-stories', {}, tokenC0)
    const getC = await fn('child-get-story', { id: firstId }, tokenC0)
    check(14, 'Nhóm "chỉ truyện được chọn" (rỗng) không thấy truyện nào', (listC.json?.stories ?? []).length === 0 && getC.status === 404, `list=${(listC.json?.stories ?? []).length}, get=HTTP ${getC.status}`)
  } else {
    record(14, 'Kiểm tra ảnh trong bucket', 'SKIP', 'chưa có truyện đã xuất bản nào chứa ảnh tải lên (uploads/…)')
  }
  const draftPaths = draftOnly.flatMap((s) => s.story_versions.flatMap((v) => v.story_pages.flatMap((p) => p.story_blocks.map((b) => b.image_path)))).filter((p) => p?.startsWith('uploads/') && !pubPaths.includes(p))
  if (draftPaths[0]) {
    const r = await fn('issue-story-image-url', { paths: [draftPaths[0]] }, tokenA)
    check(9, 'Ảnh chỉ nằm trong bản nháp → không cấp URL', r.status === 200 && (r.json?.images ?? []).length === 0, `HTTP ${r.status}`)
  }
  const pdf = await fn('issue-story-image-url', { paths: ['pdf/goc.pdf', '../uploads/x.webp'] }, tokenA)
  check(11, 'Đường dẫn ngoài uploads/ (ví dụ PDF gốc, ../) bị từ chối', pdf.status === 400, `HTTP ${pdf.status}`)

  // 6: thu hồi
  const tokenR = await signIn(A.code)
  await fn('revoke-child-session', {}, tokenR)
  const afterRevoke = await fn('validate-child-session', {}, tokenR)
  check(6, 'Phiên đã thu hồi → 401', afterRevoke.status === 401, `HTTP ${afterRevoke.status}`)

  // 7: reset chỉ ảnh hưởng nhóm đó
  const sA = await signIn(A.code)
  const sB = await signIn(B.code)
  const reset = await fn('admin-reset-group-code', { groupId: A.id }, null, { authorization: `Bearer ${adminToken}` })
  const newCodeA = reset.json?.code // MÃ HIỆN HÀNH của nhóm A từ đây (A.code đã bị vô hiệu): dùng nó cho mọi bài thử "mã đúng"
  const aAfter = await fn('validate-child-session', {}, sA)
  const bAfter = await fn('validate-child-session', {}, sB)
  check(7, 'Reset mã nhóm A: phiên nhóm A bị 401, phiên nhóm B vẫn hợp lệ', reset.status === 200 && aAfter.status === 401 && bAfter.status === 200, `reset=HTTP ${reset.status}, A=${aAfter.status}, B=${bAfter.status}`)
  const oldCode = await fn('create-child-session', { code: A.code })
  check(7, 'Mã cũ của nhóm A không còn dùng được', oldCode.status === 401, `HTTP ${oldCode.status}`)
  const tokenX = newCodeA ? await signIn(newCodeA) : null
  check(7, 'Mã mới của nhóm A dùng được', !!tokenX)

  // 3, 8: khóa nhóm
  const sB2 = await signIn(B.code)
  const lock = await rpc('admin_set_access_group_status', { p_group_id: B.id, p_status: 'disabled' }, adminToken)
  const lockedSession = await fn('validate-child-session', {}, sB2)
  const lockedCode = await fn('create-child-session', { code: B.code })
  check(8, 'Khóa nhóm → mọi phiên của nhóm bị 401', lock.status < 300 && lockedSession.status === 401, `lock=HTTP ${lock.status}, session=${lockedSession.status}`)
  check(3, 'Nhóm bị khóa: nhập mã đúng vẫn bị từ chối, trả về Y HỆT mã sai (không lộ nhóm tồn tại)', lockedCode.status === 401 && JSON.stringify(lockedCode.json) === JSON.stringify(wrong.json), `HTTP ${lockedCode.status}`)
  await rpc('admin_set_access_group_status', { p_group_id: B.id, p_status: 'active' }, adminToken)
  const afterUnlock = await fn('validate-child-session', {}, sB2)
  check(8, 'Mở khóa KHÔNG khôi phục phiên cũ (phải nhập mã để vào lại)', afterUnlock.status === 401, `HTTP ${afterUnlock.status}`)

  // 5: hết hạn
  record(5, 'Phiên hết hạn bị từ chối', 'SKIP', 'không ép được hết hạn qua API công khai; logic expires_at được kiểm tra trong supabase/tests/child_access.test.sql')

  // 10, 12, 13, 17: quyền admin
  const asAdminFn = await fn('admin-create-group', { name: `${prefix}x` }, tokenX)
  check(10, 'Token phiên của bé (header x-child-session) không gọi được chức năng admin', asAdminFn.status === 401, `HTTP ${asAdminFn.status}`)
  const childAsBearer = await fn('admin-create-group', { name: `${prefix}y` }, null, { authorization: `Bearer ${tokenX}` })
  check(10, 'Token phiên của bé đưa vào Authorization: Bearer cũng không gọi được chức năng admin', childAsBearer.status === 401, `HTTP ${childAsBearer.status}`)
  const anonAsBearer = await fn('admin-create-group', { name: `${prefix}z` }, null, { authorization: `Bearer ${ANON}` })
  check(10, 'Khóa anon làm Bearer không gọi được chức năng admin', anonAsBearer.status === 401, `HTTP ${anonAsBearer.status}`)
  const asAdminRpc = await rpc('admin_list_access_groups', {}, null)
  check(10, 'Khóa anon không gọi được admin_list_access_groups', [401, 403].includes(asAdminRpc.status), `HTTP ${asAdminRpc.status}`)
  const selfGrant = await http(`${BASE}/rest/v1/admin_users`, { body: { user_id: '00000000-0000-0000-0000-000000000000' }, headers: {} })
  check(12, 'Không tự cấp quyền admin (anon ghi vào admin_users)', [401, 403].includes(selfGrant.status), `HTTP ${selfGrant.status}`)
  const sessionsAnon = await rest('child_sessions?select=*&limit=1')
  check(13, 'anon không đọc được child_sessions', [401, 403].includes(sessionsAnon.status) || (sessionsAnon.status === 200 && (sessionsAnon.json ?? []).length === 0), `HTTP ${sessionsAnon.status}`)
  const hashAnon = await rest('access_groups?select=code_hash&limit=1')
  check(13, 'anon không đọc được access_groups (code_hash)', [401, 403].includes(hashAnon.status) || (hashAnon.status === 200 && (hashAnon.json ?? []).length === 0), `HTTP ${hashAnon.status}`)
  const limitsAnon = await rest('rate_limits?select=*&limit=1')
  check(13, 'anon không đọc được rate_limits', [401, 403].includes(limitsAnon.status) || (limitsAnon.status === 200 && (limitsAnon.json ?? []).length === 0), `HTTP ${limitsAnon.status}`)
  const prune = await rpc('svc_prune_expired', {}, null)
  check(13, 'anon không gọi được svc_prune_expired / các hàm svc_*', [401, 403, 404].includes(prune.status), `HTTP ${prune.status}`)
  const adminList = await rpc('admin_list_access_groups', {}, adminToken)
  const mine = (adminList.json ?? []).filter((g) => g.name?.startsWith(prefix))
  check(17, 'Admin vẫn quản lý được (liệt kê nhóm, số phiên chính xác)', adminList.status === 200 && mine.length === 3 && mine.every((g) => Number.isInteger(g.active_sessions)), `HTTP ${adminList.status}, ${mine.length}/3 nhóm thử`)

  // 15, 19, 20: giới hạn tốc độ — CHẠY CUỐI vì sẽ khiến nguồn của máy này bị chặn
  if (RATE) {
    const limit = EXPECT_IP ? 8 : 100
    console.log(`\n  (giới hạn tốc độ: giả định hạn mức ${limit} lần sai — chế độ ${EXPECT_IP ? 'theo IP' : 'global'}; sau bước này nguồn của máy này bị chặn tạm thời)`)

    // Mã ĐÚNG HIỆN HÀNH phải dùng được TRƯỚC khi bị chặn; sau đó mới dùng chính nó để thử "đang bị chặn".
    const preBlock = await fn('create-child-session', { code: newCodeA })
    check(15, 'Trước khi bị chặn: mã đúng hiện hành của nhóm A vào được', preBlock.status === 200 && !!preBlock.json?.sessionToken, `HTTP ${preBlock.status}`)

    // 20: nhiều request ĐỒNG THỜI không thể vượt hạn mức (mỗi lô 20 request chạy song song)
    const total = limit + 40
    let invalid = 0, limited = 0, other = 0, retryAfter = null
    for (let sent = 0; sent < total; sent += 20) {
      const batch = await Promise.all(Array.from({ length: Math.min(20, total - sent) }, () => fn('create-child-session', { code: wrongCode() })))
      for (const r of batch) {
        if (r.status === 401 && r.json?.error === 'invalid_code') invalid++
        else if (r.status === 429) { limited++; retryAfter ??= r.headers.get('retry-after') }
        else other++
      }
    }
    check(20, `Nhiều request đồng thời KHÔNG vượt hạn mức (tối đa ${limit} lần sai được xử lý như "sai mã")`, invalid <= limit && other === 0, `${total} request song song: ${invalid} invalid_code, ${limited} bị 429, ${other} kết quả khác`)
    check(15, 'Nhập sai liên tục → 429 kèm Retry-After', limited > 0 && Number(retryAfter) > 0, limited > 0 ? `Retry-After=${retryAfter}s` : `không bị chặn sau ${total} lần sai`)

    // 15b: đang bị chặn thì mã ĐÚNG HIỆN HÀNH cũng phải bị 429 — không phải 401 (mã đã reset) và không phải 200 (rửa hạn mức)
    const good = await fn('create-child-session', { code: newCodeA })
    check(15, 'Đang bị chặn: mã ĐÚNG hiện hành vẫn bị 429, không có token (không có oracle, không rửa được hạn mức)', good.status === 429 && !good.json?.sessionToken, `HTTP ${good.status}`)

    // 19: giả mạo header IP khi nguồn đang bị chặn. Nếu một header đổi được bucket thì request giả mạo sẽ KHÔNG còn bị 429.
    const control = await fn('create-child-session', { code: wrongCode() })
    if (control.status !== 429) {
      record(19, 'Giả mạo header IP', 'SKIP', `không thiết lập được điều kiện kiểm tra: nguồn không còn bị chặn (HTTP ${control.status})`)
    } else {
      const variants = [
        ['cf-connecting-ip', () => ({ 'cf-connecting-ip': fakeIp() })],
        ['x-real-ip', () => ({ 'x-real-ip': fakeIp() })],
        ['x-forwarded-for (1 phần tử)', () => ({ 'x-forwarded-for': fakeIp() })],
        ['x-forwarded-for (IP giả đứng ĐẦU danh sách)', () => ({ 'x-forwarded-for': `${fakeIp()}, ${fakeIp()}` })],
        ['true-client-ip', () => ({ 'true-client-ip': fakeIp() })],
        ['x-client-ip', () => ({ 'x-client-ip': fakeIp() })],
        ['forwarded', () => ({ forwarded: `for=${fakeIp()}` })],
      ]
      for (const [label, makeHeaders] of variants) {
        const statuses = []
        for (let i = 0; i < 6; i++) statuses.push((await fn('create-child-session', { code: wrongCode() }, null, makeHeaders())).status)
        const evaded = statuses.filter((s) => s !== 429).length
        check(19, `Giả mạo ${label}: nguồn đang bị chặn vẫn bị 429 (không né được)`, evaded === 0, evaded ? `${evaded}/6 request giả mạo KHÔNG bị chặn (HTTP ${[...new Set(statuses)].join('/')}) ⇒ header này đổi được bucket: GIỚI HẠN BỊ NÉ` : '6/6 bị 429')
      }
      console.log('        Lưu ý: kết quả trên chỉ chứng minh rằng, TỪ MÁY NÀY, các giá trị header giả mạo ở trên không tạo bucket mới.\n        Nó KHÔNG cho biết header nào là IP thật của người dùng; muốn bật CLIENT_IP_HEADER phải đọc supabase/README.md mục "Kiểm chứng header IP".')
    }
  } else {
    record(15, 'Giới hạn số lần nhập sai (đồng thời, mã đúng khi đang bị chặn, giả mạo header IP)', 'SKIP', 'chưa bật --with-rate-limit (sẽ chặn tạm nguồn của máy chạy script)')
  }
  record(18, 'Giao diện admin hoạt động', 'SKIP', 'cần kiểm tra bằng trình duyệt thật (README mục "Kiểm tra bằng tay")')
} catch (e) {
  aborted = true
  console.error(`\n  ✗ Script dừng giữa chừng: ${e.message}`)
  console.error('  → Đã deploy đủ 8 function chưa? CODE_PEPPER đã đặt chưa? Tài khoản có trong admin_users không?')
} finally {
  console.log('\nDọn dẹp: xóa các nhóm thử do script tạo')
  let leftover = 0
  for (const id of createdIds) {
    const r = await rpc('admin_delete_access_group', { p_group_id: id }, adminToken)
    if (r.status >= 300) leftover++
    console.log(`  ${r.status < 300 ? '✓' : '✗ (xóa tay ở trang admin)'} nhóm thử ${id.slice(0, 8)}…`)
  }
  // Quét lại CHỈ theo tiền tố ngẫu nhiên của lần chạy này (phòng nhóm đã được tạo nhưng phản hồi bị mất nên chưa ghi nhận id).
  const after = await rpc('admin_list_access_groups', {}, adminToken)
  if (after.status === 200 && Array.isArray(after.json)) {
    for (const g of after.json.filter((x) => typeof x.name === 'string' && x.name.startsWith(prefix))) {
      const r = await rpc('admin_delete_access_group', { p_group_id: g.id }, adminToken)
      if (r.status >= 300) leftover++
      console.log(`  ${r.status < 300 ? '✓' : '✗ (xóa tay ở trang admin)'} nhóm thử sót ${String(g.id).slice(0, 8)}… (tìm thấy qua tiền tố ${prefix})`)
    }
    const stillThere = (await rpc('admin_list_access_groups', {}, adminToken)).json?.filter?.((x) => x.name?.startsWith(prefix)).length ?? 0
    console.log(stillThere === 0 && leftover === 0 ? `  ✓ không còn nhóm nào mang tiền tố ${prefix}` : `  ✗ vẫn còn ${stillThere || leftover} nhóm "${prefix}…" — hãy xóa tay ở trang admin`)
  } else {
    console.log(`  ✗ không liệt kê được nhóm để kiểm tra lại (HTTP ${after.status}) — hãy kiểm tra tay các nhóm "${prefix}…" ở trang admin`)
  }
}

const fails = results.filter((r) => r.verdict === 'FAIL')
const skips = results.filter((r) => r.verdict === 'SKIP')
console.log(`\nTổng kết: ${results.filter((r) => r.verdict === 'PASS').length} đạt, ${fails.length} KHÔNG đạt, ${skips.length} bỏ qua (không tính là đạt).`)
for (const f of fails) console.log(`  ✗ ${f.n}. ${f.name}`)
if (aborted || fails.length) process.exitCode = 1
