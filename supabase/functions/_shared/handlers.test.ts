import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateAccessCode, normalizeAccessCode } from './accessCode.ts'
import { handleRequest, MAX_SIGNED_URL_TTL_SECONDS, type Deps, type FunctionName, type RpcResult } from './handlers.ts'
import { parseClientIpConfig } from './clientIp.ts'
import { hashCode, hashIp, hashToken } from './hashing.ts'

const PEPPER = 'pepper-thu-nghiem-dai-hon-32-ky-tu-0123456789'
const ORIGIN = 'https://kho-truyen.example'
const GOOD_TOKEN = 'A'.repeat(43)
const ADMIN_ID = '00000000-0000-0000-0000-00000000aaaa'
const GROUP_ID = '11111111-1111-1111-1111-111111111111'

interface Harness {
  deps: Deps
  calls: { fn: string; args: Record<string, unknown> }[]
  logs: string[]
  signed: { paths: string[]; ttl: number }[]
}

function harness(rpcImpl: (fn: string, args: Record<string, unknown>) => RpcResult | Promise<RpcResult>, over: Partial<Deps['env']> = {}): Harness {
  const h: Harness = { deps: null as unknown as Deps, calls: [], logs: [], signed: [] }
  h.deps = {
    env: { pepper: PEPPER, allowedOrigins: [ORIGIN], sessionTtlSeconds: 86400, signedUrlTtlSeconds: 300, clientIp: null, ...over },
    rpc: async (fn, args) => {
      h.calls.push({ fn, args })
      return rpcImpl(fn, args)
    },
    getUserIdFromJwt: async (jwt) => (jwt === 'jwt-hop-le-cua-admin' || jwt === 'jwt-hop-le-cua-nguoi-thuong' ? (jwt.includes('admin') ? ADMIN_ID : 'user-thuong') : null),
    signImages: async (paths, ttl) => {
      h.signed.push({ paths, ttl })
      return paths.map((path) => ({ path, url: `https://signed.example/${path}?token=t` }))
    },
    log: (event, detail) => h.logs.push(`${event} ${JSON.stringify(detail)}`),
  }
  return h
}

const ok = (data: unknown): RpcResult => ({ data, error: null })
const post = (body: unknown, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  new Request('https://x.test/fn', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), ...init })
const call = (name: FunctionName, h: Harness, req: Request) => handleRequest(name, req, h.deps)
const body = async (res: Response) => (await res.json()) as Record<string, unknown>

// ───────────────────────── nền tảng chung ─────────────────────────
test('mọi phản hồi đều Cache-Control: no-store', async () => {
  const h = harness(() => ok({ ok: false, reason: 'invalid_code' }))
  for (const res of [
    await call('create-child-session', h, post({ code: 'K7M2PX9QWE' })),
    await call('create-child-session', h, post({})),
    await call('validate-child-session', h, post({})),
    await call('create-child-session', h, new Request('https://x.test/fn', { method: 'GET' })),
  ]) {
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
})

test('chỉ nhận POST; preflight chỉ được cho origin trong danh sách', async () => {
  const h = harness(() => ok({}))
  assert.equal((await call('create-child-session', h, new Request('https://x.test/fn', { method: 'GET' }))).status, 405)
  const allowed = await call('create-child-session', h, new Request('https://x.test/fn', { method: 'OPTIONS', headers: { origin: ORIGIN } }))
  assert.equal(allowed.status, 204)
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN)
  assert.match(allowed.headers.get('access-control-allow-headers') ?? '', /x-child-session/)
  const denied = await call('create-child-session', h, new Request('https://x.test/fn', { method: 'OPTIONS', headers: { origin: 'https://ke-xau.example' } }))
  assert.equal(denied.status, 403)
  assert.equal(denied.headers.get('access-control-allow-origin'), null)
})

test('origin lạ bị từ chối dù cố gửi trực tiếp; không có origin (curl) vẫn qua', async () => {
  const h = harness(() => ok({ ok: false, reason: 'invalid_code' }))
  assert.equal((await call('create-child-session', h, post({ code: 'K7M2PX9QWE' }, { origin: 'https://ke-xau.example' }))).status, 403)
  assert.equal(h.calls.length, 0, 'đã gọi database cho origin lạ')
  assert.equal((await call('create-child-session', h, post({ code: 'K7M2PX9QWE' }))).status, 401)
})

