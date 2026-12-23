import type { StoryPage } from '../../../types/story.ts'

/**
 * Bố cục sách theo nội dung truyện (hàm thuần, không phụ thuộc React/DOM nên kiểm thử được bằng node:test).
 *
 * "Trang ảnh" = trang có ĐÚNG MỘT block ảnh và không có chữ: ảnh chính là trang (khung sách theo tỷ lệ ảnh, không giấy/viền/padding).
 * Mọi trang khác (chữ, chữ + ảnh, nhiều ảnh, trống) là "trang giấy" như cũ.
 *
 * `ratio` là tỷ lệ CHỦ ĐẠO của truyện (khung mặc định/dự phòng, khung chờ tải):
 *  - có trang ảnh: tỷ lệ trung vị của nhóm trang ảnh có tỷ lệ gần nhau (dung sai 3%); nếu các trang ảnh lệch nhau hơn dung sai, chọn nhóm
 *    đông nhất (hòa → nhóm chứa trang ảnh đầu tiên);
 *  - không có trang ảnh: 3:4 như trước.
 *
 * react-pageflip chỉ có MỘT kích thước cho cả sách, nên khung từng trang (`frameRatios[i]`, tỷ lệ khung mà trang i muốn có) khác nhau chỉ được thực
 * hiện bằng cách BookViewer dựng lại thư viện (remount có kiểm soát, Giai đoạn B1) khi chuyển giữa hai trang có khung khác nhau quá dung sai;
 * truyện đồng tỷ lệ nên không bao giờ remount:
 *  - trang ảnh trong dung sai 3% so với tỷ lệ chủ đạo → đúng `ratio` (giữ nguyên khung của Giai đoạn A);
 *  - trang ảnh còn lại (lệch hướng/tỷ lệ) → tỷ lệ riêng của ảnh (đã kẹp);
 *  - trang giấy, hoặc trang ảnh chưa biết kích thước → kế thừa tỷ lệ của trang ảnh gần nhất PHÍA TRƯỚC (rồi phía sau, rồi `ratio`), để mỗi
 *    trang luôn có đúng một khung bất kể đi tới từ hướng nào.
 */

export type PageKind = 'image' | 'paper'

/** Tỷ lệ rộng/cao mặc định khi truyện không có trang ảnh. */
export const PAPER_RATIO = 3 / 4
/** Tỷ lệ dùng khi có trang ảnh nhưng KHÔNG trang nào cho biết kích thước hợp lệ (cùng tỷ lệ với hình minh họa có sẵn). */
export const UNKNOWN_IMAGE_RATIO = 4 / 3
/** Hai tỷ lệ coi là "gần nhau" khi lệch tương đối không quá 3%. */
export const RATIO_TOLERANCE = 0.03
/** Giới hạn tỷ lệ khung sách (ảnh cực dài/cực bẹt vẫn hiển thị đủ nhưng bị contain trong khung đã kẹp). */
export const MIN_RATIO = 0.5
export const MAX_RATIO = 2

export interface ImageDims {
  width?: number | null
  height?: number | null
}

export interface BookLayout {
  /** rộng / cao của khung sách, đã kẹp trong [MIN_RATIO, MAX_RATIO]. */
  ratio: number
  /** Loại từng trang, đúng thứ tự trang. */
  kinds: PageKind[]
  /** Tham chiếu ảnh của từng trang ảnh (null với trang giấy). */
  imageRefs: Array<string | null>
  /** true khi mọi trang ảnh có kích thước hợp lệ đều nằm trong nhóm tỷ lệ được chọn (hoặc không có trang ảnh). */
  uniform: boolean
  /** Tỷ lệ khung mà TỪNG trang muốn có (đúng thứ tự trang, đã kẹp). Truyện đồng tỷ lệ: mọi phần tử bằng `ratio`. */
  frameRatios: number[]
  /** Tỷ lệ nhỏ nhất trong `frameRatios` (khung cao nhất): dùng tính chiều cao tối thiểu của vùng chứa cho cả truyện. */
  minRatio: number
}

/** Tham chiếu ảnh của trang nếu là "trang ảnh", ngược lại null. */
export function soleImageRef(page: Pick<StoryPage, 'blocks'>): string | null {
  let ref: string | null = null
  let images = 0
  for (const block of page.blocks) {
    if (block.type === 'image') {
      images++
      ref = block.imageUrl
    } else if (block.content.trim() !== '') {
      return null // có chữ (kể cả chú thích) → trang giấy
    }
  }
  if (images !== 1 || ref === null || ref.trim() === '') return null
  return ref
}

