import { StorageError } from './errors'

/**
 * "Hợp đồng thuê" của editor: mỗi editor đang mở ghi lại những ảnh nó đang dùng (kể cả ảnh CHƯA LƯU)
 * vào localStorage, để việc dọn ảnh ở bất kỳ tab nào cũng biết mà không xóa nhầm.
 *
 * - Editor cập nhật danh sách ngay khi nội dung thay đổi và làm mới định kỳ (heartbeat).
 * - Hợp đồng hết hạn sau LEASE_TTL_MS nếu editor biến mất đột ngột (treo/sập tab), nên không giữ ảnh mãi.
 * - Đọc danh sách ở chế độ nghiêm ngặt: nếu không đọc chắc chắn được thì ném lỗi (→ không dọn gì).
 * Bước Supabase: ảnh chưa lưu không còn nằm trong trình duyệt, nên có thể bỏ cơ chế này.
 */

const STORAGE_KEY = 'icankid.editor-leases'
/** Đủ dài để chịu được việc trình duyệt làm chậm timer của tab nền; vẫn tự hết hạn khi editor đã biến mất. */
export const LEASE_TTL_MS = 5 * 60 * 1000
const HEARTBEAT_MS = 20_000

interface Lease {
  storyId: string
  refs: string[]
  expiresAt: number
}
type LeaseMap = Record<string, Lease>

const isLease = (value: unknown): value is Lease =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Lease).storyId === 'string' &&
  typeof (value as Lease).expiresAt === 'number' &&
  Array.isArray((value as Lease).refs) &&
  (value as Lease).refs.every((ref) => typeof ref === 'string')

function readMap(strict: boolean): LeaseMap {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch (error) {
    if (strict) throw new StorageError('Không đọc được danh sách editor đang mở.', { cause: error })
    return {}
  }
  if (raw === null) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && Object.values(parsed).every(isLease)) {
      return parsed as LeaseMap
    }
  } catch {
    // rơi xuống bên dưới
  }
  if (strict) throw new StorageError('Danh sách editor đang mở bị hỏng nên không biết ảnh nào đang được dùng.')
  return {} // người ghi tự sửa lại
}

function writeMap(map: LeaseMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Không ghi được hợp đồng thì editor vẫn chạy; ảnh vẫn được bảo vệ bởi thời gian ân hạn và bản đã lưu.
  }
}

export interface EditorLease {
  /** Báo danh sách ảnh (tham chiếu cục bộ) editor đang dùng, gồm cả ảnh chưa lưu. */
  update(refs: Iterable<string>): void
  close(): void
}

export function openEditorLease(storyId: string): EditorLease {
  const sessionId = `ed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  let refs: string[] = []
  let closed = false

  const write = () => {
    if (closed) return
    const now = Date.now()
    const map = Object.fromEntries(Object.entries(readMap(false)).filter(([, lease]) => lease.expiresAt > now))
    map[sessionId] = { storyId, refs, expiresAt: now + LEASE_TTL_MS }
    writeMap(map)
  }

  const timer = setInterval(write, HEARTBEAT_MS)
  const onVisible = () => {
    if (document.visibilityState === 'visible') write()
  }
  document.addEventListener('visibilitychange', onVisible)
  write()

  return {
    update(next) {
      const nextRefs = [...new Set(next)].sort()
      if (nextRefs.length === refs.length && nextRefs.every((ref, i) => ref === refs[i])) return
      refs = nextRefs
      write()
    },
    close() {
      if (closed) return
      closed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
      const map = readMap(false)
      delete map[sessionId]
      writeMap(map)
    },
  }
}

/** Ảnh đang được các editor đang mở dùng. Ném StorageError nếu không đọc chắc chắn được. */
export function getLeasedImageRefs(now = Date.now()): Set<string> {
  const refs = new Set<string>()
  for (const lease of Object.values(readMap(true))) {
    if (lease.expiresAt > now) for (const ref of lease.refs) refs.add(ref)
  }
  return refs
}
