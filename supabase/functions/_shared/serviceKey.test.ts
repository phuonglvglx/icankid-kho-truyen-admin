import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveServiceKey, validateServiceKey } from './serviceKey.ts'

const b64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const jwt = (payload: Record<string, unknown>) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url(payload)}.chu-ky-gia-lap`
const SERVICE_JWT = jwt({ role: 'service_role', iss: 'supabase' })
const ANON_JWT = jwt({ role: 'anon', iss: 'supabase' })
const SB_SECRET = 'sb_secret_' + 'a'.repeat(30)
const env = (vars: Record<string, string>) => (name: string) => vars[name]

test('validateServiceKey: chấp nhận khóa service_role (JWT) và sb_secret_; từ chối anon, publishable, rác', () => {
  assert.equal(validateServiceKey(SERVICE_JWT), null)
  assert.equal(validateServiceKey(SB_SECRET), null)
  assert.equal(validateServiceKey(ANON_JWT), 'service_key_wrong_role')
  assert.equal(validateServiceKey('sb_publishable_' + 'a'.repeat(30)), 'service_key_is_publishable')
  assert.equal(validateServiceKey('sb_secret_ngan'), 'service_key_malformed')
  assert.equal(validateServiceKey('khong-phai-khoa'), 'service_key_unrecognized_format')
  assert.equal(validateServiceKey('a.b.c'), 'service_key_unrecognized_format')
  assert.equal(validateServiceKey(jwt({ sub: 'khong-co-role' })), 'service_key_unrecognized_format')
})

test('chỉ có SUPABASE_SERVICE_ROLE_KEY → dùng khóa đó và báo đúng TÊN biến', () => {
  assert.deepEqual(resolveServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT })), { ok: true, key: SERVICE_JWT, source: 'SUPABASE_SERVICE_ROLE_KEY' })
})

test('ICANKID_SERVICE_KEY được ưu tiên khi hợp lệ', () => {
  const result = resolveServiceKey(env({ ICANKID_SERVICE_KEY: SB_SECRET, SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT }))
  assert.deepEqual(result, { ok: true, key: SB_SECRET, source: 'ICANKID_SERVICE_KEY' })
})

test('chuỗi RỖNG / toàn khoảng trắng coi như chưa đặt: quay sang biến còn lại (không dùng khóa rỗng)', () => {
  for (const empty of ['', '   ', '\n']) {
    const result = resolveServiceKey(env({ ICANKID_SERVICE_KEY: empty, SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT }))
    assert.deepEqual(result, { ok: true, key: SERVICE_JWT, source: 'SUPABASE_SERVICE_ROLE_KEY' }, JSON.stringify(empty))
  }
})

test('không có khóa nào (hoặc toàn rỗng) → lỗi cấu hình, không tạo client với khóa rỗng', () => {
  assert.deepEqual(resolveServiceKey(env({})), { ok: false, problem: 'service_key_missing' })
  assert.deepEqual(resolveServiceKey(env({ ICANKID_SERVICE_KEY: '', SUPABASE_SERVICE_ROLE_KEY: '  ' })), { ok: false, problem: 'service_key_missing' })
})

test('ICANKID_SERVICE_KEY đã đặt nhưng sai → BÁO LỖI, không âm thầm dùng khóa khác', () => {
  const result = resolveServiceKey(env({ ICANKID_SERVICE_KEY: ANON_JWT, SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT }))
  assert.deepEqual(result, { ok: false, problem: 'service_key_wrong_role:ICANKID_SERVICE_KEY' })
})

test('khóa anon/publishable đặt nhầm vào biến service → bị từ chối', () => {
  assert.equal(resolveServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: ANON_JWT })).ok, false)
  assert.equal(resolveServiceKey(env({ ICANKID_SERVICE_KEY: 'sb_publishable_' + 'a'.repeat(30) })).ok, false)
})

test('thông báo lỗi KHÔNG chứa giá trị khóa', () => {
  const secrets = [ANON_JWT, 'sb_secret_ngan', 'khoa-bi-mat-gia-lap-0123456789']
  for (const value of secrets) {
    const result = resolveServiceKey(env({ ICANKID_SERVICE_KEY: value }))
    assert.equal(result.ok, false)
    assert.ok(!JSON.stringify(result).includes(value), 'giá trị khóa lọt vào kết quả lỗi')
  }
})

test('giá trị có khoảng trắng hai đầu được cắt trước khi dùng', () => {
  const result = resolveServiceKey(env({ SUPABASE_SERVICE_ROLE_KEY: `  ${SERVICE_JWT}\n` }))
  assert.deepEqual(result, { ok: true, key: SERVICE_JWT, source: 'SUPABASE_SERVICE_ROLE_KEY' })
})
