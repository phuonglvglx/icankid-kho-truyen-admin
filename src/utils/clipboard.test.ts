import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { copyText } from './clipboard.ts'

describe('copyText', () => {
  it('dùng Clipboard API khi có', async () => {
    const written: string[] = []
    assert.equal(await copyText('K7M2P-X9QWE', { clipboard: { writeText: async (t) => void written.push(t) }, legacyCopy: () => assert.fail('không được dùng đường dự phòng') }), true)
    assert.deepEqual(written, ['K7M2P-X9QWE'])
  })
  it('Clipboard API bị chặn → dùng đường dự phòng; dự phòng thành công thì true', async () => {
    let legacy = ''
    const ok = await copyText('ABCDE-FGHJK', { clipboard: { writeText: async () => Promise.reject(new Error('NotAllowedError')) }, legacyCopy: (t) => ((legacy = t), true) })
    assert.equal(ok, true)
    assert.equal(legacy, 'ABCDE-FGHJK')
  })
  it('không có Clipboard API → dự phòng', async () => {
    assert.equal(await copyText('x', { clipboard: null, legacyCopy: () => true }), true)
  })
  it('cả hai thất bại (hoặc dự phòng ném lỗi / không có) → false, không ném lỗi', async () => {
    assert.equal(await copyText('x', { clipboard: { writeText: async () => Promise.reject(new Error('no')) }, legacyCopy: () => false }), false)
    assert.equal(await copyText('x', { clipboard: null, legacyCopy: () => { throw new Error('boom') } }), false)
    assert.equal(await copyText('x', { clipboard: null }), false)
    assert.equal(await copyText('x', {}), false)
  })
})
