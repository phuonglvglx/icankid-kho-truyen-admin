import { isSameRatio } from './pageLayout.ts'

/**
 * Quyết định thuần (không phụ thuộc React/DOM, kiểm thử được bằng node:test) của BookViewer: lệnh nào gửi cho thư viện page-flip, và khi
 * nào phải dựng lại thư viện vì khung sách đổi tỷ lệ. Phần React chỉ thi hành các quyết định này.
 */

/** Chờ tối đa bấy nhiêu ms cho instance mới sẵn sàng (hoặc instance cũ nghỉ) rồi hoán đổi luôn: không bao giờ kẹt ở trạng thái giữ lệnh. */
export const FRAME_SWITCH_TIMEOUT_MS = 3000

export type LibCommand = 'none' | 'flipNext' | 'flipPrev' | 'turnToPage' | 'wait'

export interface LibCommandInput {
  /** Trang thư viện đã được ra lệnh tới (không phải trang đang hiển thị giữa chừng). */
  from: number
  /** Trang đích. */
  target: number
  pageCount: number
  /** `getState()` thực tế của thư viện ('read' = đang nghỉ). KHÔNG suy ra từ sự kiện changeState (có thể đến trước khi getState() về 'read'). */
  libState: string
  reducedMotion: boolean
  /** Số trang mỗi lần lật: 1 (một trang) hoặc 2 (spread hai trang: mỗi lần lật sang spread kế, chỉ số trang trái tăng/giảm 2). Mặc định 1. */
  step?: number
}

/**
 * Lệnh tiếp theo cho thư viện.
 *  - Lật từng trang/spread (±step, step = 1 hoặc 2) bằng flipNext/flipPrev, kể cả khi đang lật: thư viện tự hoàn tất hiệu ứng đang chạy rồi lật tiếp, bấm nhanh không mất lượt.
 *  - turnToPage (tức thì, không hiệu ứng) CHỈ khi thư viện đã nghỉ: gọi lúc đang lật làm hỏng chỉ số trang — hiệu ứng kết thúc còn gọi
 *    turnToNextPage nên đi quá trang cuối và ném TypeError trong requestAnimationFrame. Khi đó trả 'wait': chờ nghỉ rồi hỏi lại.
 *  - Giảm chuyển động: luôn tức thì (turnToPage), cũng chỉ khi đã nghỉ.
 *  - Trang đích ngoài [0, pageCount-1] hoặc trùng trang hiện tại → 'none'.
 */
export function nextLibCommand({ from, target, pageCount, libState, reducedMotion, step = 1 }: LibCommandInput): LibCommand {
  if (target === from) return 'none'
  if (!Number.isInteger(target) || target < 0 || target >= pageCount) return 'none'
  const resting = libState === 'read'
  if (reducedMotion) return resting ? 'turnToPage' : 'wait'
  if (target === from + step) return 'flipNext'
  if (target === from - step) return 'flipPrev'
  return resting ? 'turnToPage' : 'wait'
}

export interface FramePlanInput {
  /** Tỷ lệ khung của instance đang hiển thị. */
  activeRatio: number
  /** Tỷ lệ khung mà trang đích muốn có. */
  wantRatio: number
  /** Dựng được cả hai khung từ vùng chứa hiện tại (fitBook không trả null). Không → coi như không cần đổi khung (không giữ lệnh). */
  canSwitch: boolean
  /** Trang mà instance đang hiển thị đang NGHỈ ở đó; null = chưa nghỉ (đang lật / chưa sẵn sàng). */
  restPage: number | null
}

export interface FramePlan {
  /** Trang đích cần khung khác khung hiện tại. */
  mismatch: boolean
  /** Instance đang hiển thị KHÔNG nhận lệnh lật mới (khung cũ đứng yên tới lúc hoán đổi). */
  hold: boolean
  /** Instance cần chuẩn bị sẵn: khung mới, bắt đầu ĐÚNG trang đang hiển thị (người đọc không thấy khung sai tỷ lệ). null = chưa tới lúc / không cần. */
  build: { ratio: number; startPage: number } | null
}

/**
 * Kế hoạch đổi khung (chế độ "pre"): khi trang đích cần khung khác, giữ khung cũ đứng yên, dựng khung mới tại trang đang hiển thị, đợi
 * nó sẵn sàng rồi hoán đổi và lật tới trang đích TRONG khung mới. Hàm thuần của trạng thái nên không thể "kẹt" hay lặp: sau hoán đổi tỷ lệ
 * đang hiển thị bằng tỷ lệ trang đích → mismatch = false.
 */
export function planFrame({ activeRatio, wantRatio, canSwitch, restPage }: FramePlanInput): FramePlan {
  const mismatch = canSwitch && !isSameRatio(wantRatio, activeRatio)
  return { mismatch, hold: mismatch, build: mismatch && restPage !== null ? { ratio: wantRatio, startPage: restPage } : null }
}

/** Khóa instance: đổi ratio/cỡ/thế hệ/trang bắt đầu/chế độ hai trang → React dựng lại thư viện (size="fixed" bỏ qua đổi prop). Thế hệ tăng dần nên không bao giờ trùng khóa cũ. */
export const frameKey = (ratio: number, width: number, height: number, generation: number, start: string, spread = false): string =>
  `${ratio.toFixed(4)}:${width}x${height}:g${generation}:${start}${spread ? ':2p' : ''}`
