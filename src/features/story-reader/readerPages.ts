import type { ImageBlock, StoryBlock, StoryPage } from '../../types/story.ts'
import type { ImageDims } from './book/pageLayout.ts'
import { buildDisplayPages, hasText, sortedBlocks, type DisplayPage } from './displayPages.ts'
import { pageSpeechText } from './speech/pageSpeech.ts'

/**
 * Trang của TRÌNH ĐỌC: sách chỉ hiển thị HÌNH ẢNH, chữ chỉ dùng cho giọng đọc (TTS). Hàm thuần, kiểm thử được bằng node:test.
 *
 * Dữ liệu lưu trữ (`StoryPage` với khối chữ/ảnh) KHÔNG bị sửa. Từ đó dựng danh sách `ReaderPage`:
 *  - mỗi ẢNH là một trang riêng chỉ chứa ảnh đó (không chữ, không khoảng trống dành cho chữ), theo thứ tự `sortOrder` (cùng sortOrder giữ thứ tự gốc);
 *  - `speechText` là chữ mà nút "Nghe" của trang đó đọc, KHÔNG BAO GIỜ gồm `alt` của ảnh.
 *
 * Quy tắc gán chữ → trang ảnh (xác định, không mất, không nhân đôi, không đổi thứ tự đọc):
 *  1. Chữ đứng SAU một ảnh (cho tới ảnh kế tiếp hoặc hết trang gốc) thuộc về ảnh đó.
 *  2. Chữ đứng TRƯỚC ảnh đầu tiên của cùng trang gốc thuộc về ảnh đầu tiên đó (được đọc trước chữ của chính ảnh).
 *  3. Trang gốc KHÔNG có ảnh nào (chỉ chữ) không còn hiển thị: chữ của nó gắn vào trang ảnh LIỀN TRƯỚC (đọc sau chữ của trang đó). Nếu chưa có trang ảnh nào
 *     phía trước (trang chữ nằm đầu truyện) thì gắn vào trang ảnh ĐẦU TIÊN, đọc trước chữ của nó. Ghép `speechText` của mọi trang theo thứ tự luôn ra đúng
 *     dãy chữ của truyện theo thứ tự trang gốc và `sortOrder`.
 *  4. Trang gốc trống (không khối nào, hoặc chỉ khoảng trắng) không hiển thị và không có gì để đọc.
 *  5. Truyện KHÔNG có ảnh nào: không còn gì để hiển thị ngoài chữ nên giữ nguyên các trang chữ như trước (mỗi trang gốc một trang, chữ của nó là chữ đọc).
 *
 * Chữ của MỖI trang gốc được sắp theo `sortOrder` trong CHÍNH trang gốc đó (sortOrder không có nghĩa xuyên trang), giống `pageSpeechText`.
 */

export interface ReaderPage extends DisplayPage {
  /** Chữ nút "Nghe" đọc cho trang này (các đoạn nối bằng xuống dòng); rỗng = không có gì để đọc. */
  speechText: string
}

const isImage = (block: StoryBlock): block is ImageBlock => block.type === 'image'

/** Truyện có ít nhất một ảnh (khối ảnh có tham chiếu) hay không. */
export const storyHasImages = (pages: ReadonlyArray<Pick<StoryPage, 'blocks'>>): boolean => pages.some((page) => page.blocks.some(isImage))

/**
 * Chữ của trang dành cho TRÌNH ĐỌC MÀN HÌNH (đưa vào DOM bằng lớp visually-hidden, không hiển thị trên màn hình): từng đoạn của `speechText` — đúng chữ mà
 * giọng đọc (TTS) dùng, KHÔNG phải `alt` của ảnh. Trang đã hiển thị chữ thật (truyện không có ảnh nào giữ trang chữ) thì trả về [] để không bị đọc hai lần;
 * trang không có chữ cũng trả về [].
 */
export function readerPageAccessibleText(page: Pick<ReaderPage, 'blocks' | 'speechText'> | null | undefined): string[] {
  if (!page || page.blocks.some((block) => block.type === 'text')) return []
  return page.speechText.split('\n').filter((line) => line !== '')
}

export function buildReaderPages(
  pages: ReadonlyArray<Pick<StoryPage, 'blocks'>>,
  getDims: (ref: string) => ImageDims | null | undefined,
): ReaderPage[] {
  if (!storyHasImages(pages)) {
    // Quy tắc 5: truyện toàn chữ giữ nguyên trang chữ.
    return buildDisplayPages(pages, getDims).map((page) => ({ ...page, speechText: pageSpeechText(page) }))
  }

  const out: ReaderPage[] = []
  /** Chữ (đã cắt, bỏ rỗng) của từng trang ảnh, đúng thứ tự đọc. */
  const texts: string[][] = []
  /** Chữ của trang chỉ-chữ nằm trước mọi trang ảnh: sẽ đọc trước chữ của ảnh đầu tiên. */
  let carry: string[] = []

  pages.forEach((page, sourceIndex) => {
    const sorted = sortedBlocks(page)
    const pageTexts = (blocks: ReadonlyArray<StoryBlock>) => blocks.filter(hasText).map((block) => block.content.trim())
    const firstImage = sorted.findIndex(isImage)

    if (firstImage === -1) {
      // Quy tắc 3/4: trang không ảnh. Gắn chữ vào trang ảnh liền trước, hoặc giữ lại để đọc trước chữ của ảnh đầu tiên.
      const own = pageTexts(sorted)
      if (texts.length > 0) texts[texts.length - 1].push(...own)
      else carry.push(...own)
      return
    }

    // Quy tắc 2: chữ trước ảnh đầu tiên của trang → ảnh đầu tiên (sau chữ mang từ các trang chỉ-chữ đầu truyện nếu có).
    let pending = [...carry, ...pageTexts(sorted.slice(0, firstImage))]
    carry = []
    for (const block of sorted.slice(firstImage)) {
      if (isImage(block)) {
        out.push({ sourceIndex, variant: 'flow', blocks: [block], speechText: '' })
        texts.push(pending)
        pending = []
      } else if (hasText(block)) {
        // Quy tắc 1: chữ sau ảnh thuộc về ảnh đó (đã có ít nhất một ảnh vì vòng lặp bắt đầu từ ảnh đầu tiên).
        texts[texts.length - 1].push(block.content.trim())
      }
    }
  })

  return out.map((page, index) => ({ ...page, speechText: texts[index].join('\n') }))
}
