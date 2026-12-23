import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { decryptCode, encryptCode, isWeakKey, MAX_WEAK_PERIOD, MIN_DISTINCT_KEY_BYTES, validateVaultKey, VAULT_FORMAT, type VaultKeyProblem } from './codeVault.ts'

const key = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const otherKey = Uint8Array.from({ length: 32 }, (_, i) => 200 - i)
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)
const fixedRandom = (byte: number) => (length: number) => new Uint8Array(length).fill(byte)

test('mã hóa rồi giải mã đúng; bản mã đúng định dạng và KHÔNG chứa mã gốc', async () => {
  const cipher = await encryptCode(key, 'K7M2PX9QWE', HASH_A)
  assert.match(cipher, VAULT_FORMAT)
  assert.ok(!cipher.includes('K7M2PX9QWE'))
  assert.equal(await decryptCode(key, cipher, HASH_A), 'K7M2PX9QWE')
})

test('mỗi lần mã hóa dùng IV mới: cùng mã + cùng khóa cho bản mã khác nhau, đều giải được', async () => {
  const a = await encryptCode(key, 'K7M2PX9QWE', HASH_A)
  const b = await encryptCode(key, 'K7M2PX9QWE', HASH_A)
  assert.notEqual(a, b)
  assert.equal(await decryptCode(key, b, HASH_A), 'K7M2PX9QWE')
  // IV lấy từ nguồn ngẫu nhiên được tiêm vào (kiểm thử được, không cố định trong mã)
  assert.equal(await encryptCode(key, 'K7M2PX9QWE', HASH_A, fixedRandom(7)), await encryptCode(key, 'K7M2PX9QWE', HASH_A, fixedRandom(7)))
})

test('sai khóa, sai AAD (hash khác), bị sửa hoặc sai định dạng → null (không ném lỗi, không phân biệt nguyên nhân)', async () => {
  const cipher = await encryptCode(key, 'K7M2PX9QWE', HASH_A)
  assert.equal(await decryptCode(otherKey, cipher, HASH_A), null, 'sai khóa')
  assert.equal(await decryptCode(key, cipher, HASH_B), null, 'bản mã bị chép sang nhóm/hash khác')
  const [v, iv, body] = cipher.split('.')
  const flipped = `${v}.${iv}.${body.slice(0, -2)}${body.endsWith('AA') ? 'BB' : 'AA'}`
  assert.equal(await decryptCode(key, flipped, HASH_A), null, 'bị sửa')
  for (const bad of ['', 'abc', 'v2.' + iv + '.' + body, `v1.${iv}`, `v1.${iv}.`, `v1.!!!.${body}`, `v1.${'A'.repeat(16)}.${'A'.repeat(21)}`]) {
    assert.equal(await decryptCode(key, bad, HASH_A), null, JSON.stringify(bad))
  }
})

// ───────────────────────── validateVaultKey (M1) ─────────────────────────
const GOOD_KEY = 'a/je2V6q9efqzbv+QqPtaHWqQ9FaeU4zQVSyurdXQQE=' // 32 byte ngẫu nhiên, base64 chuẩn có padding (đúng dạng `openssl rand -base64 32`)
const PEPPER = 'pepper-thu-nghiem-dai-hon-32-ky-tu-0123456789'
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const reasonOf = (secret: string | null | undefined, pepper = PEPPER): VaultKeyProblem | 'ok' => {
  const result = validateVaultKey(secret, pepper)
  return result.ok ? 'ok' : result.reason
}

test('M1: khóa hợp lệ (base64 chuẩn, 32 byte, đủ ngẫu nhiên, khác pepper) được chấp nhận và giải ra đúng byte', () => {
  const result = validateVaultKey(GOOD_KEY, PEPPER)
  assert.equal(result.ok, true)
  assert.deepEqual(result.ok && result.key, new Uint8Array(Buffer.from(GOOD_KEY, 'base64')))
  assert.equal(result.ok && result.key.length, 32)
})

