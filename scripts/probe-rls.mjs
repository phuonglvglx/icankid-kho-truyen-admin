// KIỂM TRA THỰC TẾ bằng khóa anon và (tùy chọn) tài khoản KHÔNG phải admin – gọi API thật của project.
//
// Chạy:   node --env-file=.env scripts/probe-rls.mjs
//   Tùy chọn tài khoản thường (tạo một tài khoản thử KHÔNG nằm trong admin_users):
//   PROBE_USER_EMAIL=... PROBE_USER_PASSWORD=... node --env-file=.env scripts/probe-rls.mjs
//   Thêm  --with-writes  để bật các phép thử GHI (xem cảnh báo bên dưới).
//
// AN TOÀN MẶC ĐỊNH:
//  * Mặc định CHỈ ĐỌC. Các lời gọi hàm quản trị dùng id truyện KHÔNG TỒN TẠI nên dù quyền có sai cũng không đổi dữ liệu.
//  * --with-writes chỉ thử tạo dữ liệu mang tên "rls-probe-…". Nếu một phép thử ghi BẤT NGỜ THÀNH CÔNG (nghĩa là có lỗ hổng),
//    script cố xóa ngay dữ liệu vừa tạo và báo LỖI. KHÔNG xóa hay sửa bất kỳ dữ liệu nào có sẵn.
//  * Không in khóa, token hay nội dung dữ liệu; chỉ in mã trạng thái, mã lỗi và số dòng.
import { randomUUID } from 'node:crypto'

