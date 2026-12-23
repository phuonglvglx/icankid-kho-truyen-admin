import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { responseToGroupCode, rowToAccessGroup, rowToGroupSession, toStoreProblem } from './accessGroupMapping.ts'

const row = {
  id: 'g1', name: 'Lớp Mầm', status: 'active', code_version: 3, story_access: 'selected', selected_story_count: 2,
  active_sessions: 7, last_session_at: null, code_updated_at: 'a', created_at: 'b', updated_at: 'c',
}

describe('accessGroupMapping', () => {
  it('đổi tên trường và giữ nguyên số liệu', () => {
    const g = rowToAccessGroup(row)
    assert.equal(g.codeVersion, 3)
    assert.equal(g.activeSessions, 7)
    assert.equal(g.selectedStoryCount, 2)
    assert.equal(g.storyAccess, 'selected')
    assert.equal(g.lastSessionAt, null)
  })
  it('trạng thái lạ được coi là đã khóa (an toàn)', () => {
    assert.equal(rowToAccessGroup({ ...row, status: 'weird' }).status, 'disabled')
  })
  it('kết quả không có trường nhạy cảm', () => {
    const keys = Object.keys(rowToAccessGroup(row)).concat(Object.keys(rowToGroupSession({ id: 's', created_at: 'a', last_seen_at: 'b', expires_at: 'c' })))
    for (const k of keys) assert.doesNotMatch(k, /hash|token|code$/i)
  })
})

describe('responseToGroupCode', () => {
  it('mã đúng định dạng → available, giữ nguyên đủ ký tự', () => {
    assert.deepEqual(responseToGroupCode({ code: 'K7M2P-X9QWE' }), { status: 'available', code: 'K7M2P-X9QWE' })
  })
  it('nhóm cũ / thiếu khóa → unavailable với đúng lý do', () => {
    assert.deepEqual(responseToGroupCode({ code: null, reason: 'not_stored' }), { status: 'unavailable', reason: 'not_stored' })
    assert.deepEqual(responseToGroupCode({ code: null, reason: 'vault_not_configured' }), { status: 'unavailable', reason: 'vault_not_configured' })
    assert.deepEqual(responseToGroupCode({ code: null, reason: 'vault_key_invalid' }), { status: 'unavailable', reason: 'vault_key_invalid' })
  })
  it('toStoreProblem chỉ nhận ba giá trị đã biết', () => {
    for (const v of ['not_configured', 'invalid_key', 'encrypt_failed'] as const) assert.equal(toStoreProblem(v), v)
    for (const v of [undefined, null, '', 'x', 'invalid', 1, {}]) assert.equal(toStoreProblem(v), undefined, String(v))
  })
  it('mã sai định dạng, lý do lạ hoặc rỗng → unreadable (không hiện "mã" lạ)', () => {
    for (const body of [{}, { code: null }, { code: '' }, { code: 'abc' }, { code: 'K7M2PX9QWE' }, { code: 'K7M2P-X9QWE ' }, { code: 123 }, { reason: 'x' }, { code: null, reason: 'unreadable' }]) {
      assert.deepEqual(responseToGroupCode(body), { status: 'unavailable', reason: 'unreadable' }, JSON.stringify(body))
    }
  })
})
