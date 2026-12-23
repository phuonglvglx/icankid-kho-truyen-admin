import { useSyncExternalStore } from 'react'
import { SPREAD_MEDIA_QUERY } from './spread'

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(SPREAD_MEDIA_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

function getSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(SPREAD_MEDIA_QUERY).matches
}

/**
 * true khi khung nhìn đủ lớn để hiện HAI trang cạnh nhau (xem spread.ts: rộng ≥ 700 px và cao ≥ 480 px); false → một trang. Theo kích thước khung nhìn thật
 * (đổi khi resize/xoay màn hình), không dựa vào user-agent. Chỉ đổi khi vượt ngưỡng nên kéo giãn cửa sổ liên tục không dựng lại sách thừa.
 */
export function useSpreadMode(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}
