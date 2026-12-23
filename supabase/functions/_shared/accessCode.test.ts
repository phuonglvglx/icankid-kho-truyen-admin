import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CODE_ALPHABET,
  CODE_ENTROPY_BITS,
  CODE_LENGTH,
  formatAccessCode,
  generateAccessCode,
  isWellFormedAccessCode,
  normalizeAccessCode,
} from './accessCode.ts'

test('bảng ký tự không có ký tự dễ nhầm (0 O 1 I L) và đủ lớn', () => {
  for (const bad of '01OIL') assert.ok(!CODE_ALPHABET.includes(bad), `có ký tự dễ nhầm ${bad}`)
  assert.equal(new Set(CODE_ALPHABET).size, CODE_ALPHABET.length, 'ký tự trùng')
  assert.equal(CODE_ALPHABET.length, 31)
})

test('entropy của mã ≥ 49 bit', () => {
  assert.ok(CODE_ENTROPY_BITS >= 49, `chỉ ${CODE_ENTROPY_BITS.toFixed(1)} bit`)
})

test('mã sinh ra đúng độ dài, đúng bảng ký tự, và không trùng nhau', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 5000; i++) {
    const code = generateAccessCode()
    assert.equal(code.length, CODE_LENGTH)
    assert.ok([...code].every((c) => CODE_ALPHABET.includes(c)), code)
    seen.add(code)
  }
  assert.equal(seen.size, 5000, 'có mã trùng trong 5000 mã (không thể xảy ra nếu ngẫu nhiên đúng)')
})

test('phân bố ký tự đồng đều (không thiên lệch do phép chia dư)', () => {
  const counts = new Map<string, number>()
  const total = 20000
  for (let i = 0; i < total; i++) for (const c of generateAccessCode()) counts.set(c, (counts.get(c) ?? 0) + 1)
  const expected = (total * CODE_LENGTH) / CODE_ALPHABET.length
  for (const c of CODE_ALPHABET) {
    const n = counts.get(c) ?? 0
    assert.ok(Math.abs(n - expected) / expected < 0.06, `ký tự ${c} lệch: ${n} so với kỳ vọng ${expected.toFixed(0)}`)
  }
})

test('lấy mẫu từ chối: byte ≥ 248 bị bỏ, byte 0..247 ánh xạ đúng', () => {
  const queue = [255, 248, 249, 250, 251, 252, 253, 254, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  const code = generateAccessCode((n) => Uint8Array.from({ length: n }, () => queue.shift() ?? 0))
  assert.equal(code, CODE_ALPHABET.slice(0, CODE_LENGTH))
  // byte 247 là byte lớn nhất còn hợp lệ → ký tự cuối bảng
  const last = generateAccessCode(() => new Uint8Array(CODE_LENGTH * 2).fill(247))
  assert.equal(last, CODE_ALPHABET[30].repeat(CODE_LENGTH))
})

test('chuẩn hóa: chữ hoa, bỏ khoảng trắng, gạch nối và ký tự lạ', () => {
  assert.equal(normalizeAccessCode(' k7m2p-x9qwe '), 'K7M2PX9QWE')
  assert.equal(normalizeAccessCode('k7m2p x9qwe\n'), 'K7M2PX9QWE')
  assert.equal(formatAccessCode('K7M2PX9QWE'), 'K7M2P-X9QWE')
})

test('nhận diện mã đúng định dạng', () => {
  assert.equal(isWellFormedAccessCode(generateAccessCode()), true)
  for (const bad of ['', 'ABC', 'K7M2PX9QW', 'K7M2PX9QWEE', 'K7M2PX9QW0', 'K7M2PX9QWI', 'k7m2px9qwe']) {
    assert.equal(isWellFormedAccessCode(bad), false, bad)
  }
})
