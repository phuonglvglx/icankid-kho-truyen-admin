import { isManagedImageRef } from '../../services/imageStore.ts'
import type { StoryPage } from '../../types/story.ts'

/**
 * Luật ảnh bìa. Ảnh bìa thuộc về truyện (không nằm trong bản nháp/bản xuất bản), nhưng MÁY CHỦ chỉ ký URL ảnh cho bé khi ảnh đó
 * nằm trong một khối của bản xuất bản (svc_child_authorize_images). Vì vậy ảnh bìa tải lên PHẢI là một ảnh có trong truyện, nếu không
 * bé sẽ thấy khung "Không tải được hình". Ảnh tĩnh của ứng dụng ("/illustrations/…") luôn xem được nên không bị ràng buộc.
 */

/** Các tham chiếu ảnh tải lên đang được dùng trong các trang đã cho. */
export function pageImageRefs(pages: readonly StoryPage[]): Set<string> {
  const refs = new Set<string>()
  for (const page of pages) {
    for (const block of page.blocks) if (block.type === 'image' && isManagedImageRef(block.imageUrl)) refs.add(block.imageUrl)
  }
  return refs
}

/** Thông báo lỗi (tiếng Việt) nếu ảnh bìa không dùng được cho bé; null nếu ổn. */
export function coverProblem(coverImage: string, pages: readonly StoryPage[]): string | null {
  if (!isManagedImageRef(coverImage)) return null
  if (pageImageRefs(pages).has(coverImage)) return null
  return 'Ảnh bìa đang dùng một hình không nằm trong truyện. Bé chỉ xem được ảnh bìa là hình có trong truyện đã xuất bản: hãy chọn lại ảnh bìa.'
}
