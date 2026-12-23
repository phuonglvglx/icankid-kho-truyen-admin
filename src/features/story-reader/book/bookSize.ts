/** Tỉ lệ khung trang sách mặc định: rộng 3 : cao 4 (truyện không có trang ảnh). Truyện có trang ảnh dùng tỷ lệ của ảnh (pageLayout.ts). */
export const BOOK_RATIO = 3 / 4
/** Sàn chiều cao vùng chứa sách (px) — khớp `min-height: 11rem` của .book-stage. */
export const MIN_STAGE_HEIGHT = 176
/** Cạnh rộng tối thiểu (px) — nhỏ hơn thì thư viện không dựng được. */
export const MIN_BOOK_WIDTH = 120
/** Chênh lệch (px) dưới mức này coi như không đổi, tránh dựng lại sách vì nhiễu. */
export const SIZE_TOLERANCE = 2

export interface BookSize {
  width: number
  height: number
}

/**
 * Tính khung sách tỷ lệ `ratio` (rộng/cao, mặc định 3:4) lớn nhất nằm gọn trong vùng availW × availH.
 * Trả về null khi chưa đo được (vùng rỗng), tỷ lệ không hợp lệ hoặc khung rộng dưới MIN_BOOK_WIDTH.
 */
export function fitBook(availW: number, availH: number, ratio: number = BOOK_RATIO): BookSize | null {
  if (!(availW > 0) || !(availH > 0) || !(ratio > 0) || !Number.isFinite(ratio)) return null
  const width = Math.floor(Math.min(availW, availH * ratio))
  if (width < MIN_BOOK_WIDTH) return null
  return { width, height: Math.floor(width / ratio) }
}

/**
 * Chiều cao tối thiểu (px) của vùng chứa để khung tỷ lệ `ratio` luôn có chiều rộng ≥ MIN_BOOK_WIDTH. Ảnh dọc dài (tỷ lệ nhỏ) cần vùng cao
 * hơn sàn 11rem, nếu không fitBook trả null và sách biến mất.
 */
export function minStageHeight(ratio: number): number {
  if (!(ratio > 0) || !Number.isFinite(ratio)) return MIN_STAGE_HEIGHT
  return Math.max(MIN_STAGE_HEIGHT, Math.ceil(MIN_BOOK_WIDTH / ratio))
}

export function isSameSize(a: BookSize | null, b: BookSize | null): boolean {
  if (a === null || b === null) return a === b
  return Math.abs(a.width - b.width) < SIZE_TOLERANCE && Math.abs(a.height - b.height) < SIZE_TOLERANCE
}

/** Số trang ở hai bên trang hiện tại được dựng nội dung thật. */
export const LIVE_PAGE_RADIUS = 2

/** Trang nào được dựng nội dung thật (trang hiện tại ± radius). */
export function isLivePage(index: number, current: number, radius: number = LIVE_PAGE_RADIUS): boolean {
  return Math.abs(index - current) <= radius
}

/** Thời gian lật mục tiêu (ms) mà bé nhìn thấy. */
export const TARGET_FLIP_MS = 600

/**
 * page-flip tính thời gian thực = flippingTime × (quãng đường / 1000 px) khi quãng đường < 1000 px
 * (quãng đường ≈ 2 × chiều rộng trang). Bù lại để sách nhỏ trên điện thoại vẫn lật ~600 ms thay vì ~350 ms.
 */
export function flippingTimeFor(pageWidth: number, target: number = TARGET_FLIP_MS): number {
  const path = Math.min(1000, Math.max(1, 2 * pageWidth))
  return Math.round((target * 1000) / path)
}
