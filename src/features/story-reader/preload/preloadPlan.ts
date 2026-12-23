import type { StoryPage } from '../../../types/story.ts'

/**
 * Kế hoạch preload của một truyện: ảnh nào cần tải và ảnh nào thuộc trang nào. Hàm thuần, không phụ thuộc React/DOM.
 * Tiến độ tính theo TRANG: trang không có ảnh hoàn tất ngay; trang có ảnh hoàn tất khi TẤT CẢ ảnh của nó đã xong.
 */

export interface PreloadPlan {
  /** Tham chiếu ảnh duy nhất (bỏ trùng), theo thứ tự xuất hiện đầu tiên khi đọc từ trang đầu tới trang cuối. */
  refs: string[]
  /** Với mỗi trang (đúng thứ tự trang): các tham chiếu ảnh duy nhất của trang đó. Trang chỉ có chữ → mảng rỗng. */
  pageRefs: string[][]
}

export type RefStatus = 'pending' | 'loading' | 'done' | 'failed'

export interface PreloadProgress {
  pagesTotal: number
  /** Số trang đã hoàn tất (mọi ảnh của trang đã tải và decode xong). */
  pagesDone: number
  /** Số trang có ít nhất một ảnh đã lỗi (sau khi hết lượt thử). */
  pagesFailed: number
  /** Số ảnh duy nhất cần tải. */
  imagesTotal: number
  imagesDone: number
  imagesFailed: number
}

/** Dựng kế hoạch từ các trang truyện. Khối ảnh được đọc theo sortOrder, giống thứ tự StoryPage hiển thị. */
export function buildPreloadPlan(pages: ReadonlyArray<Pick<StoryPage, 'blocks'>>): PreloadPlan {
  const seen = new Set<string>()
  const refs: string[] = []
  const pageRefs = pages.map((page) => {
    const own = new Set<string>()
    const blocks = [...page.blocks].sort((a, b) => a.sortOrder - b.sortOrder)
    for (const block of blocks) {
      if (block.type !== 'image') continue
      const ref = block.imageUrl
      if (!ref || !ref.trim()) continue
      own.add(ref)
      if (!seen.has(ref)) {
        seen.add(ref)
        refs.push(ref)
      }
    }
    return [...own]
  })
  return { refs, pageRefs }
}

/** Tiến độ theo trang/ảnh từ trạng thái từng ảnh. Ảnh chưa có trạng thái được coi là 'pending'. */
export function computeProgress(plan: PreloadPlan, status: ReadonlyMap<string, RefStatus>): PreloadProgress {
  let pagesDone = 0
  let pagesFailed = 0
  for (const refs of plan.pageRefs) {
    let allDone = true
    let anyFailed = false
    for (const ref of refs) {
      const s = status.get(ref) ?? 'pending'
      if (s !== 'done') allDone = false
      if (s === 'failed') anyFailed = true
    }
    if (allDone) pagesDone++
    if (anyFailed) pagesFailed++
  }
  let imagesDone = 0
  let imagesFailed = 0
  for (const ref of plan.refs) {
    const s = status.get(ref)
    if (s === 'done') imagesDone++
    else if (s === 'failed') imagesFailed++
  }
  return {
    pagesTotal: plan.pageRefs.length,
    pagesDone,
    pagesFailed,
    imagesTotal: plan.refs.length,
    imagesDone,
    imagesFailed,
  }
}
