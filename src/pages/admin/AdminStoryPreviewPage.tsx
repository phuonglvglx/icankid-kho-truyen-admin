import { useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { Button, LinkButton } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { useToast } from '@/components/useToast'
import { PreviewEditor } from '@/features/story-editor/PreviewEditor'
import { useAsync } from '@/hooks/useAsync'
import { getStorySource } from '@/services/pdfSourceService'
import { discardStory, getStory, listImageAssets, NotFoundError } from '@/services/storyService'

/** Truyện đang ở trạng thái "đang xử lý": thường là lần nhập PDF bị gián đoạn. Cho phép hủy và xóa để làm lại. */
function ProcessingStory({ id }: { id: string }) {
  const toast = useToast()
  const navigate = useNavigate()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const discard = async () => {
    setBusy(true)
    try {
      await discardStory(id)
      toast.success('Đã xóa truyện đang xử lý. Bạn có thể thêm lại từ PDF.')
      navigate('/admin/stories', { replace: true })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không xóa được truyện.')
      setBusy(false)
    }
  }

  return (
    <EmptyState
      emoji="⏳"
      title="PDF đang được xử lý"
      description="Nếu bạn vừa tải PDF lên ở tab khác, hãy chờ vài giây rồi tải lại trang. Nếu trang này vẫn hiện sau vài phút, lần tải lên có thể đã bị gián đoạn: bạn có thể xóa truyện dở dang này rồi thêm lại."
      action={
        <div className="flex flex-col items-center gap-3">
          <div className="flex flex-wrap justify-center gap-3">
            <LinkButton to="/admin/stories" variant="white">
              Về danh sách truyện
            </LinkButton>
            {!confirming && (
              <Button variant="danger" onClick={() => setConfirming(true)}>
                Xóa truyện đang xử lý
              </Button>
            )}
          </div>
          {confirming && (
            <div role="alertdialog" aria-label="Xác nhận xóa truyện đang xử lý" className="rounded-2xl border-2 border-ink/20 bg-[#ffe3e0] p-3 text-left">
              <p className="mb-2 font-semibold">Xóa truyện này cùng PDF gốc đã tải lên (nếu có)? Không hoàn tác được.</p>
              <div className="flex gap-2">
                <Button variant="danger" size="sm" onClick={() => void discard()} disabled={busy}>
                  {busy ? 'Đang xóa…' : 'Xóa truyện'}
                </Button>
                <Button variant="white" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
                  Hủy
                </Button>
              </div>
            </div>
          )}
        </div>
      }
    />
  )
}

/** Admin Preview Editor (/admin/stories/:id/preview). */
export function AdminStoryPreviewPage() {
  const { id = '' } = useParams()
  const location = useLocation()
  const navState = location.state as { importWarnings?: unknown } | null
  const freshImport = Array.isArray(navState?.importWarnings)
  const importWarnings = Array.isArray(navState?.importWarnings) ? navState.importWarnings.filter((w): w is string => typeof w === 'string') : []
  const { state, reload } = useAsync(
    () => Promise.all([getStory(id), listImageAssets(), getStorySource(id).catch(() => null)]),
    id,
  )

  const backToList = (
    <LinkButton to="/admin/stories" variant="white">
      Về danh sách truyện
    </LinkButton>
  )

  if (state.status === 'loading') return <LoadingState label="Đang mở trình chỉnh sửa…" />

  if (state.status === 'error') {
    const notFound = state.error instanceof NotFoundError
    return (
      <ErrorState
        title={notFound ? 'Không tìm thấy truyện' : 'Ôi, có chuyện rồi!'}
        message={notFound ? 'Truyện này không tồn tại hoặc đã bị xóa.' : 'Không mở được trình chỉnh sửa.'}
        onRetry={notFound ? undefined : reload}
        action={backToList}
      />
    )
  }

  const [story, assets, source] = state.data

  if (story.status === 'processing') return <ProcessingStory id={story.id} />

  return <PreviewEditor key={story.id} story={story} assets={assets} source={source} importWarnings={importWarnings} freshImport={freshImport} />
}
