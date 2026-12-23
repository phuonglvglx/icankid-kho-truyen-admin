import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readSupabaseConfig, resolveDataSource } from './supabaseConfig.ts'

const jwt = (payload: object) => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.chu-ky-gia`
}

test('thiếu URL hoặc khóa → báo chưa cấu hình', () => {
  for (const env of [{}, { VITE_SUPABASE_URL: 'https://x.supabase.co' }, { VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }) }, { VITE_SUPABASE_URL: '  ', VITE_SUPABASE_ANON_KEY: ' ' }]) {
    const result = readSupabaseConfig(env)
    assert.equal(result.ok, false)
    assert.equal(result.ok === false && result.kind, 'missing')
  }
})

test('URL không hợp lệ bị từ chối', () => {
  for (const url of ['không-phải-url', 'ftp://x.supabase.co', 'javascript:alert(1)']) {
    const result = readSupabaseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }) })
    assert.equal(result.ok === false && result.kind, 'invalid-url', url)
  }
})

test('khóa anon hợp lệ được chấp nhận và URL được chuẩn hóa', () => {
  const key = jwt({ role: 'anon', iss: 'supabase' })
  const result = readSupabaseConfig({ VITE_SUPABASE_URL: ' https://abc.supabase.co/// ', VITE_SUPABASE_ANON_KEY: key })
  assert.deepEqual(result, { ok: true, url: 'https://abc.supabase.co', anonKey: key })
})

test('khóa publishable mới (sb_publishable_…) được chấp nhận', () => {
  const result = readSupabaseConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_publishable_abc123' })
  assert.equal(result.ok, true)
})

test('KHÓA BÍ MẬT bị từ chối: service_role JWT và sb_secret_', () => {
  for (const key of [jwt({ role: 'service_role' }), 'sb_secret_abc123']) {
    const result = readSupabaseConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co', VITE_SUPABASE_ANON_KEY: key })
    assert.equal(result.ok, false)
    assert.equal(result.ok === false && result.kind, 'secret-key')
    // thông báo không được lặp lại giá trị khóa
    assert.ok(!(result.ok === false && result.problem.includes(key)))
  }
})

test('nguồn dữ liệu: mặc định an toàn (dev → local, production → supabase), cho phép chọn rõ ràng', () => {
  assert.equal(resolveDataSource({ DEV: true }), 'local')
  assert.equal(resolveDataSource({ DEV: false }), 'supabase')
  assert.equal(resolveDataSource({}), 'supabase')
  assert.equal(resolveDataSource({ DEV: true, VITE_DATA_SOURCE: 'supabase' }), 'supabase')
  assert.equal(resolveDataSource({ DEV: false, VITE_DATA_SOURCE: 'local' }), 'local')
  assert.equal(resolveDataSource({ DEV: true, VITE_DATA_SOURCE: 'bậy bạ' }), 'local')
  assert.equal(resolveDataSource({ DEV: false, VITE_DATA_SOURCE: 'bậy bạ' }), 'supabase')
})