test('bắt buộc content-type JSON, giới hạn dung lượng, JSON hỏng', async () => {
  const h = harness(() => ok({}))
  const text = new Request('https://x.test/fn', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{"code":"x"}' })
  assert.equal((await call('create-child-session', h, text)).status, 415)
  const big = post({ code: 'x'.repeat(40_000) })
  assert.equal((await call('create-child-session', h, big)).status, 413)
  const broken = new Request('https://x.test/fn', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{không-phải-json' })
  assert.equal((await call('create-child-session', h, broken)).status, 400)
  assert.equal(h.calls.length, 0)
})

test('thiếu hoặc quá ngắn pepper → từ chối chạy (500 chung), không gọi database, không ghi giá trị pepper', async () => {
  for (const pepper of ['', 'ngan']) {
    const h = harness(() => ok({}), { pepper })
    const res = await call('create-child-session', h, post({ code: 'K7M2PX9QWE' }))
    assert.equal(res.status, 500)
    assert.deepEqual(await body(res), { error: 'server_error' })
    assert.equal(h.calls.length, 0)
    assert.ok(!h.logs.join('\n').includes(PEPPER) && (pepper === '' || !h.logs.join('\n').includes(pepper)))
  }
})

// ───────────────────────── tạo phiên bằng mã ─────────────────────────
test('mã đúng: trả token một lần; database CHỈ nhận hash (không nhận mã/token gốc/IP thật)', async () => {
  const code = generateAccessCode()
  const h = harness(() => ok({ ok: true, expires_at: '2026-12-10T00:00:00Z' }))
  const res = await call('create-child-session', h, post({ code: `${code.slice(0, 5).toLowerCase()} - ${code.slice(5)}` }, { 'cf-connecting-ip': '203.0.113.7' }))
  assert.equal(res.status, 200)
  const out = await body(res)
  const token = String(out.sessionToken)
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(out.expiresAt, '2026-12-10T00:00:00Z')

  assert.equal(h.calls.length, 1)
  const { fn, args } = h.calls[0]
  assert.equal(fn, 'svc_create_child_session')
  assert.equal(args.p_code_hash, await hashCode(PEPPER, normalizeAccessCode(code)), 'hash mã không đúng HMAC(pepper, mã chuẩn hóa)')
  assert.equal(args.p_token_hash, await hashToken(PEPPER, token), 'hash token không khớp token trả cho client')
  assert.equal(args.p_ttl_seconds, 86400)
  const sent = JSON.stringify(args)
  assert.ok(!sent.includes(code) && !sent.includes(normalizeAccessCode(code)), 'MÃ GỐC bị gửi vào database')
  assert.ok(!sent.includes(token), 'TOKEN GỐC bị gửi vào database')
  assert.ok(!sent.includes('203.0.113.7'), 'IP thật bị gửi vào database')
  // Chưa cấu hình CLIENT_IP_HEADER ⇒ KHÔNG tin header nào (dù client gửi cf-connecting-ip): dùng bucket 'global'.
  assert.equal(args.p_bucket, 'global')
  assert.ok(!('p_ip_hash' in args), 'còn tham số cũ p_ip_hash')
})

// ───────────────────────── nguồn giới hạn tốc độ (B1) ─────────────────────────
const bucketOf = async (over: Partial<Deps['env']>, headers: Record<string, string>) => {
  const h = harness(() => ok({ ok: false, reason: 'invalid_code' }), over)
  await call('create-child-session', h, post({ code: generateAccessCode() }, headers))
  assert.equal(h.calls.length, 1)
  return String(h.calls[0].args.p_bucket)
}
const ipBucket = async (ip: string) => `ip:${await hashIp(PEPPER, ip)}`

test('mặc định (chưa cấu hình): MỌI header IP do client gửi đều bị bỏ qua → cùng bucket global, không thể né bằng đổi header', async () => {
  const spoofs: Record<string, string>[] = [
    {}, { 'cf-connecting-ip': '203.0.113.1' }, { 'cf-connecting-ip': '203.0.113.2' }, { 'x-real-ip': '198.51.100.9' },
    { 'x-forwarded-for': '1.2.3.4' }, { 'x-forwarded-for': '5.6.7.8, 9.9.9.9' }, { 'true-client-ip': '8.8.8.8' }, { forwarded: 'for=1.1.1.1' },
  ]
  for (const headers of spoofs) assert.equal(await bucketOf({ clientIp: null }, headers), 'global', JSON.stringify(headers))
})

test('đã cấu hình cf-connecting-ip: bucket theo IP (HMAC, không lưu IP thật); header khác bị bỏ qua', async () => {
  const over = { clientIp: parseClientIpConfig('cf-connecting-ip').config }
  const a = await bucketOf(over, { 'cf-connecting-ip': '203.0.113.7' })
  assert.equal(a, await ipBucket('v4:203.0.113.7'))
  assert.match(a, /^ip:[0-9a-f]{64}$/)
  assert.notEqual(a, await bucketOf(over, { 'cf-connecting-ip': '203.0.113.8' }), 'hai IP khác nhau phải có bucket khác nhau')
  // header KHÔNG được cấu hình không ảnh hưởng: đổi x-forwarded-for / x-real-ip không đổi bucket
  assert.equal(await bucketOf(over, { 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2' }), a)
  const h = harness(() => ok({ ok: false, reason: 'invalid_code' }), over)
  await call('create-child-session', h, post({ code: generateAccessCode() }, { 'cf-connecting-ip': '203.0.113.7' }))
  assert.ok(!JSON.stringify(h.calls).includes('203.0.113.7'), 'IP thật bị gửi vào database')
})

test('đã cấu hình nhưng thiếu/sai/nội bộ → bucket global (KHÔNG bỏ qua giới hạn, KHÔNG dùng khóa "unknown" riêng)', async () => {
  const over = { clientIp: parseClientIpConfig('cf-connecting-ip').config }
  const cases: Record<string, string>[] = [{}, { 'cf-connecting-ip': '' }, { 'cf-connecting-ip': 'khong-phai-ip' }, { 'cf-connecting-ip': '10.0.0.5' }, { 'cf-connecting-ip': '127.0.0.1' }, { 'cf-connecting-ip': '203.0.113.7:443' }, { 'cf-connecting-ip': '999.1.1.1' }]
  for (const headers of cases) {
    assert.equal(await bucketOf(over, headers), 'global', JSON.stringify(headers))
  }
})

test('x-forwarded-for:N lấy phần tử thứ N TÍNH TỪ PHẢI: phần client tự thêm ở đầu không ảnh hưởng', async () => {
  const over = { clientIp: parseClientIpConfig('x-forwarded-for:1').config }
  const real = await bucketOf(over, { 'x-forwarded-for': '203.0.113.7' })
  // kẻ tấn công điền sẵn các giá trị giả ở ĐẦU danh sách; proxy của bạn thêm IP thật vào CUỐI
  for (const fake of ['1.1.1.1, 203.0.113.7', '8.8.8.8, 9.9.9.9, 203.0.113.7', '5.5.5.5,203.0.113.7']) {
    assert.equal(await bucketOf(over, { 'x-forwarded-for': fake }), real, fake)
  }
  const second = { clientIp: parseClientIpConfig('x-forwarded-for:2').config }
  assert.equal(await bucketOf(second, { 'x-forwarded-for': '1.1.1.1, 203.0.113.7, 10.0.0.1' }), real)
  assert.equal(await bucketOf(second, { 'x-forwarded-for': '203.0.113.7' }), 'global', 'danh sách ngắn hơn N phải rơi về global')
})

test('IPv6: các địa chỉ cùng /64 dùng chung bucket (không né được bằng cách đổi địa chỉ trong dải của mình)', async () => {
  const over = { clientIp: parseClientIpConfig('cf-connecting-ip').config }
  const a = await bucketOf(over, { 'cf-connecting-ip': '2001:db8:aaaa:1::1' })
  assert.equal(await bucketOf(over, { 'cf-connecting-ip': '2001:db8:aaaa:1:ffff:ffff:ffff:ffff' }), a)
  assert.equal(await bucketOf(over, { 'cf-connecting-ip': '2001:0DB8:AAAA:0001:0:0:0:2' }), a)
  assert.notEqual(await bucketOf(over, { 'cf-connecting-ip': '2001:db8:aaaa:2::1' }), a)
})

test('cấu hình không hợp lệ không làm function hỏng và không mở đường né giới hạn', async () => {
  for (const raw of ['x-forwarded-for', 'x-forwarded-for:0', 'x-forwarded-for:11', 'host', 'x-client-ip', 'cf-connecting-ip, x-real-ip']) {
    const parsed = parseClientIpConfig(raw)
    assert.equal(parsed.config, null, raw)
    assert.equal(parsed.problem, 'client_ip_header_invalid', raw)
  }
  assert.deepEqual(parseClientIpConfig(undefined), { config: null, problem: null })
  assert.deepEqual(parseClientIpConfig('   '), { config: null, problem: null })
})

test('lỗi cấu hình bắt buộc (ví dụ khóa service) → 500 chung, không gọi database, log chỉ có mã vấn đề', async () => {
  const h = harness(() => ok({}), { configProblem: 'service_key_missing' })
  const res = await call('create-child-session', h, post({ code: generateAccessCode() }))
  assert.equal(res.status, 500)
  assert.deepEqual(await body(res), { error: 'server_error' })
  assert.equal(h.calls.length, 0)
  assert.match(h.logs.join('\n'), /service_key_missing/)
})

test('mã sai / nhóm bị khóa / không tồn tại → CÙNG một phản hồi (không lộ nhóm nào tồn tại)', async () => {
  const code = generateAccessCode()
  const bodies: string[] = []
  for (const dbAnswer of [ok({ ok: false, reason: 'invalid_code' }), ok({ ok: false, reason: 'whatever' }), ok(null)]) {
    const h = harness(() => dbAnswer)
    const res = await call('create-child-session', h, post({ code }))
    assert.equal(res.status, 401)
    bodies.push(JSON.stringify(await res.json()))
  }
  assert.equal(new Set(bodies).size, 1, 'các lý do thất bại cho phản hồi khác nhau: ' + bodies.join(' | '))
  assert.equal(bodies[0], JSON.stringify({ error: 'invalid_code' }))
})

test('mã sai định dạng bị từ chối ngay, KHÔNG chạm database; kiểu dữ liệu lạ cũng vậy', async () => {
  const h = harness(() => ok({ ok: true }))
  for (const bad of ['', 'abc', 'O0O0O0O0O0', 'K7M2PX9QWEE', 12345, null, ['x'], { a: 1 }, 'x'.repeat(100)]) {
    const res = await call('create-child-session', h, post({ code: bad }))
    assert.equal(res.status, 401, JSON.stringify(bad))
    assert.deepEqual(await body(res), { error: 'invalid_code' })
  }
  assert.equal((await call('create-child-session', h, post({}))).status, 401)
  assert.equal(h.calls.length, 0)
})

test('bị giới hạn tốc độ → 429 kèm retryAfter và header Retry-After', async () => {
  const h = harness(() => ok({ ok: false, reason: 'rate_limited', retry_after: 120 }))
  const res = await call('create-child-session', h, post({ code: generateAccessCode() }))
  assert.equal(res.status, 429)
  assert.deepEqual(await body(res), { error: 'rate_limited', retryAfter: 120 })
  assert.equal(res.headers.get('retry-after'), '120')
  // giá trị bất thường được kẹp lại
  const wild = harness(() => ok({ ok: false, reason: 'rate_limited', retry_after: 999999 }))
  assert.equal((await body(await call('create-child-session', wild, post({ code: generateAccessCode() })))).retryAfter, 3600)
})

test('lỗi database → 500 chung; log chỉ có mã lỗi, không có mã/token/pepper/thông điệp lỗi', async () => {
  const code = generateAccessCode()
  const h = harness(() => ({ data: null, error: { code: '57014', message: `chi tiết nhạy cảm ${code}` } }))
  const res = await call('create-child-session', h, post({ code }))
  assert.equal(res.status, 500)
  assert.deepEqual(await body(res), { error: 'server_error' })
  const logs = h.logs.join('\n')
  assert.match(logs, /57014/)
  assert.ok(!logs.includes(code) && !logs.includes(PEPPER) && !logs.includes('chi tiết nhạy cảm'), 'log chứa dữ liệu nhạy cảm: ' + logs)
  // rpc ném ngoại lệ cũng không làm lộ gì
  const boom = harness(() => {
    throw new Error(`lỗi chứa ${code}`)
  })
  const res2 = await call('create-child-session', boom, post({ code }))
  assert.equal(res2.status, 500)
  assert.ok(!boom.logs.join('\n').includes(code))
})

// ───────────────────────── thao tác của trẻ cần phiên ─────────────────────────
test('thiếu/sai định dạng token → 401, KHÔNG chạm database', async () => {
  const h = harness(() => ok({ valid: true }))
  for (const name of ['validate-child-session', 'child-list-stories', 'child-get-story', 'issue-story-image-url'] as const) {
    assert.equal((await call(name, h, post({ id: 'a', paths: ['uploads/a.webp'] }))).status, 401, name)
    assert.equal((await call(name, h, post({ id: 'a', paths: ['uploads/a.webp'] }, { 'x-child-session': 'ngan' }))).status, 401, name)
  }
  assert.equal(h.calls.length, 0)
})

test('phiên hợp lệ / không hợp lệ: database nhận hash của token, không phải token', async () => {
  const valid = harness(() => ok({ valid: true, expires_at: '2026-12-10T00:00:00Z' }))
  const res = await call('validate-child-session', valid, post({}, { 'x-child-session': GOOD_TOKEN }))
  assert.equal(res.status, 200)
  assert.deepEqual(await body(res), { valid: true, expiresAt: '2026-12-10T00:00:00Z' })
  assert.equal(valid.calls[0].args.p_token_hash, await hashToken(PEPPER, GOOD_TOKEN))
  assert.ok(!JSON.stringify(valid.calls).includes(GOOD_TOKEN))

  const invalid = harness(() => ok({ valid: false }))
  const res2 = await call('validate-child-session', invalid, post({}, { 'x-child-session': GOOD_TOKEN }))
  assert.equal(res2.status, 401)
  assert.deepEqual(await body(res2), { error: 'session_invalid' })
})

test('thoát nhóm (revoke): luôn 200, kể cả token lạ (không lộ phiên có tồn tại hay không)', async () => {
  const h = harness(() => ok(null))
  assert.equal((await call('revoke-child-session', h, post({}, { 'x-child-session': GOOD_TOKEN }))).status, 200)
  assert.equal(h.calls[0].fn, 'svc_revoke_child_session')
  assert.equal((await call('revoke-child-session', h, post({}))).status, 200)
  assert.equal(h.calls.length, 1, 'token sai định dạng không được chạm database')
})

test('danh sách và nội dung truyện: phiên sai → 401; không tồn tại/không được phép → CÙNG 404', async () => {
  const bad = harness(() => ok({ valid: false }))
  assert.equal((await call('child-list-stories', bad, post({}, { 'x-child-session': GOOD_TOKEN }))).status, 401)
  assert.equal((await call('child-get-story', bad, post({ id: 'a' }, { 'x-child-session': GOOD_TOKEN }))).status, 401)

  const none = harness(() => ok({ valid: true, story: null }))
  const a = await call('child-get-story', none, post({ id: 'ban-nhap' }, { 'x-child-session': GOOD_TOKEN }))
  const b = await call('child-get-story', none, post({ id: '../../etc/passwd' }, { 'x-child-session': GOOD_TOKEN }))
  assert.equal(a.status, 404)
  assert.equal(b.status, 404)
  assert.deepEqual(await body(a), await body(b))
  assert.equal(none.calls.length, 1, 'id sai định dạng không được chạm database')

  const good = harness((fn) => ok(fn === 'svc_child_list_stories' ? { valid: true, stories: [{ id: 'a' }] } : { valid: true, story: { id: 'a', pages: [] } }))
  assert.deepEqual(await body(await call('child-list-stories', good, post({}, { 'x-child-session': GOOD_TOKEN }))), { stories: [{ id: 'a' }] })
  assert.deepEqual(await body(await call('child-get-story', good, post({ id: 'a' }, { 'x-child-session': GOOD_TOKEN }))), { story: { id: 'a', pages: [] } })
})

test('URL ảnh: chỉ ký đúng các ảnh database cho phép; ảnh khác bị lặng lẽ bỏ qua', async () => {
  const h = harness(() => ok({ valid: true, images: [{ path: 'uploads/duoc-phep.webp', width: 10, height: 20 }] }))
  const res = await call('issue-story-image-url', h, post({ paths: ['uploads/duoc-phep.webp', 'uploads/ban-nhap.webp', 'uploads/truyen-khac.webp'] }, { 'x-child-session': GOOD_TOKEN }))
  assert.equal(res.status, 200)
  const out = (await body(res)) as { images: { path: string; url: string; width: number }[] }
  assert.deepEqual(out.images.map((i) => i.path), ['uploads/duoc-phep.webp'])
  assert.deepEqual(h.signed[0].paths, ['uploads/duoc-phep.webp'], 'đã ký URL cho ảnh KHÔNG được phép')
  assert.ok(!JSON.stringify(out).includes('ban-nhap') && !JSON.stringify(out).includes('truyen-khac'))
})

test('URL ảnh: thời hạn tối đa 10 phút dù cấu hình thế nào; mặc định 5 phút', async () => {
  const answer = ok({ valid: true, images: [{ path: 'uploads/a.webp', width: 1, height: 1 }] })
  const def = harness(() => answer)
  await call('issue-story-image-url', def, post({ paths: ['uploads/a.webp'] }, { 'x-child-session': GOOD_TOKEN }))
  assert.equal(def.signed[0].ttl, 300)
  for (const [configured, expected] of [[99999, MAX_SIGNED_URL_TTL_SECONDS], [1, 30], [3600, MAX_SIGNED_URL_TTL_SECONDS]] as const) {
    const h = harness(() => answer, { signedUrlTtlSeconds: configured })
    await call('issue-story-image-url', h, post({ paths: ['uploads/a.webp'] }, { 'x-child-session': GOOD_TOKEN }))
    assert.equal(h.signed[0].ttl, expected, `cấu hình ${configured}`)
  }
})

test('URL ảnh: đường dẫn nguy hiểm/sai định dạng/quá nhiều bị từ chối trước khi chạm database', async () => {
  const h = harness(() => ok({ valid: true, images: [] }))
  const bads = [
    ['../secret.pdf'], ['uploads/../../pdf/goc.pdf'], ['pdf/goc.pdf'], ['uploads/'], ['/uploads/a.webp'], ['uploads/a b.webp'],
    ['uploads/a.webp', 5], [], 'uploads/a.webp', Array.from({ length: 51 }, (_, i) => `uploads/${i}.webp`),
  ]
  for (const paths of bads) {
    assert.equal((await call('issue-story-image-url', h, post({ paths }, { 'x-child-session': GOOD_TOKEN }))).status, 400, JSON.stringify(paths))
  }
  assert.equal(h.calls.length, 0)
})

test('PDF gốc không bao giờ được ký cho trẻ: chỉ đường dẫn uploads/ mới qua được', async () => {
  const h = harness(() => ok({ valid: true, images: [] }))
  for (const path of ['pdf/truyen.pdf', 'originals/truyen.pdf', 'uploads/truyen.pdf/../../x']) {
    assert.equal((await call('issue-story-image-url', h, post({ paths: [path] }, { 'x-child-session': GOOD_TOKEN }))).status, 400, path)
  }
  assert.equal(h.signed.length, 0)
})

// ───────────────────────── admin ─────────────────────────
const adminRpc = (fn: string): RpcResult => {
  if (fn === 'svc_is_admin') return ok(true)
  if (fn === 'svc_create_access_group' || fn === 'svc_reset_group_code') return ok({ id: GROUP_ID, name: 'Lớp A', status: 'active', codeVersion: 1, createdAt: '2026-12-08T00:00:00Z' })
  return ok(null)
}

test('admin: không có / sai JWT → 401 và không chạm database', async () => {
  const h = harness(adminRpc)
  assert.equal((await call('admin-create-group', h, post({ name: 'Lớp A' }))).status, 401)
  assert.equal((await call('admin-create-group', h, post({ name: 'Lớp A' }, { authorization: 'Bearer jwt-gia-mao-khong-hop-le' }))).status, 401)
  assert.equal((await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, { authorization: 'Basic abc' }))).status, 401)
  assert.equal(h.calls.length, 0)
})

test('admin: người dùng hợp lệ nhưng KHÔNG phải admin → 403, không tạo gì', async () => {
  const h = harness((fn) => (fn === 'svc_is_admin' ? ok(false) : adminRpc(fn)))
  const res = await call('admin-create-group', h, post({ name: 'Lớp A' }, { authorization: 'Bearer jwt-hop-le-cua-nguoi-thuong' }))
  assert.equal(res.status, 403)
  assert.deepEqual(h.calls.map((c) => c.fn), ['svc_is_admin'])
  const reset = await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, { authorization: 'Bearer jwt-hop-le-cua-nguoi-thuong' }))
  assert.equal(reset.status, 403)
  assert.ok(!h.calls.some((c) => c.fn.startsWith('svc_create') || c.fn.startsWith('svc_reset')))
})

test('admin: quyền do JWT + database quyết định, KHÔNG tin user_id/group_id client tự gửi', async () => {
  const h = harness(adminRpc)
  await call('admin-create-group', h, post({ name: 'Lớp A', userId: 'ke-gia-mao', user_id: 'ke-gia-mao', isAdmin: true }, { authorization: 'Bearer jwt-hop-le-cua-admin' }))
  assert.deepEqual(h.calls[0], { fn: 'svc_is_admin', args: { p_user_id: ADMIN_ID } }, 'phải hỏi database về user id lấy từ JWT')
})

test('admin tạo nhóm: mã hiển thị MỘT lần, định dạng đẹp; database chỉ nhận hash', async () => {
  const h = harness(adminRpc)
  const res = await call('admin-create-group', h, post({ name: '  Lớp Mầm 1  ' }, { authorization: 'Bearer jwt-hop-le-cua-admin' }))
  assert.equal(res.status, 201)
  const out = (await body(res)) as { group: Record<string, unknown>; code: string }
  assert.match(out.code, /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/)
  assert.equal(out.group.name, 'Lớp A')
  assert.ok(!('code_hash' in out.group) && !('codeHash' in out.group), 'phản hồi chứa hash')
  const create = h.calls.find((c) => c.fn === 'svc_create_access_group')!
  assert.equal(create.args.p_name, 'Lớp Mầm 1')
  assert.equal(create.args.p_code_hash, await hashCode(PEPPER, normalizeAccessCode(out.code)))
  assert.ok(!JSON.stringify(create.args).includes(normalizeAccessCode(out.code)), 'MÃ GỐC bị gửi vào database')
  assert.ok(!h.logs.join('\n').includes(out.code))
})

test('admin tạo nhóm: kiểm tra tên; trùng tên → 409; trùng hash mã → thử lại mã khác', async () => {
  const auth = { authorization: 'Bearer jwt-hop-le-cua-admin' }
  const h = harness(adminRpc)
  for (const name of ['', '   ', 'x'.repeat(101), 'có\u0000điều khiển', 123, null]) {
    assert.equal((await call('admin-create-group', h, post({ name }, auth))).status, 400, JSON.stringify(name))
  }
  const taken = harness((fn) => (fn === 'svc_create_access_group' ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "access_groups_name_key"' } } : adminRpc(fn)))
  assert.equal((await call('admin-create-group', taken, post({ name: 'Lớp A' }, auth))).status, 409)

  let n = 0
  const collide = harness((fn) => {
    if (fn !== 'svc_create_access_group') return adminRpc(fn)
    return ++n === 1 ? { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "access_groups_code_hash_key"' } } : adminRpc(fn)
  })
  const res = await call('admin-create-group', collide, post({ name: 'Lớp A' }, auth))
  assert.equal(res.status, 201)
  const hashes = collide.calls.filter((c) => c.fn === 'svc_create_access_group').map((c) => c.args.p_code_hash)
  assert.equal(hashes.length, 2)
  assert.notEqual(hashes[0], hashes[1], 'thử lại mà vẫn dùng cùng một mã')
})

test('admin đặt lại mã: mã mới hiển thị một lần; groupId phải là UUID; nhóm không tồn tại → 404', async () => {
  const auth = { authorization: 'Bearer jwt-hop-le-cua-admin' }
  const h = harness(adminRpc)
  const res = await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, auth))
  assert.equal(res.status, 200)
  const out = (await body(res)) as { code: string }
  assert.match(out.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/)
  const reset = h.calls.find((c) => c.fn === 'svc_reset_group_code')!
  assert.equal(reset.args.p_group_id, GROUP_ID)
  assert.equal(reset.args.p_code_hash, await hashCode(PEPPER, normalizeAccessCode(out.code)))

  for (const groupId of ['', 'abc', "' or 1=1 --", 123, null, `${GROUP_ID}x`]) {
    assert.equal((await call('admin-reset-group-code', h, post({ groupId }, auth))).status, 400, JSON.stringify(groupId))
  }
  const missing = harness((fn) => (fn === 'svc_reset_group_code' ? { data: null, error: { code: 'P0002', message: 'Không tìm thấy nhóm này.' } } : adminRpc(fn)))
  assert.equal((await call('admin-reset-group-code', missing, post({ groupId: GROUP_ID }, auth))).status, 404)
})

test('hàm trẻ em KHÔNG chấp nhận JWT admin thay cho phiên; hàm admin KHÔNG chấp nhận phiên của trẻ', async () => {
  const h = harness(adminRpc)
  assert.equal((await call('child-list-stories', h, post({}, { authorization: 'Bearer jwt-hop-le-cua-admin' }))).status, 401)
  assert.equal((await call('admin-create-group', h, post({ name: 'x' }, { 'x-child-session': GOOD_TOKEN }))).status, 401)
  assert.equal(h.calls.length, 0)
})

// ───────────────────────── két mã: xem lại mã nhóm ─────────────────────────
const VAULT_KEY = 'a/je2V6q9efqzbv+QqPtaHWqQ9FaeU4zQVSyurdXQQE=' // base64 chuẩn của 32 byte ngẫu nhiên (đúng dạng `openssl rand -base64 32`)
const OTHER_VAULT_KEY = 'wQ3m0uHf8Z2xJ1nT5bYvR7cLkD9sPaE4gNiO6hUeXjM='
const ADMIN_AUTH = { authorization: 'Bearer jwt-hop-le-cua-admin' }
const USER_AUTH = { authorization: 'Bearer jwt-hop-le-cua-nguoi-thuong' }

/** "Database" giả có trạng thái: nhóm {hash, cipher}; svc_create_child_session so code_hash như thật (luồng đăng nhập của bé). */
function vaultDb(over: { isAdmin?: boolean; auditFails?: RpcResult } = {}) {
  const groups = new Map<string, { hash: string; cipher: string | null }>()
  const audit: { actor: unknown; group: unknown }[] = []
  const rpcImpl = (fn: string, args: Record<string, unknown>): RpcResult => {
    if (fn === 'svc_is_admin') return ok(over.isAdmin ?? true)
    if (fn === 'svc_create_access_group') {
      groups.set(GROUP_ID, { hash: String(args.p_code_hash), cipher: (args.p_code_cipher as string | null) ?? null })
      return ok({ id: GROUP_ID, name: String(args.p_name), status: 'active', codeVersion: 1, createdAt: '2026-12-08T00:00:00Z' })
    }
    if (fn === 'svc_reset_group_code') {
      if (!groups.has(String(args.p_group_id))) return { data: null, error: { code: 'P0002', message: 'Không tìm thấy nhóm này.' } }
      groups.set(String(args.p_group_id), { hash: String(args.p_code_hash), cipher: (args.p_code_cipher as string | null) ?? null })
      return ok({ id: GROUP_ID, name: 'Lớp A', status: 'active', codeVersion: 2, createdAt: '2026-12-08T00:00:00Z' })
    }
    if (fn === 'svc_get_group_code_cipher') {
      const g = groups.get(String(args.p_group_id))
      return g ? ok({ codeHash: g.hash, codeCipher: g.cipher }) : { data: null, error: { code: 'P0002', message: 'Không tìm thấy nhóm này.' } }
    }
    if (fn === 'svc_record_code_view') {
      if (over.auditFails) return over.auditFails
      audit.push({ actor: args.p_actor_user_id, group: args.p_group_id })
      return ok(true)
    }
    if (fn === 'svc_create_child_session') {
      return [...groups.values()].some((g) => g.hash === args.p_code_hash) ? ok({ ok: true, expires_at: '2026-12-09T00:00:00Z' }) : ok({ ok: false, reason: 'invalid_code' })
    }
    return ok(null)
  }
  return { groups, audit, rpcImpl }
}
const vaultHarness = (db = vaultDb(), env: Partial<Deps['env']> = {}) => harness(db.rpcImpl, { vaultKey: VAULT_KEY, ...env })
const getCode = async (h: Harness, auth: Record<string, string> = ADMIN_AUTH, groupId: unknown = GROUP_ID) => call('admin-get-group-code', h, post({ groupId }, auth))
const childLogin = async (h: Harness, code: string) => (await call('create-child-session', h, post({ code }))).status

test('két mã: tạo nhóm lưu bản MÃ HÓA (không phải mã gốc), xem lại được đúng mã; hash vẫn là HMAC như trước', async () => {
  const h = vaultHarness()
  const created = await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  assert.equal(created.status, 201)
  const out = (await body(created)) as { code: string; stored: boolean }
  assert.equal(out.stored, true)
  const args = h.calls.find((c) => c.fn === 'svc_create_access_group')!.args
  assert.equal(args.p_code_hash, await hashCode(PEPPER, normalizeAccessCode(out.code)), 'code_hash vẫn là HMAC của mã')
  assert.match(String(args.p_code_cipher), /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/)
  const serialized = JSON.stringify(args)
  assert.ok(!serialized.includes(normalizeAccessCode(out.code)) && !serialized.includes(out.code), 'MÃ GỐC nằm trong dữ liệu gửi vào database')
  assert.ok(!serialized.includes(VAULT_KEY), 'khóa mã hóa bị gửi vào database')

  const viewed = await getCode(h)
  assert.equal(viewed.status, 200)
  assert.deepEqual(await body(viewed), { code: out.code }, 'xem lại phải ra ĐÚNG mã đã hiển thị lúc tạo (đủ ký tự)')
  assert.equal(viewed.headers.get('cache-control'), 'no-store')
  // Xem lại nhiều lần (như tải lại trang Admin) vẫn ra cùng mã
  assert.deepEqual(await body(await getCode(h)), { code: out.code })
  // Không ghi mã, bản mã hay khóa vào log
  const logs = h.logs.join('\n')
  for (const secret of [out.code, normalizeAccessCode(out.code), String(args.p_code_cipher), VAULT_KEY, PEPPER]) assert.ok(!logs.includes(secret))
})

test('két mã: đặt lại mã → bản mã MỚI, xem ra mã mới; mã cũ không còn đăng nhập, mã mới đăng nhập được', async () => {
  const h = vaultHarness()
  const first = (await body(await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH)))) as { code: string }
  assert.equal(await childLogin(h, first.code), 200, 'mã lúc tạo đăng nhập được')
  const oldCipher = h.calls.find((c) => c.fn === 'svc_create_access_group')!.args.p_code_cipher

  const reset = await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, ADMIN_AUTH))
  assert.equal(reset.status, 200)
  const second = (await body(reset)) as { code: string; stored: boolean }
  assert.equal(second.stored, true)
  assert.notEqual(second.code, first.code)
  const resetArgs = h.calls.find((c) => c.fn === 'svc_reset_group_code')!.args
  assert.notEqual(resetArgs.p_code_cipher, oldCipher, 'bản mã phải đổi cùng với hash')
  assert.equal(resetArgs.p_code_hash, await hashCode(PEPPER, normalizeAccessCode(second.code)))

  assert.deepEqual(await body(await getCode(h)), { code: second.code }, 'xem lại ra mã MỚI')
  assert.equal(await childLogin(h, first.code), 401, 'mã cũ phải hết hiệu lực')
  assert.equal(await childLogin(h, second.code), 200, 'mã mới đăng nhập được')
})

