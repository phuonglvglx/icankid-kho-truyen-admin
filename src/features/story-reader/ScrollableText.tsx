import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'

/** Cuộn được (nội dung cao hơn khung) và còn phần chưa thấy ở phía DƯỚI. */
interface ScrollState {
  overflowing: boolean
  more: boolean
}

const SLACK_PX = 2

/** Theo dõi vùng cuộn: có tràn không, và còn chữ phía dưới không (cập nhật khi cuộn, đổi cỡ vùng/nội dung, tải xong phông chữ). */
function useScrollState(ref: React.RefObject<HTMLElement | null>): ScrollState {
  const [state, setState] = useState<ScrollState>({ overflowing: false, more: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const overflowing = el.scrollHeight > el.clientHeight + SLACK_PX
      const more = overflowing && el.scrollTop + el.clientHeight < el.scrollHeight - SLACK_PX
      setState((prev) => (prev.overflowing === overflowing && prev.more === more ? prev : { overflowing, more }))
    }
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(el)
      for (const child of Array.from(el.children)) observer.observe(child)
    }
    return () => {
      el.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [ref])
  return state
}

interface ScrollableTextProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Lớp của vùng bọc ngoài (định kích thước trong cột). */
  wrapClassName?: string
  children: ReactNode
}

/**
 * Vùng chữ cuộn của trình đọc của bé. Khi chữ dài hơn vùng, bé thấy NGAY là còn chữ: đáy vùng mờ dần sang màu giấy kèm nhãn "Đọc tiếp ▼" (không
 * chuyển động, không chặn thao tác) và thanh cuộn mảnh màu cam; cuộn tới cuối thì gợi ý biến mất. Chỉ khi tràn, vùng mới focus được bằng bàn phím
 * (cuộn bằng phím mũi tên) và được trình đọc màn hình đọc là vùng "Chữ của trang này"; gợi ý chỉ là trang trí (aria-hidden).
 */
export function ScrollableText({ wrapClassName, className, children, ...rest }: ScrollableTextProps) {
  const ref = useRef<HTMLDivElement>(null)
  const { overflowing, more } = useScrollState(ref)
  return (
    <div className={['reader-scroll', wrapClassName].filter(Boolean).join(' ')} data-scroll-more={more ? 'true' : 'false'}>
      <div
        {...rest}
        ref={ref}
        className={['reader-scroll__body', className].filter(Boolean).join(' ')}
        data-reader-scroll=""
        data-overflowing={overflowing ? 'true' : 'false'}
        tabIndex={overflowing ? 0 : undefined}
        role={overflowing ? 'region' : undefined}
        aria-label={overflowing ? 'Chữ của trang này' : undefined}
      >
        {children}
      </div>
      <div className="reader-scroll__hint" aria-hidden="true" data-reader-scroll-hint="">
        <span className="reader-scroll__pill">Đọc tiếp ▼</span>
      </div>
    </div>
  )
}
