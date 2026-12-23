import { ResolvedImage } from '@/components/ResolvedImage'
import { isManagedImageRef } from '@/services/imageStore'
import { imageRatio } from './book/pageLayout'
import { figureBoxRatio, hasText, type DisplayPage } from './displayPages'
import { usePreloadedImages } from './preload/preloadedImagesContext'
import { ScrollableText } from './ScrollableText'
import { PreloadedImage } from './StoryBlock'

/** Ảnh lấp đầy khung ảnh (contain: không cắt, không méo). Khung có đúng tỷ lệ ảnh nên thường không có dải trống; ảnh cực dài thì có dải trống hai bên khung. */
const IMAGE_CLASS = 'absolute inset-0 h-full w-full object-contain'
/** Tỷ lệ dự phòng khi chưa đọc được kích thước ảnh (khớp hình minh họa có sẵn 4:3). */
const FALLBACK_RATIO = 4 / 3

/**
 * "Trang ảnh ngang + chữ" của trình đọc: MỖI ảnh một trang, ảnh LỚN phía trên theo đúng tỷ lệ thật, chữ của CHÍNH ảnh đó ngay dưới, cùng một trang.
 * Không cạnh nhau, không phủ chữ lên ảnh. Khung sách của trang này do chính nội dung quyết định (displayPages.withPageFrames): đủ cao để ảnh chiếm
 * trọn bề rộng trang cùng phần chữ; ảnh KHÔNG co lại khi chữ dài mà vùng chữ tự cuộn bên trong, có gợi ý "Đọc tiếp" ở đáy (ScrollableText). Chữ ngắn
 * thì cả cụm ảnh + chữ nằm giữa trang. Dùng lại PreloadedImage nên giữ ảnh đã preload (blob:), làm mới signed URL và khung báo lỗi. Chỉ trình đọc
 * của bé dùng component này (Preview Editor của admin không đổi).
 */
export function StoryPhotoTextPage({ page }: { page: Pick<DisplayPage, 'blocks'> }) {
  const preloaded = usePreloadedImages()
  const image = page.blocks.find((block) => block.type === 'image')
  const paragraphs = page.blocks.filter(hasText)
  // Khung ảnh theo tỷ lệ thật nhưng không mỏng hơn FIGURE_MAX_RATIO: ảnh panorama nằm gọn, nguyên vẹn trong khung (contain) thay vì co thành một dải.
  const ratio = figureBoxRatio((image?.type === 'image' && imageRatio(preloaded?.get(image.imageUrl))) || FALLBACK_RATIO)

  return (
    <div className="reader-photo-text" data-reader-layout="photo-text">
      {image?.type === 'image' && (
        <figure className="reader-photo-text__figure" style={{ '--ar': ratio } as React.CSSProperties} data-reader-figure="">
          {preloaded ? (
            <PreloadedImage lookup={preloaded} imageRef={image.imageUrl} alt={image.alt} className={IMAGE_CLASS} managed={isManagedImageRef(image.imageUrl)} />
          ) : (
            <ResolvedImage src={image.imageUrl} alt={image.alt} width={800} height={600} className={IMAGE_CLASS} />
          )}
        </figure>
      )}
      <ScrollableText wrapClassName="reader-photo-text__wrap" className="reader-photo-text__text" data-reader-text="">
        {paragraphs.map((block) => (
          <p key={block.id} className="reader-text reader-text--compact">
            {block.content}
          </p>
        ))}
      </ScrollableText>
    </div>
  )
}
