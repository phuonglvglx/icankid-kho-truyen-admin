/**
 * Xác định "nguồn truy cập" để giới hạn tốc độ nhập mã. Thuần (không dùng Deno) nên kiểm thử được.
 *
 * NGUYÊN TẮC: header IP do client gửi lên KHÔNG đáng tin. Một header chỉ được dùng khi người vận hành CHỦ ĐỘNG khai báo
 * trong secret CLIENT_IP_HEADER, sau khi đã kiểm chứng trên chính project Supabase của mình rằng gateway ghi đè header đó
 * (xem supabase/README.md, mục "Kiểm chứng header IP"). Mặc định (không cấu hình) = KHÔNG tin header nào.
 *
 * Khi không xác định được IP (chưa cấu hình, thiếu header, giá trị không hợp lệ hoặc là địa chỉ nội bộ), request KHÔNG bị bỏ
 * qua giới hạn: nó rơi vào bucket 'global' có hạn mức rộng hơn (xem migration 06). Đây là lựa chọn "đóng an toàn": ưu tiên
 * chống dò mã hơn chống bị làm phiền; không có đường nào để bỏ qua giới hạn bằng cách bỏ/đổi header.
 */

export type ClientIpHeader = 'cf-connecting-ip' | 'x-real-ip' | 'x-forwarded-for'

/** null = không tin header nào (chế độ suy giảm có chủ đích). */
export type ClientIpConfig = { header: ClientIpHeader; fromRight: number } | null

export interface ParsedClientIpConfig {
  config: ClientIpConfig
  /** Có giá trị khi người vận hành đã đặt CLIENT_IP_HEADER nhưng sai cú pháp (không dùng được; vẫn chạy ở chế độ suy giảm). */
  problem: string | null
}

const SIMPLE_HEADERS = ['cf-connecting-ip', 'x-real-ip'] as const
const MAX_XFF_INDEX = 10

/**
 * Cú pháp CLIENT_IP_HEADER:
 *   (trống)                  → không tin header nào
 *   cf-connecting-ip         → dùng nguyên giá trị header đó
 *   x-real-ip                → dùng nguyên giá trị header đó
 *   x-forwarded-for:N        → lấy phần tử thứ N TÍNH TỪ PHẢI (1 = phần tử cuối do proxy gần nhất của bạn thêm vào)
 * `x-forwarded-for` không kèm :N bị từ chối vì phần tử đầu là phần client tự khai.
 */
export function parseClientIpConfig(raw: string | undefined | null): ParsedClientIpConfig {
  const value = (raw ?? '').trim().toLowerCase()
  if (value === '') return { config: null, problem: null }
  for (const header of SIMPLE_HEADERS) {
    if (value === header) return { config: { header, fromRight: 1 }, problem: null }
  }
  const xff = /^x-forwarded-for:([1-9]\d?)$/.exec(value)
  if (xff && Number(xff[1]) <= MAX_XFF_INDEX) return { config: { header: 'x-forwarded-for', fromRight: Number(xff[1]) }, problem: null }
  return { config: null, problem: 'client_ip_header_invalid' }
}

const V4_OCTET = /^(0|[1-9]\d{0,2})$/

function parseV4(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!V4_OCTET.test(part)) return null
    const n = Number(part)
    if (n > 255) return null
    octets.push(n)
  }
  return octets
}

/** Địa chỉ IPv4 không phải địa chỉ công cộng của một người dùng (nội bộ, loopback, link-local, CGNAT, multicast…). */
function isReservedV4([a, b]: number[]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

/** Tách IPv6 thành 8 nhóm 16-bit; null nếu không hợp lệ. Chấp nhận '::' và đuôi IPv4 nhúng. Không chấp nhận zone id ('%'). */
function parseV6(input: string): number[] | null {
  if (!/^[0-9a-f:.]+$/i.test(input) || input.includes(':::')) return null
  let text = input
  const lastColon = text.lastIndexOf(':')
  const tail = text.slice(lastColon + 1)
  if (tail.includes('.')) {
    const v4 = parseV4(tail)
    if (!v4) return null
    text = `${text.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const split = (s: string) => (s === '' ? [] : s.split(':'))
  const left = split(halves[0])
  const right = halves.length === 2 ? split(halves[1]) : []
  const total = left.length + right.length
  if (halves.length === 1 ? total !== 8 : total > 7) return null
  const nums = [...left, ...right].map((g) => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : Number.NaN))
  if (nums.some(Number.isNaN)) return null
  return [...nums.slice(0, left.length), ...new Array<number>(8 - total).fill(0), ...nums.slice(left.length)]
}

/**
 * Chuẩn hóa một địa chỉ thành khóa giới hạn tốc độ, hoặc null nếu không dùng được.
 *  - IPv4 công cộng        → "v4:a.b.c.d"
 *  - IPv6 công cộng        → "v6:xxxx:xxxx:xxxx:xxxx" (CHỈ 64 bit đầu: một thuê bao IPv6 thường có cả /64, nếu tính theo
 *                            từng địa chỉ thì kẻ tấn công đổi địa chỉ vô hạn để né giới hạn)
 *  - IPv4 nhúng trong IPv6 (::ffff:a.b.c.d) → coi như IPv4
 *  - nội bộ / loopback / không hợp lệ / có cổng / có zone id → null
 */
export function ipToLimitKey(input: string): string | null {
  const text = input.trim()
  if (text === '' || text.length > 45) return null
  if (!text.includes(':')) {
    const v4 = parseV4(text)
    return v4 && !isReservedV4(v4) ? `v4:${v4.join('.')}` : null
  }
  const g = parseV6(text)
  if (!g) return null
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    const v4 = [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255]
    return isReservedV4(v4) ? null : `v4:${v4.join('.')}`
  }
  const allZero = g.every((x) => x === 0)
  const loopback = g.slice(0, 7).every((x) => x === 0) && g[7] === 1
  const linkLocal = (g[0] & 0xffc0) === 0xfe80
  const uniqueLocal = (g[0] & 0xfe00) === 0xfc00
  const multicast = (g[0] & 0xff00) === 0xff00
  if (allZero || loopback || linkLocal || uniqueLocal || multicast) return null
  return `v6:${g.slice(0, 4).map((x) => x.toString(16)).join(':')}`
}

/** Khóa giới hạn của request này, hoặc null nếu không xác định được IP đáng tin (→ dùng bucket 'global'). */
export function clientIpKey(headers: Headers, config: ClientIpConfig): string | null {
  if (!config) return null
  const raw = headers.get(config.header)
  if (raw === null) return null
  if (config.header !== 'x-forwarded-for') return ipToLimitKey(raw)
  const parts = raw.split(',')
  const picked = parts[parts.length - config.fromRight]
  return picked === undefined ? null : ipToLimitKey(picked)
}
