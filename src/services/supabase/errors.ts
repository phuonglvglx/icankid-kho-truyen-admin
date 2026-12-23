import { AuthorizationError, InvalidStateError, NotFoundError, StorageError } from '../errors.ts'

/** Hình dạng tối thiểu của lỗi từ PostgREST / Storage / fetch mà supabase-js trả về. */
export interface SupabaseLikeError {
  code?: string | null
  message?: string | null
  status?: number | null
  statusCode?: string | number | null
  name?: string | null
}

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed/i

/**
 * Đổi lỗi của Supabase thành lỗi của ứng dụng, thông điệp tiếng Việt.
 * Mã lỗi do các hàm SQL của ta phát ra: P0002 = không tìm thấy, P0001 = trạng thái không hợp lệ, 42501 = không có quyền.
 */
export function mapSupabaseError(error: SupabaseLikeError, fallback = 'Có lỗi khi làm việc với máy chủ.'): Error {
  const message = error.message ?? ''
  const status = Number(error.status ?? error.statusCode ?? 0)

  if (error.code === 'P0002') return new NotFoundError(message || 'Không tìm thấy dữ liệu.')
  if (error.code === 'P0001') return new InvalidStateError(message || 'Thao tác không hợp lệ.')
  if (error.code === '42501' || status === 403) {
    return new AuthorizationError('Bạn không có quyền thực hiện thao tác này.')
  }
  if (error.code === 'PGRST301' || error.code === 'PGRST303' || status === 401 || /jwt (expired|invalid)/i.test(message)) {
    return new AuthorizationError('Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Hãy đăng nhập lại.')
  }
  if (NETWORK.test(message) || NETWORK.test(error.name ?? '')) {
    return new StorageError('Không kết nối được máy chủ. Hãy kiểm tra mạng rồi thử lại.')
  }
  if (error.code === '23514' || error.code === '22023') {
    return new StorageError('Dữ liệu không hợp lệ nên máy chủ từ chối lưu.')
  }
  if (error.code === '23505') return new StorageError('Dữ liệu bị trùng với bản đã có.')
  return new StorageError(message ? `${fallback} (${message})` : fallback)
}

/** Lỗi cho biết phiên đăng nhập không còn hiệu lực (khác lỗi mạng hay lỗi dữ liệu). */
export const isAuthFailure = (error: SupabaseLikeError) => mapSupabaseError(error) instanceof AuthorizationError