test('M1: 5.000 khóa ngẫu nhiên thật (cùng nguồn với `openssl rand -base64 32`) KHÔNG bao giờ bị từ chối nhầm', () => {
  for (let i = 0; i < 5000; i++) {
    const secret = b64(new Uint8Array(randomBytes(32)))
    assert.equal(secret.length, 44)
    assert.equal(reasonOf(secret), 'ok', secret.length ? 'khóa ngẫu nhiên bị từ chối' : '')
  }
})

test('M1: thiếu khóa → missing', () => {
  for (const secret of [undefined, null, '']) assert.equal(reasonOf(secret), 'missing', String(secret))
})

test('M1: sai định dạng → format (khoảng trắng, base64url, thiếu/sai padding, ký tự lạ, không chuẩn tắc)', () => {
  const urlSafe = (k: string) => k.replace(/\+/g, '-').replace(/\//g, '_')
  const bodyOf = GOOD_KEY.slice(0, -1) // 43 ký tự, không padding
  assert.ok(GOOD_KEY.includes('+') && GOOD_KEY.includes('/'), 'khóa thử phải có + và / để phân biệt được base64url')
  const cases: Record<string, string> = {
    'khoảng trắng đầu': ` ${GOOD_KEY}`,
    'khoảng trắng cuối': `${GOOD_KEY} `,
    'xuống dòng cuối': `${GOOD_KEY}\n`,
    'chỉ khoảng trắng': '   ',
    'chỉ xuống dòng': '\n',
    'base64url (- và _)': urlSafe(GOOD_KEY),
    'base64url không padding': urlSafe(bodyOf),
    'thiếu padding': bodyOf,
    'thừa một dấu =': `${GOOD_KEY}=`,
    'padding sai (==)': `${bodyOf}==`,
    'dấu = ở giữa': `${GOOD_KEY.slice(0, 10)}=${GOOD_KEY.slice(11)}`,
    'ký tự không hợp lệ': `${GOOD_KEY.slice(0, 10)}!${GOOD_KEY.slice(11)}`,
    'khoảng trắng ở giữa': `${GOOD_KEY.slice(0, 10)} ${GOOD_KEY.slice(11)}`,
    'có tiền tố': `base64:${GOOD_KEY}`,
    'có ngoặc kép': `"${GOOD_KEY}"`,
    'chuỗi tùy ý': 'khoa-sai',
  }
  for (const [label, secret] of Object.entries(cases)) assert.equal(reasonOf(secret), 'format', label)
})

test('M1: base64 KHÔNG chuẩn tắc (bit thừa ở ký tự cuối khác 0) bị loại dù atob vẫn giải được', () => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const head = GOOD_KEY.slice(0, 42)
  const sloppy = [...alphabet].map((c) => `${head}${c}=`).filter((secret) => secret !== GOOD_KEY && b64(Uint8Array.from(atob(secret), (ch) => ch.charCodeAt(0))) !== secret)
  assert.ok(sloppy.length >= 10, 'phải dựng được các biến thể không chuẩn tắc')
  for (const secret of sloppy) {
    assert.doesNotThrow(() => atob(secret), 'atob phải vẫn giải được (đó là lý do cần kiểm canonical)')
    assert.equal(reasonOf(secret), 'format', secret)
  }
})

test('M1: sai độ dài (base64 chuẩn, ngẫu nhiên, nhưng không phải 32 byte) → length', () => {
  for (const n of [1, 8, 16, 24, 31, 33, 48, 64]) assert.equal(reasonOf(b64(new Uint8Array(randomBytes(n)))), 'length', `${n} byte`)
  // lỗi hay gặp: dán khóa dạng hex 64 ký tự — thực ra là chuỗi base64 hợp lệ nhưng giải ra 48 byte
  assert.equal(reasonOf('ab'.repeat(32)), 'length')
})

