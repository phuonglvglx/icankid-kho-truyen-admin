import { useMemo, useState } from 'react'
import { LinkButton } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { PageHeader } from '@/components/PageHeader'
import { STATUS_META, STATUS_ORDER } from '@/features/stories/status'
import { StoryTable } from '@/features/stories/StoryTable'
import { useAsync } from '@/hooks/useAsync'
import { listStories } from '@/services/storyService'
import type { StoryStatus } from '@/types/story'

/** Danh sách truyện (/admin/stories) với bộ lọc theo trạng thái. */
export function AdminStoriesPage() {
  const { state, reload } = useAsync(() => listStories())
  const [filter, setFilter] = useState<StoryStatus | 'all'>('all')

  const visible = useMemo(() => {
    if (state.status !== 'success') return []
    return filter === 'all' ? state.data : state.data.filter((s) => s.status === filter)
  }, [state, filter])

  const countOf = (status: StoryStatus | 'all') =>
    state.status !== 'success' ? 0 : status === 'all' ? state.data.length : state.data.filter((s) => s.status === status).length

  const tabs: { id: StoryStatus | 'all'; label: string }[] = [
    { id: 'all', label: 'Tất cả' },
    ...STATUS_ORDER.map((id) => ({ id, label: STATUS_META[id].label })),
  ]

  return (
    <>
      <PageHeader
        title="Quản lý truyện"
        description="Tải PDF lên, kiểm tra nội dung trích xuất rồi xuất bản cho các bé."
        actions={
          <>
            <LinkButton to="/admin/stories/new" variant="primary">
              + Thêm truyện
            </LinkButton>
            <LinkButton to="/admin/stories/new#pdf" variant="secondary">
              📄 Upload PDF
            </LinkButton>
          </>
        }
      />

      {state.status === 'loading' && <LoadingState label="Đang tải danh sách truyện…" />}
      {state.status === 'error' && <ErrorState message="Không tải được danh sách truyện." onRetry={reload} />}

      {state.status === 'success' && (
        <>
          <div role="group" aria-label="Lọc theo trạng thái" className="-mx-1 mb-4 flex gap-2 overflow-x-auto px-1 pb-1">
            {tabs.map((tab) => {
              const active = tab.id === filter
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(tab.id)}
                  className={`inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-2 rounded-full border-2 border-ink/20 px-4 font-display font-bold transition focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum ${
                    active ? 'bg-lime shadow-toy-sm' : 'bg-white hover:bg-butter'
                  }`}
                >
                  {tab.label}
                  <span className="rounded-full bg-ink/10 px-2 text-sm tabular-nums">{countOf(tab.id)}</span>
                </button>
              )
            })}
          </div>

          {visible.length === 0 ? (
            <EmptyState
              emoji="📭"
              title="Chưa có truyện nào ở trạng thái này"
              description="Thử chọn trạng thái khác hoặc thêm truyện mới."
            />
          ) : (
            <StoryTable stories={visible} />
          )}
        </>
      )}
    </>
  )
}