test('két mã: nhóm cũ chưa có bản mã → { code: null, reason: not_stored } (giao diện báo "Mã cũ không thể khôi phục"), không lỗi', async () => {
  const db = vaultDb()
  db.groups.set(GROUP_ID, { hash: 'c'.repeat(64), cipher: null })
  const h = vaultHarness(db)
  const res = await getCode(h)
  assert.equal(res.status, 200)
  assert.deepEqual(await body(res), { code: null, reason: 'not_stored' })
  // đặt lại mã cho nhóm cũ → từ đó xem được
  const reset = (await body(await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, ADMIN_AUTH)))) as { code: string }
  assert.deepEqual(await body(await getCode(h)), { code: reset.code })
})

test('két mã: không có / sai khóa trong cấu hình → tạo & đặt lại mã VẪN chạy như cũ (cipher null, stored=false), xem báo chưa cấu hình; không làm hỏng đăng nhập của bé', async () => {
  for (const vaultKey of [undefined, '', 'khoa-sai', Buffer.from(new Uint8Array(16)).toString('base64'), Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString('base64')]) {
    const h = vaultHarness(vaultDb(), { vaultKey })
    const created = await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
    assert.equal(created.status, 201, `vaultKey=${JSON.stringify(vaultKey)}`)
    const out = (await body(created)) as { code: string; stored: boolean }
    assert.equal(out.stored, false)
    assert.equal(h.calls.find((c) => c.fn === 'svc_create_access_group')!.args.p_code_cipher, null)
    assert.equal(await childLogin(h, out.code), 200, 'đăng nhập của bé không phụ thuộc khóa két')
    // nhóm này không có bản mã → not_stored; nhóm CÓ bản mã nhưng khóa vắng → vault_not_configured
    assert.deepEqual(await body(await getCode(h)), { code: null, reason: 'not_stored' })
    assert.ok(h.logs.some((l) => l.startsWith('vault_not_stored')) && !h.logs.join('\n').includes(out.code))
  }
  const db = vaultDb()
  const withKey = vaultHarness(db)
  await call('admin-create-group', withKey, post({ name: 'Lớp A' }, ADMIN_AUTH))
  const noKey = vaultHarness(db, { vaultKey: '' })
  assert.deepEqual(await body(await getCode(noKey)), { code: null, reason: 'vault_not_configured' })
})

