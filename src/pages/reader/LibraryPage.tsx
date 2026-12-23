import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import foxMascot from '@/assets/ui/fox-mascot.webp'
import { CATEGORIES } from '@/features/stories/categories'
import { CategoryFilter, type CategoryFilterValue } from '@/features/stories/CategoryFilter'
import { StoryGrid } from '@/features/stories/StoryGrid'
import '@/features/library/library.css'
import { useAsync } from '@/hooks/useAsync'
import { listPublishedStories } from '@/services/storyService'
import { normalizeText } from '@/utils/text'

function parseCategory(value: string | null): CategoryFilterValue {
  return CATEGORIES.some((c) => c.id === value) ? (value as CategoryFilterValue) : 'all'
}

/** Thư viện truyện (/library): tìm kiếm + lọc danh mục. Bộ lọc nằm trên URL nên nút "Quay lại" giữ nguyên lựa chọn. */
export function LibraryPage() {
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const category = parseCategory(params.get('cat'))

  const { state, reload } = useAsync(() => listPublishedStories())

  const update = (changes: { q?: string; cat?: CategoryFilterValue }) => {
    const next = new URLSearchParams(params)
    const q = changes.q ?? query
    const cat = changes.cat ?? category
    if (q) next.set('q', q)
    else next.delete('q')
    if (cat !== 'all') next.set('cat', cat)
    else next.delete('cat')
    setParams(next, { replace: true })
  }

  const filtered = useMemo(() => {
    if (state.status !== 'success') return []
    const needle = normalizeText(query)
    return state.data.filter(
      (story) =>
        (category === 'all' || story.category === category) &&
        (!needle || normalizeText(`${story.title} ${story.description}`).includes(needle)),
    )
  }, [state, query, category])

  const hasFilter = query !== '' || category !== 'all'

  return (
    <>
      <section className="lib-hero" aria-labelledby="library-title">
        <div className="lib-copy">
          <h1 id="library-title">Hôm nay bé muốn đọc truyện gì?</h1>
          <p>Chọn một cuốn truyện thật hay nào!</p>
          <label className="lib-search" htmlFor="story-search">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="10.5" cy="10.5" r="6.6" stroke="currentColor" strokeWidth="2" />
              <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
            </svg>
            <input
              id="story-search"
              type="search"
              value={query}
              onChange={(event) => update({ q: event.target.value })}
              placeholder="Tìm truyện... (ví dụ: thỏ)"
              aria-label="Tìm truyện"
              autoComplete="off"
            />
          </label>
        </div>
        <img className="lib-fox" src={foxMascot} alt="Mascot cáo ICANKid" width={320} height={260} />
      </section>

      <CategoryFilter value={category} onChange={(cat) => update({ cat })} />

      {state.status === 'loading' && (
        <div role="status" aria-live="polite" className="lib-state lib-state--loading">
          <div className="lib-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <p className="lib-loading-text">Đang mở thư viện truyện…</p>
        </div>
      )}

      {state.status === 'error' && (
        <div role="alert" className="lib-state lib-state--error">
          <h2>Ôi, có chuyện rồi!</h2>
          <p>Không tải được danh sách truyện. Bé thử lại nhé!</p>
          <button type="button" className="lib-btn" onClick={reload}>
            Thử lại
          </button>
        </div>
      )}

      {state.status === 'success' && (
        <>
          <p aria-live="polite" className="lib-count">
            Có {filtered.length} truyện cho bé
          </p>
          <StoryGrid
            stories={filtered}
            emptyTitle={hasFilter ? 'Không tìm thấy truyện nào' : 'Chưa có truyện nào'}
            emptyDescription={
              hasFilter
                ? 'Bé thử gõ từ khác hoặc chọn danh mục khác nhé.'
                : 'Thư viện đang chuẩn bị thêm truyện mới. Bé quay lại sau nhé!'
            }
            emptyAction={
              hasFilter ? (
                <button type="button" className="lib-btn" onClick={() => setParams({}, { replace: true })}>
                  Xem tất cả truyện
                </button>
              ) : undefined
            }
          />
        </>
      )}
    </>
  )
}
