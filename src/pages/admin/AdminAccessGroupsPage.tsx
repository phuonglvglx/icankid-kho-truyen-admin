import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'
import { ErrorState } from '@/components/ErrorState'
import { LoadingState } from '@/components/LoadingState'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { useToast } from '@/components/useToast'
import { AccessGroupCard } from '@/features/access-groups/AccessGroupCard'
import { CodeRevealPanel } from '@/features/access-groups/CodeRevealPanel'
import { IS_SUPABASE } from '@/config/dataSource'
import { createAccessGroup, listAccessGroups } from '@/services/accessGroupService'
import { DemoModeError } from '@/services/errors'
import type { AccessGroup, CodeReveal } from '@/types/access'
import { normalizeText } from '@/utils/text'

const input = 'min-h-12 w-full rounded-xl border-2 border-ink/20 bg-white px-3 focus:outline-4 focus:outline-offset-2 focus:outline-plum'

/** Quản lý nhóm mã truy cập (/admin/access-groups). */
export function AdminAccessGroupsPage() {
  const toast = useToast()
  // Giữ danh sách cũ trong lúc làm mới để các khung đang mở (phiên, truyện…) không bị đóng và danh sách không nhấp nháy.
  const [data, setData] = useState<{ status: 'loading' } | { status: 'error' } | { status: 'success'; groups: AccessGroup[] }>({ status: 'loading' })
  const reload = useCallback(() => {
    listAccessGroups().then(
      (groups) => setData({ status: 'success', groups }),
      () => setData((prev) => (prev.status === 'success' ? prev : { status: 'error' })),
    )
  }, [])
  useEffect(reload, [reload])
  const state = data
  const [reveal, setReveal] = useState<CodeReveal | null>(null)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')

  const groups = state.status === 'success' ? state.groups : []
  const q = normalizeText(query)
  const visible = q ? groups.filter((g) => normalizeText(g.name).includes(q)) : groups

  const create = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      setReveal(await createAccessGroup(newName.trim()))
      setNewName('')
      setCreating(false)
      reload()
    } catch (error) {
      if (error instanceof DemoModeError) toast.info(error.message)
      else toast.error(error instanceof Error ? error.message : 'Không tạo được nhóm.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Nhóm mã truy cập"
        description="Mỗi nhóm có một mã riêng. Đặt lại mã của nhóm nào chỉ ảnh hưởng đến nhóm đó."
        actions={
          <Button variant="primary" onClick={() => setCreating((v) => !v)}>
            + Tạo nhóm
          </Button>
        }
      />

      {!IS_SUPABASE && (
        <Notice className="mb-6">
          Chế độ demo local: đang hiển thị dữ liệu mẫu và các thao tác quản lý nhóm chưa thực hiện được. Hãy dùng chế độ
          Supabase để tạo nhóm và mã thật.
        </Notice>
      )}

      {reveal && <CodeRevealPanel reveal={reveal} onDone={() => setReveal(null)} />}

      {creating && (
        <form onSubmit={create} className="mb-6 flex flex-wrap items-end gap-3 rounded-2xl border-2 border-ink/20 bg-white p-4">
          <label className="grow">
            <span className="mb-1 block font-bold">Tên nhóm</span>
            <input
              className={input}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={100}
              placeholder="Ví dụ: Lớp Mầm 1"
              required
              autoFocus
            />
          </label>
          <Button type="submit" variant="primary" disabled={busy || newName.trim() === ''}>
            {busy ? 'Đang tạo…' : 'Tạo nhóm và sinh mã'}
          </Button>
        </form>
      )}

      <div className="mb-4">
        <label className="block max-w-md">
          <span className="sr-only">Tìm nhóm theo tên</span>
          <input
            type="search"
            className={input}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tìm nhóm… (ví dụ: mam)"
            autoComplete="off"
          />
        </label>
      </div>

      {state.status === 'loading' && <LoadingState label="Đang tải danh sách nhóm…" />}
      {state.status === 'error' && (
        <ErrorState
          message="Không tải được danh sách nhóm."
          onRetry={() => {
            setData({ status: 'loading' })
            reload()
          }}
        />
      )}
      {state.status === 'success' &&
        (groups.length === 0 ? (
          <EmptyState emoji="🔑" title="Chưa có nhóm nào" description="Tạo nhóm đầu tiên để cấp mã truy cập." />
        ) : visible.length === 0 ? (
          <EmptyState emoji="🔎" title="Không tìm thấy nhóm nào" description="Thử gõ tên khác." />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {visible.map((group) => (
              <AccessGroupCard key={group.id} group={group} onChanged={reload} onReveal={setReveal} />
            ))}
          </ul>
        ))}
    </>
  )
}
