import { SUPABASE_CONFIG } from '@/config/dataSource'
import { ChildSessionError, ConfigError, NotFoundError, RateLimitedError, StorageError } from '../errors'
import { getStoredChildToken, invalidateChildSession } from './childSession'

/**
 * Gọi các Edge Function dành cho trẻ. Mọi quyền được MÁY CHỦ kiểm tra bằng token phiên (header x-child-session);
 * frontend không có và không cần khóa nào ngoài khóa công khai.
 */

type ChildFunction =
  | 'create-child-session'
  | 'validate-child-session'
  | 'revoke-child-session'
  | 'child-list-stories'
  | 'child-get-story'
  | 'issue-story-image-url'

export interface FunctionResponse<T> {
  status: number
  body: T & { error?: string; retryAfter?: number }
}

/** Gọi một function và trả về cả mã trạng thái. Chỉ ném lỗi khi không kết nối được. */
export async function rawFunctionCall<T>(
  name: string,
  body: unknown,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<FunctionResponse<T>> {
  if (!SUPABASE_CONFIG.ok) throw new ConfigError(SUPABASE_CONFIG.problem)
  let response: Response
  try {
    response = await fetch(`${SUPABASE_CONFIG.url}/functions/v1/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: SUPABASE_CONFIG.anonKey, ...headers },
      body: JSON.stringify(body ?? {}),
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error // bị hủy chủ động: không phải lỗi kết nối
    // `cause` = lỗi fetch gốc: cho phép phân biệt "mất kết nối" với "máy chủ trả lỗi" (StorageError không có cause). Không hiển thị cause.
    throw new StorageError('Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.', { cause: error })
  }
  let parsed: unknown = null
  try {
    parsed = await response.json()
  } catch {
    // phản hồi không phải JSON
  }
  return { status: response.status, body: (parsed ?? {}) as FunctionResponse<T>['body'] }
}

/** Gọi một function của trẻ bằng token phiên; tự xử lý phiên hết hạn / 404 / chặn tốc độ / lỗi máy chủ. */
export async function callChildFunction<T>(
  name: Exclude<ChildFunction, 'create-child-session'>,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const token = getStoredChildToken()
  if (!token) {
    invalidateChildSession()
    throw new ChildSessionError()
  }
  const { status, body: out } = await rawFunctionCall<T>(name, body, { 'x-child-session': token }, signal)
  if (status === 401) {
    invalidateChildSession() // phiên hết hạn / bị thu hồi / nhóm bị khóa / mã đã đổi
    throw new ChildSessionError()
  }
  if (status === 404) throw new NotFoundError('Không tìm thấy truyện này')
  if (status === 429) throw new RateLimitedError(out.retryAfter ?? 60)
  if (status < 200 || status >= 300) throw new StorageError('Máy chủ đang bận. Hãy thử lại sau một chút.')
  return out
}
