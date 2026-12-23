import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mapAuthError } from './adminAuthErrors.ts'

test('sai email hoặc mật khẩu → CÙNG một thông báo, không lộ email nào tồn tại', () => {
  const a = mapAuthError({ status: 400, code: 'invalid_credentials', message: 'Invalid login credentials' })
  const b = mapAuthError({ status: 400, message: 'Invalid login credentials' })
  assert.equal(a, 'Email hoặc mật khẩu không đúng.')
  assert.equal(a, b)
  assert.ok(!/email.*không tồn tại|user not found/i.test(a))
})

test('các lỗi khác có thông báo riêng, dễ hiểu', () => {
  assert.match(mapAuthError({ status: 400, code: 'email_not_confirmed' }), /chưa được xác nhận/)
  assert.match(mapAuthError({ status: 429, code: 'over_request_rate_limit' }), /quá nhiều lần/)
  assert.match(mapAuthError({ name: 'AuthRetryableFetchError', status: 0, message: 'Failed to fetch' }), /Không kết nối được máy chủ/)
  assert.match(mapAuthError({ status: 503 }), /Máy chủ đang gặp sự cố/)
  assert.match(mapAuthError({ status: 400, message: 'gì đó lạ' }), /Đăng nhập không thành công/)
})

test('thông báo lỗi không chứa chi tiết kỹ thuật của máy chủ', () => {
  const text = mapAuthError({ status: 500, message: 'duplicate key value violates unique constraint "users_pkey"' })
  assert.ok(!/duplicate|constraint|users_pkey/.test(text))
})
