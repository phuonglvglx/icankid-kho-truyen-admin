import { Link } from 'react-router-dom'

/** Màn kết thúc hiện ở trang cuối của truyện (kiểu thẻ của trang đọc truyện, reader.css). */
export function StoryEnd({ onRestart }: { onRestart: () => void }) {
  return (
    <div className="rd-end">
      <p className="rd-end__emoji" aria-hidden="true">
        🎉
      </p>
      <h2>Hết truyện rồi!</h2>
      <p>Bé thấy truyện có hay không nào?</p>
      <div className="rd-end__actions">
        <button type="button" className="lib-btn lib-btn--exit" onClick={onRestart}>
          <span aria-hidden="true">↺</span>&nbsp;Đọc lại
        </button>
        <Link to="/library" className="lib-btn lib-btn--library">
          Chọn truyện khác
        </Link>
      </div>
    </div>
  )
}
