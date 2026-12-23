import { ResolvedImage } from '@/components/ResolvedImage'
import { isManagedImageRef } from '@/services/imageStore'
import { PreloadedImage } from './StoryBlock'
import { usePreloadedImages } from './preload/preloadedImagesContext'

/** Ảnh lấp đầy khung trang theo tỷ lệ thật (contain: không cắt, không méo). Khung không có giấy/viền/padding (.book-page--image). */
const IMAGE_PAGE_CLASS = 'h-full w-full object-contain'

/**
 * "Trang ảnh": trang chỉ có một ảnh, ảnh chính là trang truyện (xem book/pageLayout.ts). Dùng lại PreloadedImage của StoryBlock nên giữ
 * nguyên ảnh đã preload (blob:), làm mới signed URL khi hết hạn và khung báo lỗi. Chỉ trình đọc của bé dùng component này;
 * Preview Editor của admin vẫn dùng StoryPage/StoryBlock.
 */
export function StoryImagePage({ imageRef, alt }: { imageRef: string; alt: string }) {
  const preloaded = usePreloadedImages()
  if (preloaded) {
    return <PreloadedImage lookup={preloaded} imageRef={imageRef} alt={alt} className={IMAGE_PAGE_CLASS} managed={isManagedImageRef(imageRef)} />
  }
  return <ResolvedImage src={imageRef} alt={alt} width={800} height={600} className={IMAGE_PAGE_CLASS} />
}
