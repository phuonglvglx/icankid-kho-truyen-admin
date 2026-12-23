/**
 * Sinh và chuẩn hóa mã truy cập nhóm. CHẠY Ở SERVER (Edge Function); trình duyệt không bao giờ sinh mã.
 *
 * Bảng ký tự 31 ký tự: A–Z bỏ I, L, O (dễ nhầm với 1, 1, 0) và chữ số 2–9 (bỏ 0, 1).
 * Mã dài 10 ký tự → 31^10 ≈ 8,2 × 10^14 tổ hợp ≈ 49,5 bit entropy; hiển thị nhóm 5-5 (ví dụ "K7M2P-X9QWE").
 * Entropy này đủ cao để dò mã trực tuyến là không khả thi khi có giới hạn tốc độ (xem migration 05), và vì mã
 * ngẫu nhiên đủ mạnh nên băm HMAC-SHA256 nhanh + pepper là phù hợp (không cần băm chậm như với mật khẩu của người).
 */

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 10
export const CODE_ENTROPY_BITS = CODE_LENGTH * Math.log2(CODE_ALPHABET.length)

export type RandomBytes = (length: number) => Uint8Array

/** Nguồn ngẫu nhiên an toàn mật mã (Web Crypto, có ở cả Deno lẫn Node). */
export const secureRandomBytes: RandomBytes = (length) => {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

/**
 * Sinh mã ngẫu nhiên bằng lấy mẫu từ chối (rejection sampling): bỏ các byte >= 248 (= 31 × 8) để mỗi ký tự có
 * xác suất ĐÚNG BẰNG NHAU, không thiên lệch do phép chia dư.
 */
export function generateAccessCode(random: RandomBytes = secureRandomBytes): string {
  const limit = 256 - (256 % CODE_ALPHABET.length)
  let code = ''
  while (code.length < CODE_LENGTH) {
    for (const byte of random(CODE_LENGTH * 2)) {
      if (byte < limit) code += CODE_ALPHABET[byte % CODE_ALPHABET.length]
      if (code.length === CODE_LENGTH) break
    }
  }
  return code
}

/** "ABCDEFGHJK" → "ABCDE-FGHJK" (chỉ để hiển thị cho admin). */
export const formatAccessCode = (code: string) => `${code.slice(0, CODE_LENGTH / 2)}-${code.slice(CODE_LENGTH / 2)}`

/** Chuẩn hóa điều người dùng gõ: chữ hoa, bỏ khoảng trắng/gạch nối/ký tự lạ. */
export const normalizeAccessCode = (input: string) => input.toUpperCase().replace(/[^A-Z0-9]/g, '')

/** Có đúng định dạng của một mã do hệ thống sinh (độ dài + chỉ gồm ký tự trong bảng)? */
export function isWellFormedAccessCode(normalized: string): boolean {
  if (normalized.length !== CODE_LENGTH) return false
  for (const ch of normalized) if (!CODE_ALPHABET.includes(ch)) return false
  return true
}