test('két mã: bản mã hỏng / sai khóa / bị chép từ nhóm khác / hash đã đổi → unreadable, KHÔNG trả mã sai', async () => {
  const db = vaultDb()
  const h = vaultHarness(db)
  await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  const good = db.groups.get(GROUP_ID)!
  // sai khóa
  const wrongKey = vaultHarness(db, { vaultKey: OTHER_VAULT_KEY })
  assert.deepEqual(await body(await getCode(wrongKey)), { code: null, reason: 'unreadable' })
  // bản mã bị sửa
  db.groups.set(GROUP_ID, { ...good, cipher: good.cipher!.slice(0, -3) + (good.cipher!.endsWith('AAA') ? 'BBB' : 'AAA') })
  assert.deepEqual(await body(await getCode(h)), { code: null, reason: 'unreadable' })
  // bản mã đúng nhưng hash của nhóm đã đổi (mô phỏng cipher cũ còn sót sau khi đổi hash)
  db.groups.set(GROUP_ID, { hash: 'd'.repeat(64), cipher: good.cipher })
  assert.deepEqual(await body(await getCode(h)), { code: null, reason: 'unreadable' })
  assert.ok(h.logs.some((l) => l.startsWith('vault_unreadable')))
})

test('két mã: chỉ ADMIN xem được mã — không JWT / JWT sai / người dùng thường đều bị chặn và KHÔNG chạm bản mã', async () => {
  const db = vaultDb()
  const h = vaultHarness(db)
  await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  h.calls.length = 0
  assert.equal((await getCode(h, {})).status, 401)
  assert.equal((await getCode(h, { authorization: 'Bearer jwt-gia-mao-khong-hop-le' })).status, 401)
  assert.equal((await getCode(h, { 'x-child-session': GOOD_TOKEN })).status, 401, 'phiên của bé không thay được JWT admin')
  const user = harness((fn, args) => (fn === 'svc_is_admin' ? ok(false) : db.rpcImpl(fn, args)), { vaultKey: VAULT_KEY })
  const denied = await getCode(user, USER_AUTH)
  assert.equal(denied.status, 403)
  assert.deepEqual(await body(denied), { error: 'forbidden' })
  assert.deepEqual(user.calls.map((c) => c.fn), ['svc_is_admin'], 'người không phải admin không được gọi svc_get_group_code_cipher')
  assert.ok(!h.calls.some((c) => c.fn === 'svc_get_group_code_cipher'))
})

