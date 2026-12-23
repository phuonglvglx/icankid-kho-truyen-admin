import { useParams } from 'react-router-dom'
import { LinkButton } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { StoryPreloadGate } from '@/features/story-reader/preload/StoryPreloadGate'
import { useAsync } from '@/hooks/useAsync'
import { getPublishedStory, NotFoundError } from '@/services/storyService'

/** Trang đọc truyện (/story/:id). Chỉ truyện đã xuất bản mới đọc được. */
export function StoryReaderPage() {
  const { id = '' } = useParams()
  const { state, reload } = useAsync(() => getPublishedStory(id), id)

  const backToLibrary = (
    <LinkButton to="/library" variant="white">
      Về thư viện
    </LinkButton>
  )

  if (state.status === 'loading') return <LoadingState label="Đang mở truyện…" />

  if (state.status === 'error') {
    const notFound = state.error instanceof NotFoundError
    return (
      <ErrorState
        title={notFound ? 'Không tìm thấy truyện' : 'Ôi, có chuyện rồi!'}
        message={notFound ? 'Truyện này không có trong thư viện hoặc chưa được xuất bản.' : 'Không mở được truyện. Bé thử lại nhé!'}
        onRetry={notFound ? undefined : reload}
        action={backToLibrary}
      />
    )
  }

  if (state.data.pages.length === 0) {
    return (
      <EmptyState
        emoji="✏️"
        title="Truyện này chưa có trang nào"
        description="Các bạn đang chuẩn bị nội dung. Bé đọc truyện khác trước nhé!"
        action={backToLibrary}
      />
    )
  }

  // Cổng preload: tải sẵn ảnh cả truyện rồi mới mở trình đọc (key theo id để đổi truyện thì tải lại từ đầu).
  return <StoryPreloadGate key={state.data.id} story={state.data} />
}
