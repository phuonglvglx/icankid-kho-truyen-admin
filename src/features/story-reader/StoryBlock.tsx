import { useEffect, useReducer, useRef, useState } from 'react'
import { ResolvedImage } from '@/components/ResolvedImage'
import { isManagedImageRef } from '@/services/imageStore'
import { usePreloadedImages } from './preload/preloadedImagesContext'
import type { PreloadedImageLookup } from './preload/storyImagePreloader'
import type { StoryBlock as StoryBlockData } from '@/types/story'

// Hình minh họa có sẵn luôn tỷ lệ 4:3 nên lấp đầy khung. Ảnh người dùng tải lên giữ nguyên tỷ lệ gốc, không cắt.
const STATIC_IMAGE_CLASS =
  'aspect-[4/3] max-h-[50vh] w-full rounded-3xl border-2 border-ink/20 object-cover shadow-toy'
const UPLOADED_IMAGE_CLASS =
  'mx-auto block h-auto max-h-[50vh] w-auto max-w-full rounded-3xl border-2 border-ink/20 shadow-toy'

interface PreloadedImageProps {
  lookup: PreloadedImageLookup
  imageRef: string
  alt: string
  className: string
  managed: boolean
}

/**
 * Ảnh của trình đọc đã preload. Ảnh đi đường dự phòng giữ URL KÝ trong <img>; trang ra/vào cửa sổ ±2 mount lại <img> với URL đó nên nó có
 * thể đã hết hạn. Khi đó xin URL mới cho đúng ảnh này (lookup.refreshImage):
 *  - URL đã quá hạn theo `expiresAt` → xin lại TRƯỚC khi hiện (không tạo yêu cầu chắc chắn lỗi);
 *  - <img> báo lỗi → xin lại một lần.
 * Mỗi URL chỉ được thử làm mới MỘT lần trong mỗi khối ảnh, và engine từ chối làm mới lại khi URL mới cấp vẫn lỗi (404/bị từ chối),
 * nên onError không thể tạo vòng lặp. Không còn cách thì hiện khung "Không tải được hình này".
 */
export function PreloadedImage({ lookup, imageRef, alt, className, managed }: PreloadedImageProps) {
  const [, rerender] = useReducer((n: number) => n + 1, 0)
  const [failed, setFailed] = useState(false)
  /** idle: chưa làm mới; refreshing: đang xin URL mới; done: đã có kết quả (thành công hay không). */
  const [phase, setPhase] = useState<'idle' | 'refreshing' | 'done'>('idle')
  /** URL đã được thử làm mới: 'inflight' = đang chạy, 'done' = đã có kết quả. Mỗi URL chỉ được thử MỘT lần trong khối ảnh này. */
  const attempted = useRef(new Map<string, 'inflight' | 'done'>())
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Thời điểm khối này được mount: URL quá hạn TẠI LÚC ĐÓ thì <img> sẽ gửi yêu cầu chắc chắn bị từ chối nếu hiện ngay.
  const [mountedAt] = useState(Date.now)
  const loaded = lookup.get(imageRef)
  const stale = loaded?.route === 'image' && loaded.expiresAt !== undefined && loaded.expiresAt <= mountedAt
  const loadedUrl = loaded?.url

  /** Xin URL mới cho ảnh đang lỗi/quá hạn; `onDone(true)` nếu đã có URL khác để thử. */
  const refresh = (failedUrl: string, onDone: (replaced: boolean) => void) => {
    const state = attempted.current.get(failedUrl)
    if (state === 'inflight') return // đang chạy (ví dụ effect chạy lại ở StrictMode): đừng đổi gì, kết quả sẽ tới
    if (!lookup.refreshImage || state === 'done') {
      setPhase('done') // không làm mới được nữa: thôi giữ chỗ, hiện ảnh hiện có (có thể còn trong bộ nhớ đệm)
      return onDone(false)
    }
    attempted.current.set(failedUrl, 'inflight')
    setPhase('refreshing')
    void lookup.refreshImage(imageRef, failedUrl).then((next) => {
      attempted.current.set(failedUrl, 'done')
      if (!mounted.current) return
      setPhase('done')
      onDone(next !== undefined && next.url !== failedUrl)
    })
  }

  // Quá hạn theo đồng hồ: xin lại trước khi hiện. Lần này không được hoặc không có URL khác thì vẫn thử hiện URL hiện có (có thể còn trong bộ nhớ đệm).
  useEffect(() => {
    if (!stale || !loadedUrl) return
    refresh(loadedUrl, (replaced) => {
      if (replaced) rerender()
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy lại khi URL hoặc tình trạng quá hạn đổi
  }, [stale, loadedUrl])

  const placeholder = (text: string, extra: string) => (
    <div role="img" aria-label={alt} aria-busy={phase === 'refreshing' || undefined} className={`${className} flex min-h-32 min-w-32 items-center justify-center p-3 text-center text-sm ${extra}`}>
      {text}
    </div>
  )

  if (!loaded || failed) return placeholder('🖼️ Không tải được hình này', 'bg-white! text-ink-soft')
  // Giữ chỗ (không hiện <img>) khi URL đã quá hạn mà chưa làm mới xong — kể cả ở lần render ĐẦU, trước khi effect chạy — hoặc khi đang xin URL
  // mới sau lỗi: nếu hiện <img> ngay thì trình duyệt gửi một yêu cầu chắc chắn bị từ chối.
  if (phase === 'refreshing' || (stale && phase === 'idle')) return placeholder('', 'animate-pulse bg-blush/40!')

  return (
    <img
      src={loaded.url}
      alt={alt}
      width={(managed && loaded.width) || 800}
      height={(managed && loaded.height) || 600}
      className={className}
      onError={() =>
        refresh(loaded.url, (replaced) => {
          if (replaced) rerender()
          else setFailed(true)
        })
      }
    />
  )
}

/** Một khối nội dung: đoạn văn hoặc hình ảnh. */
export function StoryBlock({ block }: { block: StoryBlockData }) {
  const preloaded = usePreloadedImages()
  if (block.type === 'image') {
    const managed = isManagedImageRef(block.imageUrl)
    const className = managed ? UPLOADED_IMAGE_CLASS : STATIC_IMAGE_CLASS
    // Trình đọc của bé: ảnh đã tải và decode sẵn (blob:), không xin URL/tải lại khi hiện trang; ảnh đi đường dự phòng (URL ký) tự làm mới
    // khi URL hết hạn. Không có provider (Preview Editor của admin): giữ nguyên đường ResolvedImage.
    if (preloaded) {
      return <PreloadedImage lookup={preloaded} imageRef={block.imageUrl} alt={block.alt} className={className} managed={managed} />
    }
    return (
      <ResolvedImage
        src={block.imageUrl}
        alt={block.alt}
        width={800}
        height={600}
        className={className}
      />
    )
  }
  if (!block.content.trim()) return null
  return (
    <p className="whitespace-pre-line rounded-3xl border-2 border-orange/30 bg-butter px-5 py-4 text-xl font-semibold leading-relaxed shadow-toy-sm sm:text-2xl sm:leading-relaxed short:px-3 short:py-2 short:text-lg short:leading-snug">
      {block.content}
    </p>
  )
}