test('két mã: xem mã kiểm tra groupId (UUID), nhóm không tồn tại → 404; chỉ nhận POST và đúng origin; chỉ trả MỘT nhóm', async () => {
  const h = vaultHarness()
  assert.equal((await call('admin-get-group-code', h, post({}, ADMIN_AUTH))).status, 400, 'thiếu groupId')
  for (const groupId of ['', 'abc', "' or 1=1 --", 123, null, `${GROUP_ID}x`, [GROUP_ID]]) {
    assert.equal((await getCode(h, ADMIN_AUTH, groupId)).status, 400, String(JSON.stringify(groupId)))
  }
  assert.equal((await getCode(h)).status, 404)
  assert.equal((await call('admin-get-group-code', h, new Request('https://x.test/fn', { method: 'GET' }))).status, 405)
  const bad = await call('admin-get-group-code', h, post({ groupId: GROUP_ID }, { ...ADMIN_AUTH, origin: 'https://ke-tan-cong.example' }))
  assert.equal(bad.status, 403)
  // lỗi RPC → 500 chung, không lộ nội dung
  const broken = harness((fn) => (fn === 'svc_is_admin' ? ok(true) : { data: null, error: { code: 'XX000', message: 'boom có mã K7M2P-X9QWE' } }), { vaultKey: VAULT_KEY })
  const res = await getCode(broken)
  assert.equal(res.status, 500)
  assert.deepEqual(await body(res), { error: 'server_error' })
  assert.ok(!broken.logs.join('\n').includes('K7M2P'))
})

