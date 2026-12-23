import { Link } from 'react-router-dom'
import { LinkButton } from '@/components/Button'
import { ResolvedImage } from '@/components/ResolvedImage'
import type { AdminStory } from '@/types/story'
import { formatDate } from '@/utils/date'
import { CategoryBadge } from './CategoryBadge'
import { StatusBadge } from './StatusBadge'

function RowAction({ story }: { story: AdminStory }) {
  if (story.status === 'processing') {
    return (
      <span className="flex flex-col items-end gap-1 text-sm text-ink-soft">
        Đang xử lý PDF…
        <Link to={`/admin/stories/${story.id}/preview`} className="rounded font-semibold text-plum underline underline-offset-4">
          Xem trạng thái
        </Link>
      </span>
    )
  }
  return (
    <LinkButton to={`/admin/stories/${story.id}/preview`} variant="pink" size="sm" className="whitespace-nowrap">
      Xem &amp; chỉnh sửa
    </LinkButton>
  )
}

/** Truyện đang xuất bản nhưng bản nháp đã khác bản bé đang đọc. */
function PendingChangesChip({ story }: { story: AdminStory }) {
  if (!story.hasUnpublishedChanges) return null
  return (
    <span className="whitespace-nowrap rounded-full border border-orange/50 bg-butter px-2 py-0.5 text-xs font-bold">
      Có thay đổi chưa xuất bản
    </span>
  )
}

function Cover({ story }: { story: AdminStory }) {
  return (
    <ResolvedImage
      src={story.coverImage}
      alt=""
      width={96}
      height={72}
      loading="lazy"
      className="aspect-[4/3] w-24 shrink-0 rounded-xl border border-ink/20 bg-blush/30 object-cover"
    />
  )
}

/** Danh sách truyện cho admin: bảng trên máy tính, thẻ xếp dọc trên điện thoại. */
export function StoryTable({ stories }: { stories: AdminStory[] }) {
  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl border-2 border-ink/20 bg-white md:block">
        <table className="w-full text-left text-base">
          <caption className="sr-only">Danh sách truyện</caption>
          <thead className="bg-butter text-sm uppercase tracking-wide text-ink-soft">
            <tr>
              <th scope="col" className="px-4 py-3">Truyện</th>
              <th scope="col" className="px-4 py-3">Danh mục</th>
              <th scope="col" className="px-4 py-3">Trạng thái</th>
              <th scope="col" className="px-4 py-3 text-right">Số trang</th>
              <th scope="col" className="px-4 py-3">Cập nhật</th>
              <th scope="col" className="px-4 py-3"><span className="sr-only">Thao tác</span></th>
            </tr>
          </thead>
          <tbody className="divide-y-2 divide-ink/10">
            {stories.map((story) => (
              <tr key={story.id} className="align-middle hover:bg-butter/40">
                <th scope="row" className="px-4 py-3 font-normal">
                  <div className="flex items-center gap-3">
                    <Cover story={story} />
                    <div className="min-w-0">
                      <p className="font-display text-lg font-bold leading-tight">{story.title}</p>
                      <p className="line-clamp-1 max-w-xs text-sm text-ink-soft">{story.description}</p>
                    </div>
                  </div>
                </th>
                <td className="px-4 py-3"><CategoryBadge category={story.category} /></td>
                <td className="px-4 py-3">
                  <div className="flex flex-col items-start gap-1">
                    <StatusBadge status={story.status} />
                    <PendingChangesChip story={story} />
                  </div>
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{story.pages.length}</td>
                <td className="whitespace-nowrap px-4 py-3">{formatDate(story.updatedAt)}</td>
                <td className="px-4 py-3 text-right"><RowAction story={story} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="flex flex-col gap-3 md:hidden">
        {stories.map((story) => (
          <li key={story.id} className="rounded-2xl border-2 border-ink/20 bg-white p-3">
            <div className="flex gap-3">
              <Cover story={story} />
              <div className="min-w-0">
                <p className="font-display text-lg font-bold leading-tight">{story.title}</p>
                <div className="mt-1 flex flex-wrap gap-2">
                  <StatusBadge status={story.status} />
                  <PendingChangesChip story={story} />
                  <CategoryBadge category={story.category} />
                </div>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between gap-3 text-sm text-ink-soft">
              <span>
                {story.pages.length} trang · {formatDate(story.updatedAt)}
              </span>
              <RowAction story={story} />
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}
