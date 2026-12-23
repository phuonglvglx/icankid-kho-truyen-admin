import { useState } from 'react'
import { useAsync } from '@/hooks/useAsync'
import { useImageAccess } from '@/services/imageAccess'
import { resolveImage } from '@/services/imageService'
import { isManagedImageRef } from '@/services/imageStore'

interface ResolvedImageProps {
  /** Tham chiếu ảnh: đường dẫn tĩnh hoặc "idb:<id>" (xem services/imageStore.ts). */
  src: string
  alt: string
  className?: string
  width?: number
  height?: number
  loading?: 'lazy' | 'eager'
}

/**
 * Hiển thị ảnh theo tham chiếu. Ảnh trong kho cục bộ được phân giải thành Object URL tạm khi hiển thị;
 * ảnh thiếu/hỏng hiện khung báo lỗi thay vì biểu tượng ảnh vỡ.
 * Kích thước thật của ảnh tải lên được dùng để giữ đúng tỷ lệ và tránh giật layout.
 */
export function ResolvedImage({ src, alt, className = '', width, height, loading }: ResolvedImageProps) {
  const local = isManagedImageRef(src)
  const access = useImageAccess()
  const { state } = useAsync(() => (local ? resolveImage(src, access) : Promise.resolve(null)), `${access}:${src}`)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  const placeholder = (text: string, tone: string) => (
    <div
      role="img"
      aria-label={alt}
      className={`${className} flex min-h-32 min-w-32 items-center justify-center gap-2 p-3 text-center text-sm ${tone}`}
    >
      {text}
    </div>
  )

  if (local) {
    if (state.status === 'loading') return placeholder('', 'animate-pulse bg-blush/40!')
    if (state.status === 'error' || state.data === null || failedSrc === src) {
      return placeholder('🖼️ Không tải được hình này', 'bg-white! text-ink-soft')
    }
    return (
      <img
        src={state.data.url}
        alt={alt}
        width={state.data.width}
        height={state.data.height}
        loading={loading}
        onError={() => setFailedSrc(src)}
        className={className}
      />
    )
  }

  if (failedSrc === src) return placeholder('🖼️ Không tải được hình này', 'bg-white! text-ink-soft')
  return (
    <img
      src={src}
      alt={alt}
      width={width}
      height={height}
      loading={loading}
      onError={() => setFailedSrc(src)}
      className={className}
    />
  )
}