test('két mã: hàm xem mã KHÔNG nhận phiên của trẻ; ẩn trong mọi phản hồi của hàm trẻ em (không trả cipher/hash)', async () => {
  const db = vaultDb()
  const h = vaultHarness(db)
  const created = (await body(await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH)))) as { group: Record<string, unknown> }
  assert.ok(!('codeCipher' in created.group) && !('code_cipher' in created.group) && !('codeHash' in created.group), 'phản hồi tạo nhóm lộ cipher/hash')
  const login = await call('create-child-session', h, post({ code: 'K7M2PX9QWE' }))
  assert.equal(login.status, 401)
  assert.ok(!JSON.stringify(await body(login)).includes('v1.'))
})

// ───────────────────────── M1: khóa két mã bị siết ở tầng handler ─────────────────────────
test('M1/handler: mỗi loại khóa không hợp lệ → tạo nhóm VẪN chạy (stored=false), log CHỈ có mã lý do, xem mã báo chưa cấu hình; không lộ giá trị khóa', async () => {
  const bad: [string, string | undefined, string][] = [
    ['thiếu', undefined, 'vault_key_missing'],
    ['rỗng', '', 'vault_key_missing'],
    ['khoảng trắng cuối', `${VAULT_KEY}\n`, 'vault_key_format'],
    ['base64url', VAULT_KEY.replace(/\+/g, '-').replace(/\//g, '_'), 'vault_key_format'],
    ['thiếu padding', VAULT_KEY.slice(0, -1), 'vault_key_format'],
    ['sai độ dài (16 byte)', Buffer.from(Uint8Array.from({ length: 16 }, (_, i) => (i * 37 + 11) & 255)).toString('base64'), 'vault_key_length'],
    ['toàn 0', Buffer.alloc(32).toString('base64'), 'vault_key_weak'],
    ['đếm 1..32', Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => i + 1)).toString('base64'), 'vault_key_weak'],
  ]
  for (const [label, vaultKey, problem] of bad) {
    const db = vaultDb()
    const h = vaultHarness(db, { vaultKey })
    const created = await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
    assert.equal(created.status, 201, label)
    const out = (await body(created)) as { code: string; stored: boolean; storeProblem?: string }
    assert.equal(out.stored, false, label)
    assert.equal(out.storeProblem, problem === 'vault_key_missing' ? 'not_configured' : 'invalid_key', `${label}: phân biệt chưa đặt khóa với khóa không hợp lệ`)
    assert.equal(h.calls.find((c) => c.fn === 'svc_create_access_group')!.args.p_code_cipher, null, label)
    assert.equal(await childLogin(h, out.code), 200, `${label}: đăng nhập của bé không phụ thuộc khóa`)
    assert.ok(h.logs.includes(`vault_not_stored ${JSON.stringify({ problem })}`), `${label}: log phải có đúng ${problem}; có: ${h.logs.join(' | ')}`)
    // nhóm đã có bản mã (do khóa tốt) nhưng giờ khóa xấu → vault_not_configured + log lý do
    const good = vaultHarness(db)
    await call('admin-reset-group-code', good, post({ groupId: GROUP_ID }, ADMIN_AUTH))
    const view = await getCode(h)
    assert.deepEqual(await body(view), { code: null, reason: problem === 'vault_key_missing' ? 'vault_not_configured' : 'vault_key_invalid' }, label)
    assert.ok(h.logs.includes(`vault_not_configured ${JSON.stringify({ problem })}`), label)
    for (const text of [...h.logs, JSON.stringify(h.calls)]) if (vaultKey) assert.ok(!text.includes(vaultKey.trim()), `${label}: lộ giá trị khóa`)
  }
})

