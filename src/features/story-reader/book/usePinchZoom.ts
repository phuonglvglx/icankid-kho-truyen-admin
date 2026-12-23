import { useSyncExternalStore } from 'react'

/**
 * Trang đang bị người dùng PHÓNG TO bằng pinch (visualViewport.scale > 1)?
 *
 * Khi đó trình duyệt phải được phép kéo (pan) theo MỌI hướng trên vùng sách (CSS bỏ giới hạn touch-action) và cử chỉ một ngón
 * không được hiểu là lật trang (BookViewer bỏ qua), nếu không người dùng đã phóng to không thể kéo ngang để đọc.
 */
export const PINCH_ZOOM_THRESHOLD = 1.02

export const isPinchZoomedScale = (scale: number): boolean => Number.isFinite(scale) && scale > PINCH_ZOOM_THRESHOLD

function subscribe(onChange: () => void): () => void {
  const viewport = typeof window === 'undefined' ? undefined : window.visualViewport
  if (!viewport) return () => {}
  viewport.addEventListener('resize', onChange) // đổi mức phóng to bắn sự kiện resize của visualViewport
  return () => viewport.removeEventListener('resize', onChange)
}

const getSnapshot = (): boolean => (typeof window === 'undefined' || !window.visualViewport ? false : isPinchZoomedScale(window.visualViewport.scale))

export function usePinchZoomed(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
