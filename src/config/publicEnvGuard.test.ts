import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findSecretLeaks } from './publicEnvGuard.ts'

const jwt = (payload: object) => {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`
}

test('cấu hình hợp lệ (URL + khóa anon) không bị coi là rò rỉ', () => {
  assert.deepEqual(
    findSecretLeaks({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }), VITE_DATA_SOURCE: 'supabase' }),
    [],
  )
  assert.deepEqual(findSecretLeaks({}), [])
})

test('khóa service_role / sb_secret_ nằm trong biến công khai bị bắt', () => {
  assert.equal(findSecretLeaks({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: jwt({ role: 'service_role' }) }).length, 1)
  assert.equal(findSecretLeaks({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_secret_abcdef' }).length, 1)
})

test('biến VITE_ có tên bí mật bị bắt dù giá trị là gì; biến không có tiền tố VITE_ thì bỏ qua', () => {
  for (const name of ['VITE_SUPABASE_SERVICE_ROLE_KEY', 'VITE_DB_PASSWORD', 'VITE_JWT_SECRET', 'VITE_API_SECRET']) {
    assert.equal(findSecretLeaks({ [name]: 'x' }).length, 1, name)
  }
  assert.deepEqual(findSecretLeaks({ SUPABASE_SERVICE_ROLE_KEY: 'x', DB_PASSWORD: 'y' }), [])
})

test('chuỗi kết nối database có mật khẩu bị bắt', () => {
  // dựng chuỗi lúc chạy để source không chứa literal giống một chuỗi kết nối thật
  const dsn = ['postgresql://postgres', 'matkhau'].join(':') + '@db.example.invalid:5432/postgres'
  assert.equal(findSecretLeaks({ VITE_SOMETHING: dsn }).length, 1)
  assert.deepEqual(findSecretLeaks({ VITE_SOMETHING: 'https://x.supabase.co' }), [])
})

test('thông báo không in lại giá trị bí mật', () => {
  const secret = jwt({ role: 'service_role' })
  const text = findSecretLeaks({ VITE_SUPABASE_URL: 'https://x.supabase.co', VITE_SUPABASE_ANON_KEY: secret }).join(' ')
  assert.ok(!text.includes(secret))
})
