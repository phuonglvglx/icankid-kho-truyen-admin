import {
  MAX_IMAGE_ASPECT_RATIO,
  MIN_IMAGE_DISPLAY_POINTS,
  MIN_IMAGE_PAGE_AREA_RATIO,
  MIN_IMAGE_PIXELS,
  MAX_REPEATED_AREA_RATIO,
  REPEATED_IMAGE_MIN_PAGES,
} from './limits.ts'
import { fingerprintDistance, SAME_IMAGE_DISTANCE } from './imageAnalysis.ts'
import type { ImageCandidate } from './types.ts'

/**
 * Chọn ảnh nhúng đáng giữ: bỏ ảnh quá nhỏ, đường kẻ, ảnh trang trí. Hàm thuần.
 * Kết quả theo thứ tự đọc (trên xuống, trái sang phải).
 */
export function selectEmbeddedImages(
  candidates: ImageCandidate[],
  page: { width: number; height: number },
): { selected: ImageCandidate[]; skipped: number } {
  const pageArea = Math.max(1, page.width * page.height)
  const seenKeys = new Set<string>()
  const selected: ImageCandidate[] = []
  let skipped = 0
  for (const c of candidates) {
    const long = Math.max(c.width, c.height)
    const short = Math.max(Math.min(c.width, c.height), 0.0001)
    const tooSmall =
      c.pixelWidth < MIN_IMAGE_PIXELS ||
      c.pixelHeight < MIN_IMAGE_PIXELS ||
      c.width < MIN_IMAGE_DISPLAY_POINTS ||
      c.height < MIN_IMAGE_DISPLAY_POINTS ||
      (c.width * c.height) / pageArea < MIN_IMAGE_PAGE_AREA_RATIO
    const stripe = long / short > MAX_IMAGE_ASPECT_RATIO
    if (tooSmall || stripe || seenKeys.has(c.key)) {
      skipped++
      continue
    }
    seenKeys.add(c.key) // cùng một ảnh được vẽ nhiều lần trên trang: chỉ lấy một
    selected.push(c)
  }
  selected.sort((a, b) => a.y - b.y || a.x - b.x)
  return { selected, skipped }
}

export interface RepeatEntry {
  fingerprint: string
  pageNumber: number
  /** Vị trí và kích thước trên trang, tính theo TỶ LỆ của trang (0–1). */
  placement: { x: number; y: number; width: number; height: number }
}

const SAME_PLACEMENT_TOLERANCE = 0.04

const samePlacement = (a: RepeatEntry['placement'], b: RepeatEntry['placement']): boolean =>
  Math.abs(a.x - b.x) <= SAME_PLACEMENT_TOLERANCE &&
  Math.abs(a.y - b.y) <= SAME_PLACEMENT_TOLERANCE &&
  Math.abs(a.width - b.width) <= SAME_PLACEMENT_TOLERANCE &&
  Math.abs(a.height - b.height) <= SAME_PLACEMENT_TOLERANCE

/**
 * Nhận ra hình trang trí LẶP LẠI (logo, huy hiệu, số trang dạng ảnh). Rất thận trọng vì loại nhầm một hình truyện thật tệ hơn
 * bỏ sót một logo (admin xóa logo trong editor rất dễ). Một hình chỉ bị loại khi TẤT CẢ đều đúng:
 *  - gần như giống hệt (dấu vân tay) ở ≥ 3 trang VÀ ≥ một nửa số trang;
 *  - luôn đặt ở CÙNG vị trí, CÙNG cỡ trên trang;
 *  - nhỏ: chiếm không quá 25% diện tích trang (ảnh nền/minh họa lớn lặp lại thì giữ).
 * Trả về chỉ số các mục bị coi là lặp lại.
 */
export function findRepeatedImages(entries: readonly RepeatEntry[], pageCount: number): Set<number> {
  const clusters: Array<{ indexes: number[]; pages: Set<number> }> = []
  entries.forEach((entry, index) => {
    const cluster = clusters.find((c) =>
      c.indexes.some((i) => {
        const other = entries[i]
        return fingerprintDistance(other.fingerprint, entry.fingerprint) <= SAME_IMAGE_DISTANCE && samePlacement(other.placement, entry.placement)
      }),
    )
    if (cluster) {
      cluster.indexes.push(index)
      cluster.pages.add(entry.pageNumber)
    } else {
      clusters.push({ indexes: [index], pages: new Set([entry.pageNumber]) })
    }
  })
  const threshold = Math.max(REPEATED_IMAGE_MIN_PAGES, Math.ceil(pageCount * 0.5))
  const repeated = new Set<number>()
  for (const cluster of clusters) {
    if (cluster.pages.size < threshold) continue
    const small = cluster.indexes.every((i) => entries[i].placement.width * entries[i].placement.height <= MAX_REPEATED_AREA_RATIO)
    if (small) cluster.indexes.forEach((i) => repeated.add(i))
  }
  return repeated
}
