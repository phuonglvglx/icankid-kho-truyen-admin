import { useState } from 'react'
import { Button } from '@/components/Button'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { useAsync } from '@/hooks/useAsync'
import { getGroupStories, setGroupStories } from '@/services/accessGroupService'
import { listStories } from '@/services/storyService'
import type { GroupStoryAccess } from '@/types/access'

interface Props {
  groupId: string
  groupName: string
  onSaved: () => void
  onError: (error: unknown) => void
}

/** Chọn nhóm được xem mọi truyện đã xuất bản hay chỉ một số truyện. Bé không bao giờ thấy bản nháp. */
export function GroupStoriesEditor({ groupId, groupName, onSaved, onError }: Props) {
  const { state, reload } = useAsync(async () => {
    const [selection, stories] = await Promise.all([getGroupStories(groupId), listStories()])
    return { selection, stories: stories.filter((s) => s.hasPublished) }
  }, groupId)
  const [draft, setDraft] = useState<{ access: GroupStoryAccess; ids: Set<string> } | null>(null)
  const [saving, setSaving] = useState(false)

  if (state.status === 'loading') return <LoadingState label="Đang tải danh sách truyện…" />
  if (state.status === 'error') return <ErrorState message="Không tải được danh sách truyện." onRetry={reload} />

  const { selection, stories } = state.data
  const current = draft ?? { access: selection.storyAccess, ids: new Set(selection.storyIds) }

  const save = async () => {
    setSaving(true)
    try {
      await setGroupStories(groupId, { storyAccess: current.access, storyIds: [...current.ids] })
      setDraft(null)
      onSaved()
    } catch (error) {
      onError(error)
    } finally {
      setSaving(false)
    }
  }

  const toggle = (id: string) => {
    const ids = new Set(current.ids)
    if (ids.has(id)) ids.delete(id)
    else ids.add(id)
    setDraft({ access: current.access, ids })
  }

  return (
    <fieldset className="rounded-xl border-2 border-ink/15 p-3">
      <legend className="px-1 font-bold">Truyện nhóm “{groupName}” được xem</legend>
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`access-${groupId}`}
            checked={current.access === 'all'}
            onChange={() => setDraft({ access: 'all', ids: current.ids })}
          />
          Tất cả truyện đã xuất bản
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name={`access-${groupId}`}
            checked={current.access === 'selected'}
            onChange={() => setDraft({ access: 'selected', ids: current.ids })}
          />
          Chỉ các truyện được chọn
        </label>
        {current.access === 'selected' && (
          <ul className="ml-6 flex max-h-48 flex-col gap-1 overflow-y-auto">
            {stories.length === 0 && <li className="text-sm text-ink-soft">Chưa có truyện nào đã xuất bản.</li>}
            {stories.map((story) => (
              <li key={story.id}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={current.ids.has(story.id)} onChange={() => toggle(story.id)} />
                  {story.title}
                </label>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Button variant="primary" size="sm" onClick={save} disabled={saving || draft === null}>
            {saving ? 'Đang lưu…' : 'Lưu lựa chọn'}
          </Button>
        </div>
      </div>
    </fieldset>
  )
}
