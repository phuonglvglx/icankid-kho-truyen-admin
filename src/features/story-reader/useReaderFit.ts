import { useLayoutEffect, type RefObject } from 'react'

/**
 * Đo khoảng cách từ ĐỈNH TRANG tới đỉnh khung trình đọc (= chiều cao header của bố cục) và ghi vào biến CSS `--reader-top`
 * của khung đó. CSS (.reader-fit trong index.css) lấy `100svh − --reader-top` làm chiều cao tối thiểu, nhờ vậy sách nhận
 * đúng phần khung nhìn còn lại thay vì một hằng số cứng.
 *
 * Đo lại khi đổi kích thước/xoay màn hình (header đổi chiều cao theo chiều rộng và theo biến thể "short") và khi phông
 * tải xong. Chỉ ghi khi giá trị đổi nên không gây vòng lặp bố cục. Không dùng ResizeObserver để tránh cảnh báo
 * "ResizeObserver loop" khi chính việc ghi biến làm đổi kích thước trang.
 */
export function useReaderFit(ref: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    let frame = 0
    let last = ''

    const measure = () => {
      frame = 0
      const top = `${Math.round(element.getBoundingClientRect().top + window.scrollY)}px`
      if (top === last) return
      last = top
      element.style.setProperty('--reader-top', top)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure)
    }

    measure()
    window.addEventListener('resize', schedule)
    window.addEventListener('orientationchange', schedule)
    void document.fonts?.ready.then(schedule)

    return () => {
      window.removeEventListener('resize', schedule)
      window.removeEventListener('orientationchange', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [ref])
}