test('M1: khóa yếu → weak (toàn một byte, cấp số cộng, lặp chu kỳ, ít giá trị, mật khẩu ASCII)', () => {
  const bytes = (f: (i: number) => number) => Uint8Array.from({ length: 32 }, (_, i) => f(i) & 255)
  const patterns: Record<string, Uint8Array> = {
    'toàn 0': bytes(() => 0),
    'toàn 0xFF': bytes(() => 255),
    'toàn một byte bất kỳ (0x7B)': bytes(() => 0x7b),
    'đếm 0..31': bytes((i) => i),
    'đếm 1..32': bytes((i) => i + 1),
    'đếm ngược': bytes((i) => 255 - i),
    'cấp số cộng bước 7': bytes((i) => 3 + 7 * i),
    'lặp chu kỳ 2': bytes((i) => [0x13, 0xc4][i % 2]),
    'lặp chu kỳ 4': bytes((i) => [0xde, 0xad, 0xbe, 0xef][i % 4]),
    'lặp chu kỳ 8': bytes((i) => [0x91, 0x02, 0xf3, 0x44, 0xa5, 0x16, 0xd7, 0x68][i % 8]),
    'lặp chu kỳ 16': bytes((i) => [0x91, 0x02, 0xf3, 0x44, 0xa5, 0x16, 0xd7, 0x68, 0x19, 0xaa, 0x3b, 0xcc, 0x5d, 0xee, 0x7f, 0x80][i % 16]),
    'chỉ 5 giá trị khác nhau (không tuần hoàn)': bytes((i) => [0x10, 0x90, 0x55, 0xe1, 0x3c, 0x90, 0x55, 0x10, 0xe1][(i * i + i) % 9] ^ (i % 3 === 0 ? 0 : 0)),
    'mật khẩu ASCII 32 ký tự': new TextEncoder().encode('Correct-Horse-Battery-Staple-42!'),
    'ASCII "abc…"': new TextEncoder().encode('abcdefghijklmnopqrstuvwxyz012345'),
  }
  for (const [label, key] of Object.entries(patterns)) {
    assert.equal(key.length, 32, label)
    assert.equal(isWeakKey(key), true, `isWeakKey: ${label}`)
    assert.equal(reasonOf(b64(key)), 'weak', label)
  }
  assert.equal(MIN_DISTINCT_KEY_BYTES, 12)
  assert.equal(isWeakKey(new Uint8Array(Buffer.from(GOOD_KEY, 'base64'))), false)
})

/** n byte ngẫu nhiên ĐỀU KHÁC NHAU (để chứng minh luật chu kỳ hoạt động độc lập với luật "ít giá trị khác nhau"). */
const distinctBytes = (n: number): Uint8Array => {
  const pool = Array.from({ length: 256 }, (_, i) => i)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = randomBytes(2).readUInt16BE() % (i + 1)
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  return Uint8Array.from(pool.slice(0, n))
}

test('L1: MỌI chu kỳ lặp 1–16 byte đều bị coi là yếu (kể cả 12–15 với ≥ 12 giá trị khác nhau, trước đây lọt qua)', () => {
  assert.equal(MAX_WEAK_PERIOD, 16)
  for (let period = 1; period <= 16; period++) {
    for (let trial = 0; trial < 50; trial++) {
      const base = distinctBytes(period)
      const key = Uint8Array.from({ length: 32 }, (_, i) => base[i % period])
      if (period >= MIN_DISTINCT_KEY_BYTES) assert.ok(new Set(key).size >= MIN_DISTINCT_KEY_BYTES, `chu kỳ ${period}: phải có ≥ 12 giá trị khác nhau để thử đúng luật chu kỳ`)
      assert.equal(isWeakKey(key), true, `chu kỳ ${period}`)
      assert.equal(reasonOf(b64(key)), 'weak', `chu kỳ ${period}`)
    }
  }
})

test('L1: một NỬA khóa toàn cùng một byte (nửa sau hoặc nửa trước) → weak; nửa còn lại ngẫu nhiên', () => {
  for (const fill of [0x00, 0xff, 0x41, 0x7b, 0x80]) {
    const back = Uint8Array.from({ length: 32 }, () => fill)
    new Uint8Array(randomBytes(16)).forEach((b, i) => (back[i] = b))
    const front = Uint8Array.from({ length: 32 }, () => fill)
    new Uint8Array(randomBytes(16)).forEach((b, i) => (front[16 + i] = b))
    assert.equal(isWeakKey(back), true, `nửa sau toàn 0x${fill.toString(16)}`)
    assert.equal(isWeakKey(front), true, `nửa trước toàn 0x${fill.toString(16)}`)
    assert.equal(reasonOf(b64(back)), 'weak', `nửa sau 0x${fill.toString(16)}`)
    assert.equal(reasonOf(b64(front)), 'weak', `nửa trước 0x${fill.toString(16)}`)
  }
})

