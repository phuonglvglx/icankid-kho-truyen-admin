import type { ImageBlock, StoryBlock, StoryPage, TextBlock } from '../../types/story.ts'
import { dominantRatio, imageRatio, inheritFrameRatios, isSameRatio, type BookLayout, type ImageDims } from './book/pageLayout.ts'

/**
 * Trang HIỂN THỊ của trình đọc (hàm thuần, kiểm thử được bằng node:test).
 *
 * Dữ liệu lưu trữ (`StoryPage` với các khối chữ/ảnh) KHÔNG bị sửa. Trình đọc của bé dựng từ đó một danh sách "trang hiển thị" ở tầng trình bày, theo
 * thứ tự kể chuyện (`sortOrder`; cùng sortOrder giữ thứ tự gốc) và theo hướng thật của ảnh (kích thước ảnh đã preload và decode, KHÔNG đoán theo tên tệp/URL).
 *
 * Mỗi ẢNH mở một "nhóm"; nhóm gồm ảnh đó và các khối chữ đứng SAU nó cho tới ảnh kế tiếp (hoặc hết trang). Chữ đứng TRƯỚC ảnh đầu tiên là nhóm riêng.
 *  - Chữ trước ảnh đầu tiên → một trang chữ riêng (không ghép vào ảnh sau nó).
 *  - Ảnh NGANG (hoặc vuông) + chữ của nó → MỘT trang 'photo-text': ảnh phía trên, chữ phía dưới. Mỗi ảnh một trang, không bao giờ gom nhiều ảnh vào một trang.
 *  - Ảnh DỌC + chữ của nó → hai trang: trang ảnh rồi trang chữ.
 *  - Ảnh không có chữ → một trang ảnh riêng (kể cả khi trang gốc có nhiều ảnh liên tiếp).
 *  - Chỉ chữ / trống → giữ một trang. Chưa biết kích thước ảnh (chưa decode) → nhóm ảnh + chữ đó giữ NGUYÊN một trang 'flow' (không đoán).
 *
 * Bất biến (có test): ghép các khối của các trang hiển thị cùng một trang gốc theo thứ tự cho đúng dãy khối đã sắp xếp của trang gốc — không mất,
 * không nhân đôi, không đổi thứ tự. Khối chữ chỉ có khoảng trắng không tạo trang/nhóm mới mà đi theo nhóm đang mở.
 */

export type DisplayVariant = 'flow' | 'photo-text'

export interface DisplayPage {
  /** Chỉ số trang gốc trong `story.pages` mà trang hiển thị này được dựng từ. */
  sourceIndex: number
  variant: DisplayVariant
  /** Các khối (đối tượng gốc, không sao chép) theo thứ tự hiển thị. */
  blocks: StoryBlock[]
}

export type ImageOrientation = 'landscape' | 'portrait'

/** Tỷ lệ rộng/cao dưới ngưỡng này là ảnh DỌC. Ảnh vuông và hơi đứng (≥ 0,95) tính là ngang để dùng bố cục ảnh-trên-chữ. */
export const PORTRAIT_MAX_RATIO = 0.95

/** Hướng của ảnh theo kích thước thật; null khi chưa biết/không hợp lệ (không đoán). */
export function imageOrientation(dims: ImageDims | null | undefined): ImageOrientation | null {
  const ratio = imageRatio(dims)
  if (ratio === null) return null
  return ratio < PORTRAIT_MAX_RATIO ? 'portrait' : 'landscape'
}

const isImage = (block: StoryBlock): block is ImageBlock => block.type === 'image'
/** Khối chữ có nội dung thật (khối chỉ có khoảng trắng không tính là chữ, giống soleImageRef). */
export const hasText = (block: StoryBlock): block is TextBlock => block.type === 'text' && block.content.trim() !== ''

/** Các khối theo `sortOrder`; cùng sortOrder giữ thứ tự gốc. Không đổi mảng đầu vào. */
export function sortedBlocks(page: Pick<StoryPage, 'blocks'>): StoryBlock[] {
  return page.blocks
    .map((block, index) => ({ block, index }))
    .sort((a, b) => a.block.sortOrder - b.block.sortOrder || a.index - b.index)
    .map(({ block }) => block)
}

/** Trang chỉ có chữ (không có ảnh, ít nhất một đoạn có nội dung): dùng giao diện trang chữ của trình đọc. */
export function isTextOnly(blocks: ReadonlyArray<StoryBlock>): boolean {
  return !blocks.some(isImage) && blocks.some(hasText)
}


interface Group {
  /** Ảnh mở nhóm; null = nhóm chữ đứng trước ảnh đầu tiên. */
  image: ImageBlock | null
  /** Mọi khối của nhóm theo thứ tự (ảnh nếu có, chữ, và khối chữ trắng đi theo). */
  blocks: StoryBlock[]
}

