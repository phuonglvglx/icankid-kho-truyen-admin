import { secureRandomBytes, type RandomBytes } from './accessCode.ts'

/**
 * Băm bằng HMAC-SHA256 với "pepper" bí mật chỉ tồn tại trong Edge Function Secrets.
 * Mỗi loại dữ liệu dùng một "miền" (domain) riêng để một giá trị băm của loại này không thể dùng lẫn cho loại khác.
 * Nếu database bị lộ, kẻ tấn công KHÔNG thể kiểm tra hay dò mã/token vì không có pepper.
 */

const encoder = new TextEncoder()
export const MIN_PEPPER_LENGTH = 32

export type HashDomain = 'code' | 'token' | 'ip'

const toHex = (buffer: ArrayBuffer) =>
  [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')

export async function hmacHex(pepper: string, domain: HashDomain, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`icankid:${domain}:v1:${value}`)))
}

export const hashCode = (pepper: string, normalizedCode: string) => hmacHex(pepper, 'code', normalizedCode)
export const hashToken = (pepper: string, token: string) => hmacHex(pepper, 'token', token)
export const hashIp = (pepper: string, ip: string) => hmacHex(pepper, 'ip', ip)

/** Token phiên: 32 byte ngẫu nhiên an toàn (256 bit), mã hóa base64url (43 ký tự). */
export function generateSessionToken(random: RandomBytes = secureRandomBytes): string {
  return btoa(String.fromCharCode(...random(32))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const isWellFormedToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token)
