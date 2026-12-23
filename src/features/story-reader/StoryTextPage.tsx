import { hasText, sortedBlocks, type DisplayPage } from './displayPages'
import { ScrollableText } from './ScrollableText'

/**
 * "Trang chữ" của trình đọc của bé: trang chỉ có chữ (kể cả trang chữ tách ra từ trang có ảnh). Nền giấy do khung sách (.book-page) đảm bảo;
 * chữ lớn theo bề rộng THẬT của trang (đơn vị cqw trong .reader-text-page, không theo khung nhìn), cách mép thoáng, dòng giãn dễ đọc, căn giữa
 * theo chiều dọc khi ngắn (không để khoảng trống lệch xuống đáy) và cuộn trong trang khi dài, có gợi ý "Đọc tiếp" ở đáy (ScrollableText).
 * Preview Editor của admin vẫn dùng StoryPage/StoryBlock.
 */
export function StoryTextPage({ page }: { page: Pick<DisplayPage, 'blocks'> }) {
  const paragraphs = sortedBlocks(page).filter(hasText)
  return (
    <div className="reader-text-page" data-reader-layout="text">
      <ScrollableText wrapClassName="reader-text-page__wrap" className="reader-text-page__scroll">
        <div className="reader-text-page__body">
          {paragraphs.map((block) => (
            <p key={block.id} className="reader-text">
              {block.content}
            </p>
          ))}
        </div>
      </ScrollableText>
    </div>
  )
}