/**
 * Chia các khối đã sắp xếp thành nhóm: mỗi ảnh mở một nhóm gồm ảnh đó và các khối đứng sau nó cho tới ảnh kế tiếp. Chữ đứng trước ảnh đầu tiên là
 * nhóm riêng (nhóm không ảnh). Khối chữ trắng ở đầu trang không tạo nhóm chữ: chúng đi cùng ảnh đầu tiên (không bị mất).
 */
function groupBlocks(blocks: ReadonlyArray<StoryBlock>): Group[] {
  const groups: Group[] = []
  let leading: StoryBlock[] = []
  for (const block of blocks) {
    if (isImage(block)) {
      if (groups.length === 0 && leading.some(hasText)) {
        groups.push({ image: null, blocks: leading })
        leading = []
      }
      groups.push({ image: block, blocks: [...leading, block] })
      leading = []
    } else {
      const last = groups.at(-1)
      if (last) last.blocks.push(block)
      else leading.push(block)
    }
  }
  if (groups.length === 0) groups.push({ image: null, blocks: leading })
  return groups
}

/**
 * Dựng danh sách trang hiển thị từ các trang gốc. `getDims` tra kích thước ảnh theo tham chiếu (nguồn đáng tin: preloader.get(ref), kích thước đã
 * decode); thiếu/không hợp lệ thì KHÔNG phân loại ảnh đó (nhóm giữ nguyên một trang như trước).
 */
export function buildDisplayPages(
  pages: ReadonlyArray<Pick<StoryPage, 'blocks'>>,
  getDims: (ref: string) => ImageDims | null | undefined,
): DisplayPage[] {
  const out: DisplayPage[] = []
  pages.forEach((page, sourceIndex) => {
    const push = (variant: DisplayVariant, blocks: StoryBlock[]) => out.push({ sourceIndex, variant, blocks })
    for (const group of groupBlocks(sortedBlocks(page))) {
      const { image, blocks } = group
      if (image === null || !blocks.some(hasText)) {
        push('flow', blocks) // chỉ chữ / trống / chỉ ảnh
        continue
      }
      const orientation = imageOrientation(getDims(image.imageUrl))
      if (orientation === null) {
        push('flow', blocks) // chưa biết kích thước: không đoán
      } else if (orientation === 'landscape') {
        push('photo-text', blocks)
      } else {
        const at = blocks.indexOf(image) + 1
        push('flow', blocks.slice(0, at)) // trang ảnh dọc (hiển thị đầy đủ)
        push('flow', blocks.slice(at)) // trang chữ
      }
    }
  })
  return out
}

/* ------------------------------------------------------------------------------------------------------------------------------------------ *
 * Tỷ lệ khung RIÊNG của từng trang ảnh-ngang + chữ.
 *
 * react-pageflip chỉ có một kích thước khung cho cả sách; khung từng trang đổi được nhờ BookViewer dựng lại thư viện có kiểm soát (xem
 * book/BookViewer.tsx), điều khiển bởi `BookLayout.frameRatios`. Trước đây trang giấy (kể cả ảnh + chữ) kế thừa khung của trang ảnh gần nhất nên ảnh + chữ
 * bị ép vào khung quá rộng/quá cao. Nay mỗi trang 'photo-text' tự tính khung từ NỘI DUNG CỦA CHÍNH NÓ (tỷ lệ ảnh và lượng chữ), không phụ thuộc trang bên
 * cạnh; trang chữ thuần và trang không rõ kích thước vẫn kế thừa khung gần nhất (không có nội dung nào áp đặt khung, và để không dựng lại sách vô ích).
 * ------------------------------------------------------------------------------------------------------------------------------------------ */

/** Các khung (rộng/cao) trang ảnh-chữ được phép dùng, đã lượng tử hóa thô (cách nhau ≥ ~15%; thấp nhất là 3:4 như khung cổ điển: khung cao hơn nữa làm cả trang — ảnh lẫn chữ — nhỏ đi trên màn hình rộng, vì cỡ trang bị giới hạn bởi chiều cao): các trang gần nhau về nội dung dùng CHUNG một khung nên không dựng lại sách giữa chúng. */
export const PHOTO_TEXT_FRAME_STEPS: readonly number[] = [0.75, 0.9, 1.1, 1.25]
/** Khung của khung ảnh không "mỏng" hơn tỷ lệ này: ảnh panorama (vd. 10:1) nằm gọn, nguyên vẹn trong khung 2,2:1 thay vì thành một dải. */
export const FIGURE_MAX_RATIO = 2.2

