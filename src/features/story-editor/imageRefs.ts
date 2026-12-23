import { isManagedImageRef } from '@/services/imageStore'
import type { StoryPage } from '@/types/story'

/** Các tham chiếu ảnh do người dùng tải lên (idb: / sb:) đang được dùng trong các trang đã cho. */
export function collectLocalImageRefs(...pageLists: StoryPage[][]): Set<string> {
  const refs = new Set<string>()
  for (const pages of pageLists) {
    for (const page of pages) {
      for (const block of page.blocks) if (block.type === 'image' && isManagedImageRef(block.imageUrl)) refs.add(block.imageUrl)
    }
  }
  return refs
}
