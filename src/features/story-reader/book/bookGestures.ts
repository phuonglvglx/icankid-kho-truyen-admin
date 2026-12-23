/**
 * Logic thuần (không DOM) cho lớp cử chỉ của sách lật:
 * - xác định trục vuốt sau 8 px,
 * - chỉ lật khi vuốt NGANG đủ xa (48 px, hoặc 24 px nếu vuốt nhanh),
 * - chạm/click không bao giờ lật trang.
 */

export type SwipeAxis = 'x' | 'y'
export type SwipeResult = 'next' | 'prev' | null

/** Quãng di chuyển tối thiểu (px) trước khi quyết định trục. */
export const AXIS_LOCK_DISTANCE = 8
/** Vuốt ngang đủ xa để lật (px). */
export const SWIPE_DISTANCE = 48
/** Ngưỡng rút gọn khi vuốt nhanh (px). */
export const FAST_SWIPE_DISTANCE = 24
/** Tốc độ (px/ms) được coi là vuốt nhanh. */
export const FAST_SWIPE_VELOCITY = 0.35
/** Hệ số ưu tiên trục ngang: |dx| phải lớn hơn |dy| × hệ số này. */
export const HORIZONTAL_BIAS = 1.2

/** Trả về null nếu chưa di chuyển đủ 8 px để quyết định. */
export function resolveAxis(dx: number, dy: number): SwipeAxis | null {
  if (Math.hypot(dx, dy) <= AXIS_LOCK_DISTANCE) return null
  return Math.abs(dx) > Math.abs(dy) * HORIZONTAL_BIAS ? 'x' : 'y'
}

/** Vuốt sang trái (dx < 0) → trang kế; sang phải → trang trước. */
export function decideSwipe(dx: number, elapsedMs: number): SwipeResult {
  const distance = Math.abs(dx)
  const velocity = distance / Math.max(1, elapsedMs)
  const enough =
    distance >= SWIPE_DISTANCE || (distance >= FAST_SWIPE_DISTANCE && velocity > FAST_SWIPE_VELOCITY)
  if (!enough) return null
  return dx < 0 ? 'next' : 'prev'
}

export interface MoveOutcome {
  axis: SwipeAxis | null
  /** true đúng một lần: lúc vừa khóa sang trục ngang. */
  lockedHorizontal: boolean
}

export interface SwipeTracker {
  /** Trả về false nếu bỏ qua (con trỏ phụ / nút chuột không phải nút trái). */
  start(pointerId: number, pointerType: string, button: number, x: number, y: number, t: number): boolean
  move(pointerId: number, x: number, y: number): MoveOutcome | null
  end(pointerId: number, x: number, y: number, t: number): SwipeResult
  cancel(pointerId?: number): void
  isTracking(): boolean
}

export function createSwipeTracker(): SwipeTracker {
  let active: { id: number; x: number; y: number; t: number; axis: SwipeAxis | null } | null = null

  return {
    start(pointerId, pointerType, button, x, y, t) {
      if (pointerType === 'mouse' && button !== 0) return false
      if (active) {
        // Có con trỏ thứ hai (vd. chụm 2 ngón) → hủy cử chỉ đang theo dõi.
        active = null
        return false
      }
      active = { id: pointerId, x, y, t, axis: null }
      return true
    },
    move(pointerId, x, y) {
      if (!active || active.id !== pointerId) return null
      let lockedHorizontal = false
      if (!active.axis) {
        active.axis = resolveAxis(x - active.x, y - active.y)
        lockedHorizontal = active.axis === 'x'
      }
      return { axis: active.axis, lockedHorizontal }
    },
    end(pointerId, x, y, t) {
      if (!active || active.id !== pointerId) return null
      const gesture = active
      active = null
      // Chưa khóa trục lúc nhả: dùng vị trí nhả để quyết định (vuốt rất nhanh).
      const axis = gesture.axis ?? resolveAxis(x - gesture.x, y - gesture.y)
      if (axis !== 'x') return null
      return decideSwipe(x - gesture.x, t - gesture.t)
    },
    cancel(pointerId) {
      if (!active) return
      if (pointerId === undefined || active.id === pointerId) active = null
    },
    isTracking() {
      return active !== null
    },
  }
}
