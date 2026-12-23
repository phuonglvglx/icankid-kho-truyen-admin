import { Link } from 'react-router-dom'
import { ProgressBar } from '@/components/ProgressBar'
import { preloadNotice } from './preloadNotice'
import type { PreloadSnapshot } from './storyImagePreloader'

interface StoryPreloadScreenProps {
  title: string
  snapshot: PreloadSnapshot
  onRetry: () => void
}

/**
 * Màn hình chờ trước khi đọc: tiến độ theo trang. Khi có vấn đề (mất mạng, phiên hết hạn, máy chủ bận, hình thiếu) thì nói rõ vấn đề
 * bằng lời ngắn gọn và chỉ cho đọc khi đủ ảnh; luôn có "Về thư viện". Tiến độ không bao giờ đứng yên mà không giải thích.
 */
export function StoryPreloadScreen({ title, snapshot, onRetry }: StoryPreloadScreenProps) {
  const problematic = snapshot.phase === 'failed' || snapshot.phase === 'offline'
  const remaining = snapshot.pagesTotal - snapshot.pagesDone
  const notice = problematic ? preloadNotice(snapshot.problem, { remainingPages: remaining, failedImages: snapshot.imagesFailed }) : null

  return (
    <div className="rd-state">
      <span className="rd-state__emoji" aria-hidden="true">
        {notice ? notice.emoji : '📖'}
      </span>
      <h1>{title}</h1>

      {notice ? (
        <div role="alert" className="flex flex-col gap-1" data-preload-problem={snapshot.problem ?? undefined}>
          <p className="rd-state__title">{notice.title}</p>
          <p className="rd-state__body">{notice.body}</p>
        </div>
      ) : (
        <div role="status" aria-live="polite" className="flex flex-col gap-1">
          <p className="rd-state__title">Đang chuẩn bị truyện…</p>
          <p className="rd-state__body">Bé chờ một chút, tải xong là đọc được ngay!</p>
        </div>
      )}

      <div className="rd-state__progress">
        <ProgressBar value={snapshot.pagesDone} max={snapshot.pagesTotal} label="Tiến độ chuẩn bị truyện" variant="reader" />
        <p data-testid="preload-progress">
          {snapshot.pagesDone}/{snapshot.pagesTotal} trang
        </p>
      </div>

      <div className="rd-state__actions">
        {notice?.retryLabel && (
          <button type="button" className="lib-btn lib-btn--library" onClick={onRetry}>
            {notice.retryLabel}
          </button>
        )}
        {notice?.relogin && (
          <Link to="/" className="lib-btn lib-btn--library">
            Nhập lại mã
          </Link>
        )}
        <Link to="/library" className="lib-btn lib-btn--exit">
          Về thư viện
        </Link>
      </div>
    </div>
  )
}
