import { Link } from 'react-router-dom'
import { LinkButton } from '@/components/Button'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { PageHeader } from '@/components/PageHeader'
import { DemoDataCard } from '@/features/stories/DemoDataCard'
import { STATUS_META, STATUS_ORDER } from '@/features/stories/status'
import { useAsync } from '@/hooks/useAsync'
import { listAccessGroups } from '@/services/accessGroupService'
import { listStories } from '@/services/storyService'
import { formatDate } from '@/utils/date'

function StatTile({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className={`rounded-2xl border-2 border-ink/20 p-4 shadow-toy-sm ${className}`}>
      <dd className="font-display text-4xl font-extrabold tabular-nums">{value}</dd>
      <dt className="font-semibold">{label}</dt>
    </div>
  )
}

/** Trang tổng quan admin: số liệu tính từ dữ liệu mẫu hiện có. */
export function AdminDashboardPage() {
  const { state, reload } = useAsync(() => Promise.all([listStories(), listAccessGroups()]))

  if (state.status === 'loading') return <LoadingState label="Đang tải tổng quan…" />
  if (state.status === 'error') {
    return <ErrorState message="Không tải được dữ liệu tổng quan." onRetry={reload} />
  }

  const [stories, groups] = state.data
  const awaitingReview = stories.filter((s) => s.status === 'review')
  const activeGroups = groups.filter((g) => g.status === 'active').length

  return (
    <>
      <PageHeader
        title="Tổng quan"
        description="Tình hình thư viện truyện hiện tại."
        actions={
          <LinkButton to="/admin/stories/new" variant="primary">
            + Thêm truyện
          </LinkButton>
        }
      />

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatTile label="Tổng số truyện" value={stories.length} className="bg-white" />
        {STATUS_ORDER.map((status) => (
          <StatTile
            key={status}
            label={STATUS_META[status].label}
            value={stories.filter((s) => s.status === status).length}
            className={STATUS_META[status].className}
          />
        ))}
      </dl>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section aria-labelledby="review-title" className="rounded-2xl border-2 border-ink/20 bg-white p-5">
          <h2 id="review-title" className="mb-3 text-xl font-bold">
            Truyện đang chờ duyệt
          </h2>
          {awaitingReview.length === 0 ? (
            <p className="text-ink-soft">Hiện không có truyện nào chờ duyệt.</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {awaitingReview.map((story) => (
                <li key={story.id} className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-display text-lg font-bold">{story.title}</p>
                    <p className="text-sm text-ink-soft">Cập nhật {formatDate(story.updatedAt)}</p>
                  </div>
                  <LinkButton to={`/admin/stories/${story.id}/preview`} variant="pink" size="sm">
                    Duyệt
                  </LinkButton>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="groups-title" className="rounded-2xl border-2 border-ink/20 bg-white p-5">
          <h2 id="groups-title" className="mb-3 text-xl font-bold">
            Nhóm mã truy cập
          </h2>
          <p>
            <strong className="font-display text-3xl tabular-nums">{activeGroups}</strong> / {groups.length} nhóm đang
            hoạt động
          </p>
          <Link
            to="/admin/access-groups"
            className="mt-3 inline-block rounded font-semibold text-plum underline underline-offset-4"
          >
            Quản lý nhóm mã →
          </Link>
        </section>
      </div>

      <DemoDataCard onChanged={reload} />
    </>
  )
}