/** Ước lượng chiều cao (đơn vị: bề rộng trang) của phần chữ ở cỡ chữ gọn của trang ảnh-chữ — khớp .reader-text--compact trong index.css. */
export const TEXT_CHARS_PER_LINE = 32
export const TEXT_LINE_HEIGHT = 0.078
export const TEXT_PARAGRAPH_GAP = 0.03
export const FIGURE_TEXT_GAP = 0.03
/** Đệm trên + dưới của trang giấy (đơn vị: bề rộng trang). */
export const PAGE_VERTICAL_PADDING = 0.09

/** Số dòng chữ ước lượng (xuống dòng thật được giữ, vì .reader-text dùng white-space: pre-line). */
function estimateLines(content: string): number {
  let lines = 0
  for (const segment of content.split('\n')) {
    const length = segment.trim().length
    if (length > 0) lines += Math.ceil(length / TEXT_CHARS_PER_LINE)
  }
  return lines
}

/** Chiều cao ước lượng của các đoạn chữ (đơn vị: bề rộng trang). Không có chữ → 0. */
export function estimateTextHeight(contents: ReadonlyArray<string>): number {
  const paragraphs = contents.map(estimateLines).filter((lines) => lines > 0)
  if (paragraphs.length === 0) return 0
  const lines = paragraphs.reduce((sum, n) => sum + n, 0)
  return lines * TEXT_LINE_HEIGHT + (paragraphs.length - 1) * TEXT_PARAGRAPH_GAP
}

/** Tỷ lệ rộng/cao của KHUNG chứa ảnh (không mỏng hơn FIGURE_MAX_RATIO). */
export const figureBoxRatio = (imageAspect: number): number => Math.min(imageAspect, FIGURE_MAX_RATIO)

/** Hạ tỷ lệ xuống bậc khung gần nhất không vượt quá nó (khung cao hơn một chút luôn đủ chỗ; thấp nhất là bậc đầu tiên). */
export function snapFrameRatio(ratio: number): number {
  let result = PHOTO_TEXT_FRAME_STEPS[0]
  for (const step of PHOTO_TEXT_FRAME_STEPS) if (step <= ratio + 1e-9) result = step
  return result
}

/**
 * Khung của một trang ảnh-ngang + chữ: đủ cao để ảnh chiếm TRỌN bề rộng trang (không bị thu nhỏ vì chữ) cộng phần chữ ước lượng, hạ xuống một bậc
 * trong PHOTO_TEXT_FRAME_STEPS. Chữ ngắn → khung rộng (ít khoảng trống); chữ vừa → khung cao vừa đủ; chữ dài → khung cao nhất (3:4), ảnh vẫn chiếm trọn bề rộng trang
 * còn chữ cuộn trong vùng riêng của nó.
 */
export function photoTextFrameRatio(imageAspect: number, contents: ReadonlyArray<string>): number {
  const needed = PAGE_VERTICAL_PADDING + 1 / figureBoxRatio(imageAspect) + FIGURE_TEXT_GAP + estimateTextHeight(contents)
  return snapFrameRatio(1 / needed)
}

/**
 * Áp khung RIÊNG của các trang 'photo-text' lên bố cục sách (kết quả của computeBookLayout):
 *  - trang ảnh (kind 'image') giữ nguyên khung của nó;
 *  - trang 'photo-text' có kích thước ảnh hợp lệ dùng `photoTextFrameRatio` (độc lập với trang bên cạnh);
 *  - trang còn lại kế thừa khung của trang có khung riêng gần nhất phía trước, rồi phía sau (cùng quy tắc `inheritFrameRatios` như trước).
 * Không có trang 'photo-text' nào có kích thước hợp lệ → trả về đúng `layout` đầu vào. Hàm thuần: không đổi `layout`.
 */
export function withPageFrames(
  layout: BookLayout,
  displayPages: ReadonlyArray<DisplayPage>,
  getDims: (ref: string) => ImageDims | null | undefined,
): BookLayout {
  let changed = false
  const own = displayPages.map((page, index): number | null => {
    if (layout.kinds[index] === 'image') return layout.frameRatios[index]
    if (page.variant !== 'photo-text') return null
    const image = page.blocks.find(isImage)
    const aspect = image ? imageRatio(getDims(image.imageUrl)) : null
    if (aspect === null) return null
    changed = true
    return photoTextFrameRatio(aspect, page.blocks.filter(hasText).map((block) => block.content))
  })
  if (!changed) return layout
  const frameRatios = inheritFrameRatios(own, layout.ratio)
  const ratio = layout.kinds.includes('image') ? layout.ratio : (dominantRatio(frameRatios)?.ratio ?? layout.ratio)
  const uniform = frameRatios.every((r) => isSameRatio(r, frameRatios[0]))
  return { ...layout, ratio, uniform, frameRatios, minRatio: Math.min(...frameRatios) }
}