test('M1/handler: CODE_VAULT_KEY trùng CODE_PEPPER bị từ chối (same_as_pepper), dù cả hai đều là base64 32 byte hợp lệ', async () => {
  const h = vaultHarness(vaultDb(), { pepper: VAULT_KEY, vaultKey: VAULT_KEY })
  const created = await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  assert.equal(created.status, 201)
  const createdBody = (await body(created)) as { stored: boolean; storeProblem: string }
  assert.equal(createdBody.stored, false)
  assert.equal(createdBody.storeProblem, 'invalid_key')
  assert.ok(h.logs.includes(`vault_not_stored ${JSON.stringify({ problem: 'vault_key_same_as_pepper' })}`), h.logs.join(' | '))
  assert.ok(!h.logs.join('\n').includes(VAULT_KEY))
})

test('L3: chưa đặt khóa ≠ khóa không hợp lệ: thông báo/phản hồi phân biệt rõ cho admin, KHÔNG chứa giá trị khóa/bản mã/hash/mã; hành vi đăng nhập, tạo, đặt lại mã không đổi', async () => {
  const db = vaultDb()
  const good = vaultHarness(db)
  const first = (await body(await call('admin-create-group', good, post({ name: 'Lớp A' }, ADMIN_AUTH)))) as { code: string }
  const stored = db.groups.get(GROUP_ID)!
  const cases: [string, string | undefined, string, string][] = [
    ['chưa đặt', undefined, 'vault_not_configured', 'not_configured'],
    ['rỗng', '', 'vault_not_configured', 'not_configured'],
    ['sai định dạng', `${VAULT_KEY}\n`, 'vault_key_invalid', 'invalid_key'],
    ['yếu', Buffer.alloc(32).toString('base64'), 'vault_key_invalid', 'invalid_key'],
    ['sai độ dài', Buffer.from(new Uint8Array(24).map((_, i) => (i * 53 + 7) & 255)).toString('base64'), 'vault_key_invalid', 'invalid_key'],
  ]
  for (const [label, vaultKey, reason, storeProblem] of cases) {
    const h = vaultHarness(db, { vaultKey })
    const viewRes = await getCode(h)
    const viewText = await viewRes.text()
    assert.equal(viewRes.status, 200, label)
    assert.deepEqual(JSON.parse(viewText), { code: null, reason }, label)
    for (const secret of [VAULT_KEY, stored.hash, stored.cipher!, first.code, normalizeAccessCode(first.code), PEPPER, vaultKey ?? ''].filter((x) => x.trim() !== '')) assert.ok(!viewText.includes(secret.trim()), `${label}: phản hồi xem mã lộ bí mật`)
    // tạo + đặt lại mã vẫn chạy, mã mới đăng nhập được, phản hồi nêu đúng lý do không lưu được
    const created = await call('admin-create-group', h, post({ name: 'Lớp B' }, ADMIN_AUTH))
    const createdText = await created.text()
    assert.equal(created.status, 201, label)
    const out = JSON.parse(createdText) as { code: string; stored: boolean; storeProblem: string }
    assert.equal(out.stored, false, label)
    assert.equal(out.storeProblem, storeProblem, label)
    assert.equal(await childLogin(h, out.code), 200, `${label}: đăng nhập của bé phải chạy bình thường`)
    const reset = await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, ADMIN_AUTH))
    assert.equal(reset.status, 200, label)
    assert.equal(((await body(reset)) as { storeProblem: string }).storeProblem, storeProblem, label)
    if (vaultKey) for (const text of [createdText, ...h.logs]) assert.ok(!text.includes(vaultKey.trim()), `${label}: lộ giá trị khóa`)
    // khóa hợp lệ lại → xem lại được (không có khóa hợp lệ thì KHÔNG xem được mã cũ; có thì xem được, kể cả sau chuỗi trên)
    db.groups.set(GROUP_ID, stored)
  }
  const ok_ = await getCode(vaultHarness(db))
  assert.deepEqual(await body(ok_), { code: first.code }, 'khóa hợp lệ phải xem lại được mã')
  // khóa hợp lệ → create/reset KHÔNG có storeProblem
  const fine = (await body(await call('admin-create-group', vaultHarness(vaultDb()), post({ name: 'Lớp C' }, ADMIN_AUTH)))) as Record<string, unknown>
  assert.equal(fine.stored, true)
  assert.ok(!('storeProblem' in fine))
})

test('M1/handler: khóa hợp lệ khác pepper → lưu và xem lại bình thường (không bị từ chối nhầm)', async () => {
  const h = vaultHarness(vaultDb(), { pepper: OTHER_VAULT_KEY })
  const out = (await body(await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH)))) as { code: string; stored: boolean }
  assert.equal(out.stored, true)
  assert.deepEqual(await body(await getCode(h)), { code: out.code })
})

// ───────────────────────── M2: nhật ký xem mã ─────────────────────────
const AUDIT_CALLS = (h: Harness) => h.calls.filter((c) => c.fn === 'svc_record_code_view')
async function groupWithCode(over: Parameters<typeof vaultDb>[0] = {}) {
  const db = vaultDb(over)
  const h = vaultHarness(db)
  const created = (await body(await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH)))) as { code: string }
  h.calls.length = 0
  h.logs.length = 0
  return { db, h, code: created.code }
}

test('M2: xem mã thành công → ghi ĐÚNG MỘT sự kiện (người xem lấy từ JWT, nhóm lấy từ yêu cầu đã kiểm), ghi TRƯỚC khi trả mã', async () => {
  const { db, h, code } = await groupWithCode()
  const res = await getCode(h)
  assert.equal(res.status, 200)
  assert.deepEqual(await body(res), { code })
  assert.deepEqual(db.audit, [{ actor: ADMIN_ID, group: GROUP_ID }], 'đúng một dòng nhật ký, đúng người và nhóm')
  assert.deepEqual(h.calls.map((c) => c.fn), ['svc_is_admin', 'svc_get_group_code_cipher', 'svc_record_code_view'], 'thứ tự: xác minh admin → đọc bản mã → GHI NHẬT KÝ (rồi mới trả mã)')
  assert.deepEqual(Object.keys(AUDIT_CALLS(h)[0].args).sort(), ['p_actor_user_id', 'p_group_id'], 'chỉ gửi người xem và nhóm; thời điểm do database đặt')
  // mỗi lần xem là một sự kiện
  await getCode(h)
  assert.equal(db.audit.length, 2)
})

test('M2: danh tính KHÔNG lấy từ client — body/header giả mạo user_id, role, actor… đều bị bỏ qua; luôn dùng user id của JWT đã xác minh', async () => {
  const { db, h } = await groupWithCode()
  const forged = { userId: 'ke-gia-mao', user_id: 'ke-gia-mao', actor: 'ke-gia-mao', actorId: 'ke-gia-mao', p_actor_user_id: 'ke-gia-mao', role: 'service_role', isAdmin: true, event: 'khac', createdAt: '2020-01-01T00:00:00Z', timestamp: 1 }
  const res = await call('admin-get-group-code', h, post({ groupId: GROUP_ID, ...forged }, { ...ADMIN_AUTH, 'x-user-id': 'ke-gia-mao', 'x-forwarded-user': 'ke-gia-mao' }))
  assert.equal(res.status, 200)
  assert.deepEqual(db.audit, [{ actor: ADMIN_ID, group: GROUP_ID }])
  assert.ok(!JSON.stringify(AUDIT_CALLS(h)).includes('ke-gia-mao'))
  assert.ok(!JSON.stringify(AUDIT_CALLS(h)).includes('2020'), 'thời điểm không nhận từ client')
})

