import { issueChildImageUrls } from '@/services/childAccess/childImages'
import { resolveImage } from '@/services/imageService'
import { isManagedImageRef, isSupabaseImageRef, SUPABASE_IMAGE_PREFIX } from '@/services/imageStore'
import type { ImageUrlInfo, PreloadDeps } from './storyImagePreloader'

/**
 * Nối engine preload với trình duyệt thật và với các dịch vụ ảnh của ứng dụng (chỉ dùng cho giao diện của bé).
 * Không ghi log URL ký (chứa token).
 */

function decodeImage(url: string, signal: AbortSignal): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    const img = new Image()
    img.decoding = 'async'
    let settled = false
    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      img.onload = null
      img.onerror = null
      action()
    }
    const onAbort = () =>
      finish(() => {
        img.src = '' // dừng tải
        reject(signal.reason)
      })
    signal.addEventListener('abort', onAbort, { once: true })
    img.src = url
    const ready: Promise<void> =
      typeof img.decode === 'function'
        ? img.decode()
        : new Promise<void>((ok, fail) => {
            img.onload = () => ok()
            img.onerror = () => fail(new Error('image error'))
          })
    ready.then(
      () => finish(() => resolve({ width: img.naturalWidth, height: img.naturalHeight })),
      (error: unknown) => finish(() => reject(error instanceof Error ? error : new Error('decode failed'))),
    )
  })
}

/** Phụ thuộc thật cho engine preload. */
export function createBrowserPreloadDeps(): PreloadDeps {
  return {
    async issueUrls(refs, signal) {
      const out = new Map<string, ImageUrlInfo | null>()
      const remote = refs.filter(isSupabaseImageRef)
      if (remote.length > 0) {
        const issued = await issueChildImageUrls(
          remote.map((ref) => ref.slice(SUPABASE_IMAGE_PREFIX.length)),
          signal,
        )
        for (const ref of remote) {
          const item = issued.get(ref.slice(SUPABASE_IMAGE_PREFIX.length))
          out.set(
            ref,
            item ? { url: item.url, width: item.width, height: item.height, expiresAt: item.expiresAt, mode: 'fetch' } : null,
          )
        }
      }
      for (const ref of refs) {
        if (isSupabaseImageRef(ref)) continue
        if (isManagedImageRef(ref)) {
          // "idb:" (bản demo cục bộ): kho tự giữ Object URL, không phải bản sao của engine
          const data = await resolveImage(ref, 'child')
          out.set(ref, data ? { url: data.url, width: data.width, height: data.height, mode: 'direct' } : null)
        } else {
          out.set(ref, { url: ref, mode: 'direct' }) // ảnh tĩnh cùng origin
        }
      }
      return out
    },
    fetchImage: (url, signal) => fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' }),
    decodeImage,
    createObjectURL: (blob) => URL.createObjectURL(blob),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    now: () => Date.now(),
    random: () => Math.random(),
    // Chỉ ảnh Supabase (xin URL ký rồi tải từ xa) và URL tuyệt đối/lạ CHẮC CHẮN cần mạng. Ảnh cục bộ ("idb:") và ảnh tĩnh đường dẫn gốc ("/illustrations/…")
    // vẫn được thử khi trình duyệt báo offline: KHÔNG suy luận chúng tải được offline — thử lỗi thì đi đường lỗi (tính là lỗi mạng).
    requiresNetwork: (ref) => {
      if (isSupabaseImageRef(ref)) return true
      if (isManagedImageRef(ref)) return false
      return !(ref.startsWith('/') && !ref.startsWith('//'))
    },
    // navigator.onLine chỉ là tín hiệu tham khảo: false = chắc chắn không có kết nối; true KHÔNG chứng minh có mạng (Wi-Fi không ra internet…).
    isOnline: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    onNetworkChange(listener) {
      const goOnline = () => listener(true)
      const goOffline = () => listener(false)
      window.addEventListener('online', goOnline)
      window.addEventListener('offline', goOffline)
      return () => {
        window.removeEventListener('online', goOnline)
        window.removeEventListener('offline', goOffline)
      }
    },
  }
}

/** Số ảnh tải đồng thời theo mạng/thiết bị hiện tại. */
export function currentNetworkProfile(): { saveData?: boolean; effectiveType?: string; hardwareConcurrency?: number } {
  const nav = navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  return {
    saveData: nav.connection?.saveData,
    effectiveType: nav.connection?.effectiveType,
    hardwareConcurrency: nav.hardwareConcurrency,
  }
}
