import { ImageError, StorageError } from './errors'
import { processImageFile } from './imageProcessing'
import {
  LOCAL_IMAGE_PREFIX,
  type ImageStore,
  type SaveImageOptions,
  type ResolvedImageData,
  type StoredImageInfo,
} from './imageStore'

/**
 * Kho ảnh cục bộ bằng IndexedDB: lưu Blob (không base64). localStorage không chứa ảnh.
 * Dùng cho bản demo; bước sau thay bằng Supabase Storage.
 */

const DB_NAME = 'icankid-demo'
const STORE = 'images'

interface ImageRecord {
  id: string
  name: string
  type: string
  size: number
  width: number
  height: number
  createdAt: number
  blob: Blob
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new StorageError('Trình duyệt này không hỗ trợ lưu ảnh cục bộ (IndexedDB).'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(new StorageError('Không mở được kho ảnh của trình duyệt.', { cause: request.error }))
    request.onblocked = () => reject(new StorageError('Kho ảnh đang bị tab khác khóa. Hãy đóng các tab cũ rồi thử lại.'))
  })
  dbPromise = promise
  promise.catch(() => {
    if (dbPromise === promise) dbPromise = null // cho phép thử mở lại lần sau
  })
  return promise
}

function toStorageError(error: DOMException | Error | null | undefined): StorageError {
  const quota = error?.name === 'QuotaExceededError'
  return new StorageError(
    quota ? 'Bộ nhớ trình duyệt đã đầy, không lưu thêm ảnh được. Hãy xóa bớt ảnh không dùng.' : 'Không ghi được ảnh vào bộ nhớ của trình duyệt.',
    { cause: error ?? undefined },
  )
}

/** Chạy một thao tác trong transaction; với ghi thì đợi transaction hoàn tất mới trả kết quả. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode)
    const request = work(transaction.objectStore(STORE))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onerror = () => reject(toStorageError(transaction.error))
    transaction.onabort = () => reject(toStorageError(transaction.error))
  })
}

const newId = () => `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const idOf = (ref: string) => ref.slice(LOCAL_IMAGE_PREFIX.length)

const info = (record: Omit<ImageRecord, 'blob'>): StoredImageInfo => ({
  ref: `${LOCAL_IMAGE_PREFIX}${record.id}`,
  name: record.name,
  type: record.type,
  size: record.size,
  width: record.width,
  height: record.height,
  createdAt: record.createdAt,
})

export class LocalImageStore implements ImageStore {
  /** Object URL chỉ tồn tại trong phiên này; không bao giờ đưa vào dữ liệu lưu trữ. */
  private resolved = new Map<string, ResolvedImageData>()

  async save(file: File, options?: SaveImageOptions): Promise<StoredImageInfo> {
    const processed = await processImageFile(file, options)
    const record: ImageRecord = {
      id: newId(),
      name: file.name || 'anh',
      type: processed.blob.type || file.type,
      size: processed.blob.size,
      width: processed.width,
      height: processed.height,
      createdAt: Date.now(),
      blob: processed.blob,
    }
    try {
      await run('readwrite', (store) => store.add(record))
    } catch (error) {
      if (error instanceof StorageError || error instanceof ImageError) throw error
      throw toStorageError(error as Error)
    }
    return info(record)
  }

  async resolve(ref: string): Promise<ResolvedImageData | null> {
    const id = idOf(ref)
    const cached = this.resolved.get(id)
    if (cached) return cached
    const record = await run<ImageRecord | undefined>('readonly', (store) => store.get(id))
    if (!record) return null
    const data = { url: URL.createObjectURL(record.blob), width: record.width, height: record.height }
    this.resolved.set(id, data)
    return data
  }

  async has(ref: string): Promise<boolean> {
    const key = await run<IDBValidKey | undefined>('readonly', (store) => store.getKey(idOf(ref)))
    return key !== undefined
  }

  async list(): Promise<StoredImageInfo[]> {
    const records = await run<ImageRecord[]>('readonly', (store) => store.getAll())
    return records.map(info).sort((a, b) => b.createdAt - a.createdAt)
  }

  async remove(ref: string): Promise<void> {
    const id = idOf(ref)
    await run('readwrite', (store) => store.delete(id))
    const cached = this.resolved.get(id)
    if (cached) {
      URL.revokeObjectURL(cached.url)
      this.resolved.delete(id)
    }
  }
}
