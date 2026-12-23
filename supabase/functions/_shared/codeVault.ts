import { secureRandomBytes, type RandomBytes } from './accessCode.ts'

/**
 * "Két mã": lưu mã truy cập nhóm dưới dạng ĐÃ MÃ HÓA để admin xem lại được. Thuần (Web Crypto, không phụ thuộc Deno) nên kiểm thử được bằng node:test.
 *
 *  - AES-256-GCM, khóa 32 byte CHỈ nằm trong Edge Function Secrets (CODE_VAULT_KEY); không bao giờ đi vào database, frontend hay log.
 *  - IV 12 byte ngẫu nhiên mới cho MỖI lần mã hóa (không bao giờ dùng lại với cùng khóa).
 *  - AAD (dữ liệu xác thực kèm theo) = `code_hash` hiện hành của nhóm: bản mã bị gắn với đúng hash đang lưu. Chép bản mã sang nhóm khác, hoặc để lại bản mã
 *    cũ sau khi đổi hash, đều giải mã thất bại (và handlers.ts còn kiểm HMAC(mã đã giải) == code_hash trước khi trả về).
 *  - Định dạng lưu: `v1.<iv base64url>.<bản mã + thẻ xác thực base64url>`. Tiền tố phiên bản để sau này đổi thuật toán/khóa (xoay khóa) mà không đoán mò.
 *    Định dạng này KHÔNG đổi khi siết kiểm tra khóa (validateVaultKey): có test vector cố định để bản mã đã lưu vẫn giải được.
 *  - Đăng nhập của bé KHÔNG dùng két này: vẫn chỉ so HMAC-SHA256 với `code_hash`.
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()
export const VAULT_KEY_BYTES = 32
const IV_BYTES = 12
export const VAULT_FORMAT = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,200}$/

const toB64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

function fromB64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null
  try {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(text.length / 4) * 4, '=')
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0))
  } catch {
    return null
  }
}

/** Vì sao một giá trị CODE_VAULT_KEY bị từ chối. Chỉ là MÃ vấn đề (không chứa giá trị khóa) nên ghi log được. */
export type VaultKeyProblem = 'missing' | 'format' | 'length' | 'weak' | 'same_as_pepper'
export type VaultKeyResult = { ok: true; key: Uint8Array } | { ok: false; reason: VaultKeyProblem }

/** Base64 chuẩn CÓ padding (alphabet A–Z a–z 0–9 + /), độ dài bội số của 4; chưa kiểm tính chuẩn tắc (xem canonical bên dưới). */
const STANDARD_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const toStdB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
/** Số giá trị byte khác nhau tối thiểu của khóa 32 byte ngẫu nhiên thật (kỳ vọng ~30; ít hơn 12 có xác suất < 10^-20). */
export const MIN_DISTINCT_KEY_BYTES = 12
/** Chu kỳ lặp lớn nhất (byte) bị coi là yếu; mọi chu kỳ từ 1 đến giá trị này đều được kiểm. */
export const MAX_WEAK_PERIOD = 16

/**
 * Bộ lọc HEURISTIC loại các khóa "rõ ràng" sai (gõ tay, ghép tay, lặp, đệm). Nó KHÔNG chứng minh khóa đủ entropy: khóa qua được bộ lọc vẫn có thể yếu
 * theo cách khác; nguồn đáng tin duy nhất là sinh bằng CSPRNG (`openssl rand -base64 32`). Loại: ít hơn MIN_DISTINCT_KEY_BYTES giá trị byte khác nhau
 * (gồm toàn một byte như toàn 0 / toàn 0xFF); cấp số cộng (0,1,2… / 1,3,5…); lặp tuần hoàn với MỌI chu kỳ 1–16 byte (không chỉ ước của 32);
 * một NỬA khóa (nửa trước hoặc nửa sau, 16 byte) toàn cùng một byte (khóa 128 bit ghép đệm); hoặc toàn ký tự ASCII in được (mật khẩu gõ tay rồi base64).
 * Khóa ngẫu nhiên 32 byte thật rơi vào các nhóm này với xác suất không đáng kể (lớn nhất ~10^-14, nhóm ASCII), nên `openssl rand -base64 32` không bị từ chối nhầm.
 */
