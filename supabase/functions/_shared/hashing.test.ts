import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { generateSessionToken, hashCode, hashIp, hashToken, hmacHex, isWellFormedToken } from './hashing.ts'

const PEPPER = 'pepper-thu-nghiem-dai-hon-32-ky-tu-0123456789'

test('HMAC khớp cài đặt tham chiếu của Node (HMAC-SHA256, hex 64 ký tự)', async () => {
  const expected = createHmac('sha256', PEPPER).update('icankid:code:v1:K7M2PX9QWE').digest('hex')
  const actual = await hashCode(PEPPER, 'K7M2PX9QWE')
  assert.equal(actual, expected)
  assert.match(actual, /^[0-9a-f]{64}$/)
})

test('cùng đầu vào + pepper → cùng hash; đổi pepper → hash khác (không có pepper thì không kiểm tra được mã)', async () => {
  assert.equal(await hashCode(PEPPER, 'ABC'), await hashCode(PEPPER, 'ABC'))
  assert.notEqual(await hashCode(PEPPER, 'ABC'), await hashCode(PEPPER + 'x', 'ABC'))
})

test('tách miền: mã, token và nguồn truy cập có cùng giá trị vẫn cho hash khác nhau', async () => {
  const values = [await hashCode(PEPPER, 'X'), await hashToken(PEPPER, 'X'), await hashIp(PEPPER, 'X')]
  assert.equal(new Set(values).size, 3)
  assert.notEqual(await hmacHex(PEPPER, 'code', 'X'), await hmacHex(PEPPER, 'token', 'X'))
})

test('token phiên: 43 ký tự base64url, không trùng, đúng định dạng', () => {
  const tokens = new Set<string>()
  for (let i = 0; i < 2000; i++) {
    const token = generateSessionToken()
    assert.equal(token.length, 43)
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(isWellFormedToken(token), true)
    tokens.add(token)
  }
  assert.equal(tokens.size, 2000)
})

test('token dùng đúng 32 byte ngẫu nhiên (256 bit)', () => {
  let requested = 0
  generateSessionToken((n) => {
    requested = n
    return new Uint8Array(n)
  })
  assert.equal(requested, 32)
})

test('từ chối token sai định dạng', () => {
  for (const bad of ['', 'abc', 'x'.repeat(42), 'x'.repeat(44), `${'x'.repeat(42)}!`, `${'x'.repeat(42)} `]) {
    assert.equal(isWellFormedToken(bad), false, JSON.stringify(bad))
  }
})
