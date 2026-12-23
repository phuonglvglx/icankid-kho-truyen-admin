import { useMemo, useSyncExternalStore } from 'react'
import type { Story } from '@/types/story'
import { currentNetworkProfile, createBrowserPreloadDeps } from './browserPreloadDeps'
import { buildPreloadPlan } from './preloadPlan'
import { pickConcurrency, StoryImagePreloader } from './storyImagePreloader'

/**
 * Preload toàn bộ ảnh của một truyện. Việc tải bắt đầu khi component gắn vào và bị HỦY (thu hồi blob: URL) khi
 * component gỡ ra — an toàn với StrictMode vì engine có thể start() lại sau dispose().
 */
export function useStoryPreload(story: Story) {
  const preloader = useMemo(
    () =>
      new StoryImagePreloader(buildPreloadPlan(story.pages), createBrowserPreloadDeps(), {
        concurrency: pickConcurrency(currentNetworkProfile()),
      }),
    [story],
  )
  const snapshot = useSyncExternalStore(preloader.subscribe, preloader.getSnapshot)
  return { preloader, snapshot }
}