export function isWeakKey(bytes: Uint8Array): boolean {
  if (new Set(bytes).size < MIN_DISTINCT_KEY_BYTES) return true
  const step = (bytes[1] - bytes[0] + 256) % 256
  if (bytes.every((b, i) => i === 0 || (b - bytes[i - 1] + 256) % 256 === step)) return true
  for (let period = 1; period <= MAX_WEAK_PERIOD; period++) if (bytes.every((b, i) => b === bytes[i % period])) return true
  const half = bytes.length >> 1
  const constant = (from: number, to: number) => bytes.subarray(from, to).every((b) => b === bytes[from])
  if (constant(half, bytes.length) || constant(0, half)) return true
  return bytes.every((b) => b >= 0x20 && b <= 0x7e)
}

/**
 * Kiểm tra NGHIÊM NGẶT khóa két mã. Chỉ nhận đúng đầu ra dạng `openssl rand -base64 32` (44 ký tự, base64 CHUẨN có padding):
 *  - không cắt khoảng trắng/xuống dòng, không nhận base64url, thiếu hoặc sai padding, ký tự lạ;
 *  - tính chuẩn tắc: giải mã rồi mã hóa lại phải ra CHÍNH XÁC chuỗi đầu vào (loại bit thừa ở ký tự cuối);
 *  - đúng 32 byte; không rơi vào bộ lọc heuristic isWeakKey (không chứng minh được entropy); không trùng CODE_PEPPER (khóa HMAC và khóa AES phải độc lập).
 * Không ném lỗi và không bao giờ đưa giá trị khóa vào kết quả lỗi.
 */
export function validateVaultKey(secret: string | undefined | null, pepper: string): VaultKeyResult {
  if (secret === undefined || secret === null || secret === '') return { ok: false, reason: 'missing' }
  if (!STANDARD_BASE64.test(secret)) return { ok: false, reason: 'format' }
  let bytes: Uint8Array
  try {
    bytes = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0))
  } catch {
    return { ok: false, reason: 'format' }
  }
  if (toStdB64(bytes) !== secret) return { ok: false, reason: 'format' }
  if (bytes.length !== VAULT_KEY_BYTES) return { ok: false, reason: 'length' }
  if (isWeakKey(bytes)) return { ok: false, reason: 'weak' }
  if (secret === pepper || secret === pepper.trim()) return { ok: false, reason: 'same_as_pepper' }
  return { ok: true, key: bytes }
}

const importKey = (key: Uint8Array, usage: KeyUsage) => crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, [usage])
const aadOf = (codeHash: string) => encoder.encode(`icankid:code-vault:v1:${codeHash}`)

/** Mã hóa mã đã chuẩn hóa. `codeHash` là HMAC (hex) của chính mã này — dùng làm AAD. */
export async function encryptCode(key: Uint8Array, normalizedCode: string, codeHash: string, random: RandomBytes = secureRandomBytes): Promise<string> {
  const iv = random(IV_BYTES)
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aadOf(codeHash) as BufferSource },
    await importKey(key, 'encrypt'),
    encoder.encode(normalizedCode),
  )
  return `v1.${toB64Url(iv)}.${toB64Url(new Uint8Array(sealed))}`
}

/** Giải mã; mọi lỗi (sai định dạng, sai khóa, sai AAD, bị sửa) đều trả null — không phân biệt nguyên nhân cho bên gọi. */
export async function decryptCode(key: Uint8Array, cipher: string, codeHash: string): Promise<string | null> {
  if (!VAULT_FORMAT.test(cipher)) return null
  const [, ivText, bodyText] = cipher.split('.')
  const iv = fromB64Url(ivText)
  const body = fromB64Url(bodyText)
  if (iv === null || body === null || iv.length !== IV_BYTES) return null
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aadOf(codeHash) as BufferSource },
      await importKey(key, 'decrypt'),
      body as BufferSource,
    )
    return decoder.decode(plain)
  } catch {
    return null
  }
}