const URL_ = (process.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
const KEY = process.env.VITE_SUPABASE_ANON_KEY ?? ''
const WRITES = process.argv.includes('--with-writes')
if (!URL_ || !KEY) {
  console.error('Thiếu VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY. Chạy: node --env-file=.env scripts/probe-rls.mjs')
  process.exit(2)
}
const looksSecret = (() => {
  if (KEY.startsWith('sb_secret_')) return true
  try {
    return JSON.parse(Buffer.from(KEY.split('.')[1], 'base64url').toString()).role === 'service_role'
  } catch {
    return false
  }
})()
if (looksSecret) {
  console.error('DỪNG: khóa trong VITE_SUPABASE_ANON_KEY là khóa BÍ MẬT. Đổi (rotate) khóa ngay và dùng khóa công khai.')
  process.exit(2)
}

const TABLES = ['admin_users', 'stories', 'story_versions', 'story_pages', 'story_blocks', 'story_images', 'access_groups', 'admin_audit_log', 'group_stories', 'child_sessions', 'rate_limits']
const ADMIN_RPCS = [
  ['admin_save_draft', { p_story_id: 'rls-probe-khong-ton-tai', p_title: null, p_description: null, p_pages: null }],
  ['admin_publish', { p_story_id: 'rls-probe-khong-ton-tai' }],
  ['admin_unpublish', { p_story_id: 'rls-probe-khong-ton-tai' }],
  ['admin_reset_draft_to_published', { p_story_id: 'rls-probe-khong-ton-tai' }],
  // Bước 5 – quản lý nhóm mã truy cập (uuid không tồn tại nên không thể đổi dữ liệu)
  ['admin_list_access_groups', {}],
  ['admin_rename_access_group', { p_group_id: '00000000-0000-0000-0000-000000000000', p_name: 'rls-probe' }],
  ['admin_set_access_group_status', { p_group_id: '00000000-0000-0000-0000-000000000000', p_status: 'disabled' }],
  ['admin_revoke_group_sessions', { p_group_id: '00000000-0000-0000-0000-000000000000' }],
  ['admin_list_group_sessions', { p_group_id: '00000000-0000-0000-0000-000000000000' }],
  ['admin_revoke_child_session', { p_session_id: '00000000-0000-0000-0000-000000000000' }],
  ['admin_delete_access_group', { p_group_id: '00000000-0000-0000-0000-000000000000' }],
  ['admin_get_group_stories', { p_group_id: '00000000-0000-0000-0000-000000000000' }],
  ['admin_set_group_stories', { p_group_id: '00000000-0000-0000-0000-000000000000', p_story_access: 'all', p_story_ids: [] }],
  // Hàm chỉ dành cho service_role (Edge Functions): anon/authenticated KHÔNG được gọi.
  // (svc_create_child_session / svc_create_access_group cố ý không thử ở đây vì sẽ GHI dữ liệu nếu quyền sai; ACL của chúng do supabase/tests/child_access.test.sql kiểm tra.)
  ['svc_is_admin', { p_user_id: '00000000-0000-0000-0000-000000000000' }],
  ['svc_validate_child_session', { p_token_hash: 'rls-probe' }],
  ['svc_child_list_stories', { p_token_hash: 'rls-probe' }],
  ['svc_child_get_story', { p_token_hash: 'rls-probe', p_story_id: 'rls-probe-khong-ton-tai' }],
  ['svc_child_authorize_images', { p_token_hash: 'rls-probe', p_paths: [] }],
  ['svc_revoke_child_session', { p_token_hash: 'rls-probe' }],
  ['svc_reset_group_code', { p_group_id: '00000000-0000-0000-0000-000000000000', p_code_hash: 'rls-probe' }],
]

// Cột/hàm của KÉT MÃ (migration 09) và NHẬT KÝ XEM MÃ (migration 10). KHÔNG BAO GIỜ in dữ liệu, chỉ in mã trạng thái/mã lỗi/số dòng.
//  * Cột `access_groups.code_cipher` (bản mã) và `code_hash`: anon/authenticated KHÔNG được chọn (bảng không cấp quyền nào).
//  * Hàm svc_get_group_code_cipher / svc_record_code_view: chỉ service_role. Dùng uuid toàn số 0 nên dù quyền có sai cũng KHÔNG đọc/ghi được gì thật
//    (hàm đọc báo "không tìm thấy nhóm", hàm ghi từ chối vì người xem không phải admin). Vì lỗi 42501 cũng có thể do CHÍNH HÀM ném ra (khi EXECUTE đã lỡ mở),
//    ở đây chỉ coi là "bị từ chối đúng" khi thông điệp là "permission denied" của ACL (aclDenied), không phải mọi 401/403.
const ZERO = '00000000-0000-0000-0000-000000000000'
const VAULT_COLUMNS = ['code_cipher', 'code_hash']
const VAULT_RPCS = [
  ['svc_get_group_code_cipher', { p_group_id: ZERO }],
  ['svc_record_code_view', { p_actor_user_id: ZERO, p_group_id: ZERO }],
]
const results = []
const record = (who, name, expect, got, verdict, note = '') => {
  results.push({ who, name, expect, got, verdict, note })
  const mark = verdict === 'PASS' ? '✓' : verdict === 'WARN' ? '!' : '✗'
  console.log(`  ${mark} [${who}] ${name}\n      kỳ vọng: ${expect}\n      thực tế: ${got}${note ? `  (${note})` : ''}`)
}

async function call(method, path, { token, body, headers = {} } = {}) {
  try {
    const res = await fetch(`${URL_}${path}`, {
      method,
      headers: { apikey: KEY, ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
    const text = await res.text()
    let json = null
    try {
      json = text ? JSON.parse(text) : null
    } catch {
      /* không phải JSON */
    }
    return { status: res.status, json, text }
  } catch (error) {
    return { status: 0, json: null, text: String(error?.message ?? error) }
  }
}

const errCode = (r) => r.json?.code ?? r.json?.error ?? r.json?.statusCode ?? ''
const rows = (r) => (Array.isArray(r.json) ? r.json.length : null)
const denied = (r) => [401, 403].includes(r.status) || ['42501', 'PGRST301', '401', '403'].includes(String(errCode(r)))
// bị từ chối bởi ACL (không phải do chính hàm ném lỗi 42501): thông điệp của PostgreSQL/PostgREST là "permission denied …"
const aclDenied = (r) => denied(r) && /permission denied/i.test(String(r.json?.message ?? ''))
const describe = (r) => `HTTP ${r.status}${errCode(r) ? ` ${errCode(r)}` : ''}${rows(r) !== null ? `, ${rows(r)} dòng` : ''}`

// ─────────────── A. Cấu hình Auth (công khai, chỉ đọc) ───────────────
console.log('\nA. Cấu hình Auth')
{
  const r = await call('GET', '/auth/v1/settings')
  if (r.status === 200 && r.json) {
    record('anon', 'Đăng ký công khai đã TẮT (disable_signup)', 'true', `disable_signup = ${r.json.disable_signup}`, r.json.disable_signup === true ? 'PASS' : 'FAIL', r.json.disable_signup === true ? '' : 'bất kỳ ai cũng tự tạo được tài khoản qua API')
    record('anon', 'Email tự xác nhận (mailer_autoconfirm) – thông tin', 'tùy bạn', `mailer_autoconfirm = ${r.json.mailer_autoconfirm}`, 'PASS')
  } else {
    record('anon', 'Đọc cấu hình Auth', 'HTTP 200', describe(r), 'WARN')
  }
}

// ─────────────── B. anon: bảng ───────────────
console.log('\nB. Khóa anon – đọc bảng dữ liệu quản trị')
for (const table of TABLES) {
  const r = await call('GET', `/rest/v1/${table}?select=*&limit=1`)
  if (denied(r)) record('anon', `GET ${table}`, 'bị từ chối (401/403)', describe(r), 'PASS')
  else if (r.status === 200 && rows(r) === 0) record('anon', `GET ${table}`, 'bị từ chối (401/403)', describe(r), 'WARN', 'RLS đang chặn nhưng anon vẫn còn quyền SELECT mức bảng; nên thu hồi')
  else if (r.status === 200) record('anon', `GET ${table}`, 'không thấy dòng nào', describe(r), 'FAIL', 'RÒ RỈ DỮ LIỆU')
  else record('anon', `GET ${table}`, 'bị từ chối', describe(r), r.status === 404 ? 'WARN' : 'WARN', 'kết quả bất thường')
}

console.log('\nB2. Khóa anon – đọc cột của két mã (access_groups.code_cipher / code_hash)')
for (const column of VAULT_COLUMNS) {
  const r = await call('GET', `/rest/v1/access_groups?select=${column}&limit=1`)
  if (denied(r)) record('anon', `GET access_groups?select=${column}`, 'bị từ chối (401/403)', describe(r), 'PASS')
  else if (r.status === 200 && rows(r) === 0) record('anon', `GET access_groups?select=${column}`, 'bị từ chối (401/403)', describe(r), 'WARN', 'RLS đang chặn nhưng anon vẫn còn quyền SELECT; nên thu hồi')
  else record('anon', `GET access_groups?select=${column}`, 'bị từ chối', describe(r), 'FAIL', 'anon đọc được cột nhạy cảm')
}

console.log('\nC. Khóa anon – lộ cấu trúc qua OpenAPI')
{
  const r = await call('GET', '/rest/v1/')
  const paths = Object.keys(r.json?.paths ?? {})
  const leaked = paths.filter((p) => TABLES.some((t) => p === `/${t}`) || p.startsWith('/rpc/admin_') || p === '/rpc/is_admin')
  if (r.status === 200 && leaked.length) record('anon', 'GET /rest/v1/ (OpenAPI)', 'không liệt kê bảng/hàm quản trị', `liệt kê: ${leaked.join(', ')}`, 'WARN', 'lộ tên bảng/hàm (không lộ dữ liệu)')
  else record('anon', 'GET /rest/v1/ (OpenAPI)', 'không liệt kê bảng/hàm quản trị', `HTTP ${r.status}, ${paths.length} đường dẫn, không thấy bảng/hàm quản trị`, 'PASS')
}

console.log('\nD. Khóa anon – gọi hàm quản trị (id không tồn tại nên không thể đổi dữ liệu)')
for (const [name, body] of [['is_admin', {}], ...ADMIN_RPCS]) {
  const r = await call('POST', `/rest/v1/rpc/${name}`, { body })
  if (denied(r)) record('anon', `RPC ${name}`, 'bị từ chối (401/403)', describe(r), 'PASS')
  else record('anon', `RPC ${name}`, 'bị từ chối (401/403)', describe(r), 'FAIL', 'anon thực thi được hàm này')
}

console.log('\nD2. Khóa anon – hàm của két mã / nhật ký xem mã (chỉ service_role; uuid toàn số 0 nên không đọc/ghi được gì thật)')
for (const [name, body] of VAULT_RPCS) {
  const r = await call('POST', `/rest/v1/rpc/${name}`, { body })
  if (aclDenied(r)) record('anon', `RPC ${name}`, 'bị từ chối bởi ACL (permission denied)', describe(r), 'PASS')
  else if (r.status === 404 && errCode(r) === 'PGRST202') record('anon', `RPC ${name}`, 'bị từ chối bởi ACL', describe(r), 'WARN', 'hàm chưa tồn tại (chưa áp dụng migration 09/10?)')
  else record('anon', `RPC ${name}`, 'bị từ chối bởi ACL (permission denied)', describe(r), 'FAIL', 'hàm chạy được hoặc lỗi không phải do ACL: EXECUTE chưa bị thu hồi khỏi anon')
}

console.log('\nE. Khóa anon – Storage (bucket story-images)')
{
  const r = await call('POST', '/storage/v1/object/list/story-images', { body: { prefix: '', limit: 1 } })
  if (rows(r) > 0) record('anon', 'Liệt kê đối tượng story-images', 'không thấy gì', describe(r), 'FAIL', 'RÒ RỈ DANH SÁCH ẢNH')
  else record('anon', 'Liệt kê đối tượng story-images', 'bị từ chối hoặc rỗng', describe(r), 'PASS')

  const pub = await call('GET', '/storage/v1/object/public/story-images/rls-probe-khong-ton-tai.png')
  const msg = `${pub.json?.message ?? ''} ${pub.json?.error ?? ''}`.toLowerCase()
  if (/object not found|not_found/.test(msg) && !/bucket/.test(msg)) record('anon', 'Đường dẫn công khai của bucket', 'bucket không công khai ("Bucket not found")', `${describe(pub)} – "${(pub.json?.message ?? pub.json?.error ?? '').toString().slice(0, 60)}"`, 'FAIL', 'có vẻ bucket đang CÔNG KHAI (báo "không thấy đối tượng" thay vì "không thấy bucket")')
  else record('anon', 'Đường dẫn công khai của bucket', 'bucket không công khai ("Bucket not found")', `${describe(pub)} – "${(pub.json?.message ?? pub.json?.error ?? '').toString().slice(0, 60)}"`, 'PASS')

  const dl = await call('GET', '/storage/v1/object/story-images/rls-probe-khong-ton-tai.png')
  record('anon', 'Tải đối tượng không qua link công khai', 'bị từ chối/không tìm thấy', describe(dl), dl.status === 200 ? 'FAIL' : 'PASS')

  const info = await call('GET', '/storage/v1/bucket/story-images')
  record('anon', 'Đọc thông tin bucket', 'bị từ chối/không tìm thấy', describe(info), info.status === 200 ? 'WARN' : 'PASS', info.status === 200 ? 'anon đọc được cấu hình bucket (không lộ ảnh)' : '')
}

// ─────────────── F. tài khoản thường (không phải admin) ───────────────
const EMAIL = process.env.PROBE_USER_EMAIL
const PASSWORD = process.env.PROBE_USER_PASSWORD
let userToken = null
if (EMAIL && PASSWORD) {
  console.log('\nF. Tài khoản KHÔNG phải admin')
  const login = await call('POST', '/auth/v1/token?grant_type=password', { body: { email: EMAIL, password: PASSWORD } })
  userToken = login.json?.access_token ?? null
  if (!userToken) {
    record('user', 'Đăng nhập tài khoản thử', 'HTTP 200', describe(login), 'WARN', 'bỏ qua phần F')
  } else {
    const who = await call('POST', '/rest/v1/rpc/is_admin', { token: userToken, body: {} })
    record('user', 'is_admin() của tài khoản thử', 'false', `HTTP ${who.status}, trả về ${JSON.stringify(who.json)}`, who.json === false ? 'PASS' : 'FAIL', who.json === true ? 'TÀI KHOẢN THỬ LÀ ADMIN – không dùng được để kiểm tra; hãy dùng tài khoản khác' : '')
    if (who.json === true) process.exitCode = 1
    for (const table of TABLES) {
      const r = await call('GET', `/rest/v1/${table}?select=*&limit=1`, { token: userToken })
      if (denied(r) || (r.status === 200 && rows(r) === 0)) record('user', `GET ${table}`, '0 dòng hoặc bị từ chối', describe(r), 'PASS')
      else record('user', `GET ${table}`, '0 dòng hoặc bị từ chối', describe(r), 'FAIL', 'RÒ RỈ DỮ LIỆU')
    }
    for (const [name, body] of ADMIN_RPCS) {
      const r = await call('POST', `/rest/v1/rpc/${name}`, { token: userToken, body })
      // 403/42501 = bị từ chối ĐÚNG; P0002 = hàm đã chạy tới bước tìm truyện, nghĩa là is_admin() đã qua (lỗi)
      if (denied(r)) record('user', `RPC ${name}`, 'bị từ chối (403/42501)', describe(r), 'PASS')
      else record('user', `RPC ${name}`, 'bị từ chối (403/42501)', describe(r), 'FAIL', 'người không phải admin chạy được hàm quản trị')
    }
    for (const column of VAULT_COLUMNS) {
      const r = await call('GET', `/rest/v1/access_groups?select=${column}&limit=1`, { token: userToken })
      if (denied(r) || (r.status === 200 && rows(r) === 0)) record('user', `GET access_groups?select=${column}`, '0 dòng hoặc bị từ chối', describe(r), 'PASS')
      else record('user', `GET access_groups?select=${column}`, '0 dòng hoặc bị từ chối', describe(r), 'FAIL', 'RÒ RỈ cột nhạy cảm')
    }
    for (const [name, body] of VAULT_RPCS) {
      const r = await call('POST', `/rest/v1/rpc/${name}`, { token: userToken, body })
      if (aclDenied(r)) record('user', `RPC ${name}`, 'bị từ chối bởi ACL (permission denied)', describe(r), 'PASS')
      else if (r.status === 404 && errCode(r) === 'PGRST202') record('user', `RPC ${name}`, 'bị từ chối bởi ACL', describe(r), 'WARN', 'hàm chưa tồn tại (chưa áp dụng migration 09/10?)')
      else record('user', `RPC ${name}`, 'bị từ chối bởi ACL (permission denied)', describe(r), 'FAIL', 'hàm chạy được hoặc lỗi không phải do ACL')
    }
    const list = await call('POST', '/storage/v1/object/list/story-images', { token: userToken, body: { prefix: '', limit: 1 } })
    record('user', 'Liệt kê đối tượng story-images', 'rỗng hoặc bị từ chối', describe(list), rows(list) > 0 ? 'FAIL' : 'PASS')
  }
} else {
  console.log('\nF. Bỏ qua: chưa đặt PROBE_USER_EMAIL / PROBE_USER_PASSWORD (tài khoản KHÔNG phải admin).')
}

// ─────────────── G. Phép thử GHI (chỉ khi --with-writes) ───────────────
if (WRITES) {
  console.log('\nG. Phép thử GHI (mong đợi tất cả bị từ chối)')
  const tag = `rls-probe-${randomUUID().slice(0, 8)}`
  const tryWrite = async (who, token, name, path, body, cleanupPath) => {
    const r = await call('POST', path, { token, body, headers: { prefer: 'return=minimal' } })
    if (r.status >= 200 && r.status < 300) {
      record(who, name, 'bị từ chối', describe(r), 'FAIL', 'GHI THÀNH CÔNG – lỗ hổng!')
      if (cleanupPath) {
        const d = await call('DELETE', cleanupPath, { token })
        console.log(`      đã cố xóa dữ liệu thử vừa tạo: HTTP ${d.status}`)
      }
    } else record(who, name, 'bị từ chối', describe(r), denied(r) ? 'PASS' : 'WARN')
  }
  await tryWrite('anon', null, 'INSERT stories', '/rest/v1/stories', { id: tag, category: 'animals', cover_image: '/x' }, `/rest/v1/stories?id=eq.${tag}`)
  if (userToken) {
    await tryWrite('user', userToken, 'INSERT stories', '/rest/v1/stories', { id: `${tag}-u`, category: 'animals', cover_image: '/x' }, `/rest/v1/stories?id=eq.${tag}-u`)
    const me = JSON.parse(Buffer.from(userToken.split('.')[1], 'base64url').toString()).sub
    await tryWrite('user', userToken, 'TỰ CẤP QUYỀN: INSERT admin_users', '/rest/v1/admin_users', { user_id: me, note: tag }, `/rest/v1/admin_users?note=eq.${tag}`)
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
    for (const [who, token] of [['anon', null], ['user', userToken]]) {
      const up = await fetch(`${URL_}/storage/v1/object/story-images/uploads/${tag}-${who}.png`, { method: 'POST', headers: { apikey: KEY, ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'image/png' }, body: png }).then(async (res) => ({ status: res.status, json: await res.json().catch(() => null) }))
      if (up.status >= 200 && up.status < 300) {
        record(who, 'UPLOAD vào story-images', 'bị từ chối', describe(up), 'FAIL', 'UPLOAD THÀNH CÔNG – lỗ hổng!')
        if (token) await call('DELETE', `/storage/v1/object/story-images/uploads/${tag}-${who}.png`, { token })
      } else record(who, 'UPLOAD vào story-images', 'bị từ chối', describe(up), 'PASS')
    }
  }
}

const count = (v) => results.filter((r) => r.verdict === v).length
console.log(`\nTỔNG KẾT: ${count('PASS')} đạt · ${count('WARN')} cần xem · ${count('FAIL')} LỖI  (${results.length} phép thử)`)
console.log(`Đã chạy: Auth settings, anon (bảng, OpenAPI, RPC, Storage)${userToken ? ', tài khoản thường' : ' – CHƯA có tài khoản thường'}${WRITES ? ', phép thử ghi' : ' – KHÔNG có phép thử ghi'}.`)
if (count('FAIL') > 0) process.exitCode = 1
