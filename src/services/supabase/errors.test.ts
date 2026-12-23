import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AuthorizationError, InvalidStateError, NotFoundError, StorageError } from '../errors.ts'
import { isAuthFailure, mapSupabaseError } from './errors.ts'

test('mã lỗi do hàm SQL phát ra được đổi đúng loại', () => {
  assert.ok(mapSupabaseError({ code: 'P0002', message: 'Không tìm thấy truyện này.' }) instanceof NotFoundError)
  const invalid = mapSupabaseError({ code: 'P0001', message: 'Không thể xuất bản: truyện chưa có nội dung.' })
  assert.ok(invalid instanceof InvalidStateError)
  assert.equal(invalid.message, 'Không thể xuất bản: truyện chưa có nội dung.')
  assert.ok(mapSupabaseError({ code: '42501', message: 'permission denied for table stories' }) instanceof AuthorizationError)
})

test('lỗi 401/403 và JWT hết hạn là lỗi quyền, không lộ chi tiết kỹ thuật', () => {
  for (const e of [{ status: 401 }, { status: 403 }, { code: 'PGRST301', message: 'JWT expired' }, { message: 'JWT expired' }]) {
    const err = mapSupabaseError(e)
    assert.ok(err instanceof AuthorizationError, JSON.stringify(e))
    assert.ok(!/stories|PGRST|permission denied/i.test(err.message))
    assert.equal(isAuthFailure(e), true)
  }
})

test('lỗi mạng được nhận diện, không bị nhầm là lỗi quyền', () => {
  const err = mapSupabaseError({ message: 'TypeError: Failed to fetch' })
  assert.ok(err instanceof StorageError)
  assert.match(err.message, /Không kết nối được máy chủ/)
  assert.equal(isAuthFailure({ message: 'Failed to fetch' }), false)
})

test('lỗi ràng buộc dữ liệu và lỗi lạ có thông báo dễ hiểu', () => {
  assert.match(mapSupabaseError({ code: '23514' }).message, /Dữ liệu không hợp lệ/)
  assert.match(mapSupabaseError({ code: '23505' }).message, /trùng/)
  assert.match(mapSupabaseError({ message: 'boom' }, 'Không lưu được.').message, /Không lưu được\. \(boom\)/)
})
