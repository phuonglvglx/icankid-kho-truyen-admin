import { StoryReader } from '../StoryReader'
import type { Story } from '@/types/story'
import { PreloadedImagesContext } from './preloadedImagesContext'
import { StoryPreloadScreen } from './StoryPreloadScreen'
import { useStoryPreload } from './useStoryPreload'

/**
 * Cổng trước trình đọc: tải sẵn toàn bộ ảnh của truyện, chỉ cho đọc khi mọi ảnh đã tải và decode xong.
 * Truyện chỉ có chữ qua cổng ngay lập tức. Gỡ component này (rời truyện) sẽ hủy tải và thu hồi blob: URL.
 */
export function StoryPreloadGate({ story }: { story: Story }) {
  const { preloader, snapshot } = useStoryPreload(story)

  if (snapshot.phase !== 'ready') {
    return <StoryPreloadScreen title={story.title} snapshot={snapshot} onRetry={() => preloader.retryFailed()} />
  }

  return (
    <PreloadedImagesContext.Provider value={preloader}>
      <StoryReader story={story} />
    </PreloadedImagesContext.Provider>
  )
}