test('L1: không từ chối nhầm — khóa ngẫu nhiên thật, và khóa chỉ có MỘT phần ngắn trùng ngẫu nhiên (ví dụ 3 byte cuối bằng nhau)', () => {
  for (let i = 0; i < 5000; i++) assert.equal(isWeakKey(new Uint8Array(randomBytes(32))), false)
  const key = new Uint8Array(randomBytes(32))
  key[29] = key[30] = key[31] = 0
  if (new Set(key).size >= MIN_DISTINCT_KEY_BYTES) assert.equal(isWeakKey(key), false, 'chỉ vài byte cuối trùng nhau không làm khóa bị coi là yếu')
  // khóa mẫu cố định dùng trong test handler cũng không yếu
  assert.equal(isWeakKey(new Uint8Array(Buffer.from(GOOD_KEY, 'base64'))), false)
})

test('M1: khóa trùng CODE_PEPPER → same_as_pepper (kể cả pepper có khoảng trắng thừa); khóa khác pepper thì được', () => {
  assert.equal(reasonOf(GOOD_KEY, GOOD_KEY), 'same_as_pepper')
  assert.equal(reasonOf(GOOD_KEY, `${GOOD_KEY}\n`), 'same_as_pepper')
  assert.equal(reasonOf(GOOD_KEY, `  ${GOOD_KEY}  `), 'same_as_pepper')
  assert.equal(reasonOf(GOOD_KEY, b64(new Uint8Array(randomBytes(32)))), 'ok')
  assert.equal(reasonOf(GOOD_KEY, ''), 'ok', 'pepper rỗng không làm hỏng việc kiểm tra')
})

test('M1: kết quả lỗi KHÔNG bao giờ chứa giá trị khóa (chỉ mã lý do), kể cả khi khóa bị từ chối', () => {
  const secrets = [GOOD_KEY, ` ${GOOD_KEY}`, GOOD_KEY.slice(0, -1), b64(new Uint8Array(randomBytes(16))), b64(new Uint8Array(32)), 'khoa-bi-mat-cuc-ky-quan-trong-0123456789']
  for (const secret of secrets) {
    for (const pepper of [PEPPER, secret]) {
      const text = JSON.stringify(validateVaultKey(secret, pepper))
      if (!text.includes('"key"')) assert.ok(!text.includes(secret.trim() || '\u0000'), `kết quả lộ giá trị khóa: ${text}`)
    }
  }
  for (const reason of ['missing', 'format', 'length', 'weak', 'same_as_pepper'] as VaultKeyProblem[]) assert.match(reason, /^[a-z_]+$/)
})

test('M1: định dạng bản mã KHÔNG đổi — vector cố định (khóa 1..32, IV 0x07×12, AAD = hash "a"×64) vẫn giải ra đúng mã; mã hóa cùng đầu vào ra ĐÚNG chuỗi đã lưu', async () => {
  const legacyKey = Uint8Array.from({ length: 32 }, (_, i) => i + 1) // chỉ là byte thô cho decryptCode; KHÔNG đi qua validateVaultKey
  const GOLDEN = 'v1.BwcHBwcHBwcHBwcH.ofRkYTuzTbkBMMcUu7FiD8EwM6fWPrp9h4Q'
  assert.equal(await decryptCode(legacyKey, GOLDEN, HASH_A), 'K7M2PX9QWE')
  assert.equal(await encryptCode(legacyKey, 'K7M2PX9QWE', HASH_A, fixedRandom(7)), GOLDEN, 'định dạng/AAD/thuật toán bị đổi: mã đã lưu sẽ không giải được')
  assert.match(GOLDEN, VAULT_FORMAT)
})