/** rộng/cao hợp lệ, hoặc null khi thiếu / không phải số hữu hạn dương. */
export function imageRatio(dims: ImageDims | null | undefined): number | null {
  const w = dims?.width
  const h = dims?.height
  if (typeof w !== 'number' || typeof h !== 'number') return null
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const ratio = w / h
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null
}

export const clampRatio = (ratio: number): number => Math.min(Math.max(ratio, MIN_RATIO), MAX_RATIO)

const isNear = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) / b <= tolerance

/** Hai tỷ lệ khung coi là CÙNG một khung (không cần dựng lại sách) khi lệch tương đối không quá `tolerance`. */
export const isSameRatio = (a: number, b: number, tolerance: number = RATIO_TOLERANCE): boolean => isNear(a, b, tolerance)

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Chọn nhóm tỷ lệ chủ đạo: với mỗi tỷ lệ làm tâm, nhóm = các tỷ lệ lệch ≤ tolerance so với tâm; lấy nhóm đông nhất (hòa → tâm xuất hiện
 * sớm nhất). Trả về tỷ lệ trung vị của nhóm và số phần tử trong nhóm.
 */
export function dominantRatio(ratios: number[], tolerance: number = RATIO_TOLERANCE): { ratio: number; size: number } | null {
  let best: number[] | null = null
  for (const center of ratios) {
    const group = ratios.filter((r) => isNear(r, center, tolerance))
    if (best === null || group.length > best.length) best = group
  }
  return best === null ? null : { ratio: median(best), size: best.length }
}

/**
 * Điền tỷ lệ cho trang không có tỷ lệ riêng (null): lấy của trang có tỷ lệ gần nhất phía trước, không có thì phía sau, không có nữa thì
 * `fallback`. Hàm thuần: không đổi mảng đầu vào.
 */
export function inheritFrameRatios(own: ReadonlyArray<number | null>, fallback: number): number[] {
  const out: number[] = []
  let previous: number | null = null
  for (const r of own) {
    if (r !== null) previous = r
    out.push(previous ?? Number.NaN)
  }
  let next: number | null = null
  for (let i = own.length - 1; i >= 0; i--) {
    const r = own[i]
    if (r !== null) next = r
    if (Number.isNaN(out[i])) out[i] = next ?? fallback
  }
  return out
}

const minOf = (values: readonly number[], fallback: number): number => (values.length === 0 ? fallback : Math.min(...values))

/**
 * Tính bố cục sách. `getDims` tra kích thước ảnh theo tham chiếu (nguồn: preloader.get(ref)); thiếu/không hợp lệ thì trang ảnh đó
 * không tham gia tính tỷ lệ. Không trang nào có kích thước hợp lệ → UNKNOWN_IMAGE_RATIO.
 */
export function computeBookLayout(
  pages: ReadonlyArray<Pick<StoryPage, 'blocks'>>,
  getDims: (ref: string) => ImageDims | null | undefined,
  tolerance: number = RATIO_TOLERANCE,
): BookLayout {
  const imageRefs = pages.map(soleImageRef)
  const kinds: PageKind[] = imageRefs.map((ref) => (ref === null ? 'paper' : 'image'))
  const uniformLayout = (ratio: number): BookLayout => ({ ratio, kinds, imageRefs, uniform: true, frameRatios: kinds.map(() => ratio), minRatio: ratio })
  if (!kinds.includes('image')) return uniformLayout(PAPER_RATIO)

  const own: Array<number | null> = imageRefs.map((ref) => (ref === null ? null : imageRatio(getDims(ref))))
  const known = own.filter((r): r is number => r !== null)
  const dominant = dominantRatio(known, tolerance)
  if (dominant === null) return uniformLayout(UNKNOWN_IMAGE_RATIO)

  const ratio = clampRatio(dominant.ratio)
  // Trang trong dung sai của tỷ lệ chủ đạo dùng đúng tỷ lệ chủ đạo (cùng một khung); trang lệch hướng/tỷ lệ có khung riêng.
  const frameOwn = own.map((r) => (r === null ? null : isNear(r, dominant.ratio, tolerance) ? ratio : clampRatio(r)))
  const frameRatios = inheritFrameRatios(frameOwn, ratio)
  return { ratio, kinds, imageRefs, uniform: dominant.size === known.length, frameRatios, minRatio: minOf(frameRatios, ratio) }
}
