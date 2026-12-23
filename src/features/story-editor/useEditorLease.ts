import { useEffect, useRef } from 'react'
import { openEditorLease, type EditorLease } from '@/services/editorLeaseService'
import type { StoryPage } from '@/types/story'
import { collectLocalImageRefs } from './imageRefs'

/**
 * Báo cho các tab khác biết editor này đang dùng ảnh nào (kể cả ảnh chưa lưu),
 * để chức năng "Dọn ảnh không dùng" ở bất kỳ đâu cũng không xóa nhầm.
 */
export function useEditorLease(storyId: string, pages: StoryPage[], savedPages: StoryPage[]) {
  const leaseRef = useRef<EditorLease | null>(null)

  useEffect(() => {
    const lease = openEditorLease(storyId)
    leaseRef.current = lease
    return () => {
      lease.close()
      leaseRef.current = null
    }
  }, [storyId])

  useEffect(() => {
    leaseRef.current?.update(collectLocalImageRefs(pages, savedPages))
  }, [pages, savedPages])
}