test('M2: nhật ký KHÔNG chứa bí mật — không mã (cả dạng chuẩn hóa), không code_hash, không bản mã, không khóa, không pepper; log cũng sạch', async () => {
  const { db, h, code } = await groupWithCode()
  const stored = db.groups.get(GROUP_ID)!
  await getCode(h)
  const sent = JSON.stringify(AUDIT_CALLS(h))
  for (const secret of [code, normalizeAccessCode(code), stored.hash, stored.cipher!, VAULT_KEY, PEPPER]) {
    assert.ok(!sent.includes(secret), 'tham số nhật ký lộ bí mật')
    assert.ok(!h.logs.join('\n').includes(secret), 'log lộ bí mật')
  }
  assert.equal(sent, JSON.stringify([{ fn: 'svc_record_code_view', args: { p_actor_user_id: ADMIN_ID, p_group_id: GROUP_ID } }]))
})

test('M2: ghi nhật ký THẤT BẠI → 503 audit_unavailable, KHÔNG trả mã (không lộ trong body/log), log chỉ có mã lỗi', async () => {
  const failures: [string, RpcResult][] = [
    ['lỗi database', { data: null, error: { code: 'XX000', message: 'boom có mã K7M2P-X9QWE và khóa ' + VAULT_KEY } }],
    ['actor không phải admin (database từ chối)', { data: null, error: { code: '42501', message: 'Người xem không phải admin.' } }],
    ['kết quả null', ok(null)],
    ['kết quả false', ok(false)],
    ['kết quả không phải boolean', ok({ ok: true })],
    ['kết quả chuỗi "true"', ok('true')],
  ]
  for (const [label, auditFails] of failures) {
    const { db, h, code } = await groupWithCode({ auditFails })
    const res = await getCode(h)
    assert.equal(res.status, 503, label)
    const text = await res.text()
    assert.deepEqual(JSON.parse(text), { error: 'audit_unavailable' }, label)
    assert.ok(!text.includes(code) && !text.includes(normalizeAccessCode(code)), `${label}: trả mã dù chưa ghi nhật ký`)
    assert.equal(db.audit.length, 0, label)
    assert.ok(h.logs.some((l) => l.startsWith('audit_write_failed')), label)
    const logs = h.logs.join('\n')
    assert.ok(!logs.includes(code) && !logs.includes(VAULT_KEY) && !logs.includes('K7M2P'), `${label}: log lộ bí mật/thông điệp lỗi`)
    assert.equal(res.headers.get('cache-control'), 'no-store')
  }
})

test('M2: rpc ném ngoại lệ khi ghi nhật ký → cũng 503, không trả mã', async () => {
  const db = vaultDb()
  const h = harness((fn, args) => {
    if (fn === 'svc_record_code_view') throw new Error('mat ket noi')
    return db.rpcImpl(fn, args)
  }, { vaultKey: VAULT_KEY })
  await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  const res = await getCode(h)
  assert.equal(res.status, 503)
  assert.deepEqual(await body(res), { error: 'audit_unavailable' })
  assert.ok(h.logs.some((l) => l.includes('audit_write_failed') && l.includes('rpc_EXCEPTION')))
})

test('M2: lỗi nhật ký chỉ chặn việc XEM mã — tạo nhóm, đặt lại mã, kiểm quyền vẫn chạy và không gọi nhật ký', async () => {
  const db = vaultDb({ auditFails: { data: null, error: { code: 'XX000', message: 'audit down' } } })
  const h = vaultHarness(db)
  const created = await call('admin-create-group', h, post({ name: 'Lớp A' }, ADMIN_AUTH))
  assert.equal(created.status, 201)
  assert.equal(((await body(created)) as { stored: boolean }).stored, true)
  const reset = await call('admin-reset-group-code', h, post({ groupId: GROUP_ID }, ADMIN_AUTH))
  assert.equal(reset.status, 200)
  assert.equal(AUDIT_CALLS(h).length, 0, 'tạo/đặt lại mã không đi qua nhật ký xem mã')
  assert.equal((await getCode(h)).status, 503, 'xem mã bị chặn khi chưa ghi được nhật ký')
  assert.equal(await childLogin(h, ((await body(reset)) as { code: string }).code), 200, 'luồng đăng nhập của bé không bị ảnh hưởng bởi lỗi nhật ký')
})

test('M2: người KHÔNG phải admin / không JWT / JWT sai không bao giờ tạo được sự kiện xem mã (kể cả khi tự khai actor)', async () => {
  const db = vaultDb()
  const admin = vaultHarness(db)
  await call('admin-create-group', admin, post({ name: 'Lớp A' }, ADMIN_AUTH))
  const user = harness((fn, args) => (fn === 'svc_is_admin' ? ok(false) : db.rpcImpl(fn, args)), { vaultKey: VAULT_KEY })
  const attempts: [string, Harness, Record<string, string>][] = [
    ['người dùng thường', user, USER_AUTH],
    ['không JWT', vaultHarness(db), {}],
    ['JWT giả', vaultHarness(db), { authorization: 'Bearer jwt-gia-mao-khong-hop-le' }],
    ['phiên của bé', vaultHarness(db), { 'x-child-session': GOOD_TOKEN }],
  ]
  for (const [label, h, auth] of attempts) {
    const res = await call('admin-get-group-code', h, post({ groupId: GROUP_ID, userId: ADMIN_ID, user_id: ADMIN_ID, actor: ADMIN_ID, p_actor_user_id: ADMIN_ID }, auth))
    assert.ok([401, 403].includes(res.status), `${label}: ${res.status}`)
    assert.ok(!('code' in ((await body(res)) as object)), `${label}: có trường code`)
    assert.equal(AUDIT_CALLS(h).length, 0, `${label}: đã gọi ghi nhật ký`)
    assert.ok(!h.calls.some((c) => c.fn === 'svc_get_group_code_cipher'), `${label}: đã đọc bản mã`)
  }
  assert.equal(db.audit.length, 0, 'không có sự kiện giả mạo nào trong nhật ký')
})

test('M2: không ghi nhật ký khi KHÔNG có mã nào được trả (400, 404, nhóm cũ, thiếu khóa, bản mã hỏng)', async () => {
  const { db, h } = await groupWithCode()
  assert.equal((await getCode(h, ADMIN_AUTH, 'khong-phai-uuid')).status, 400)
  assert.equal((await getCode(h, ADMIN_AUTH, '22222222-2222-2222-2222-222222222222')).status, 404)
  db.groups.set(GROUP_ID, { hash: 'c'.repeat(64), cipher: null })
  assert.deepEqual(await body(await getCode(h)), { code: null, reason: 'not_stored' })
  const g = db.groups.get(GROUP_ID)!
  db.groups.set(GROUP_ID, { hash: g.hash, cipher: 'v1.' + 'A'.repeat(16) + '.' + 'B'.repeat(40) })
  assert.deepEqual(await body(await getCode(h)), { code: null, reason: 'unreadable' })
  assert.deepEqual(await body(await getCode(vaultHarness(db, { vaultKey: '' }))), { code: null, reason: 'vault_not_configured' })
  assert.equal(db.audit.length, 0)
  assert.equal(AUDIT_CALLS(h).length, 0)
})
