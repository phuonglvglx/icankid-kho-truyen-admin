import { useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { useToast } from '@/components/useToast'
import { useAsync } from '@/hooks/useAsync'
import {
  deleteAccessGroup,
  listGroupSessions,
  renameAccessGroup,
  resetAccessGroupCode,
  revokeGroupSession,
  revokeGroupSessions,
  setAccessGroupStatus,
} from '@/services/accessGroupService'
import { DemoModeError } from '@/services/errors'
import type { AccessGroup, CodeReveal } from '@/types/access'
import { formatDate } from '@/utils/date'
import { GroupCodePanel } from './GroupCodePanel'
import { GroupStoriesEditor } from './GroupStoriesEditor'

type Mode = 'idle' | 'rename' | 'reset' | 'revoke' | 'delete' | 'sessions' | 'stories' | 'code'

interface Props {
  group: AccessGroup
  onChanged: () => void
  onReveal: (reveal: CodeReveal) => void
}

const input = 'min-h-11 w-full rounded-xl border-2 border-ink/20 bg-white px-3 focus:outline-4 focus:outline-offset-2 focus:outline-plum'

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span
      className={`inline-flex whitespace-nowrap rounded-full border border-ink/20 px-3 py-0.5 text-sm font-bold ${active ? 'bg-leaf' : 'bg-white'}`}
    >
      {active ? 'Đang hoạt động' : 'Tạm khóa'}
    </span>
  )
}

function SessionsList({ groupId, onError, onChanged }: { groupId: string; onError: (e: unknown) => void; onChanged: () => void }) {
  const { state, reload } = useAsync(() => listGroupSessions(groupId), groupId)
  if (state.status === 'loading') return <p>Đang tải phiên…</p>
  if (state.status === 'error') return <p role="alert">Không tải được danh sách phiên.</p>
  if (state.data.length === 0) return <p className="text-sm text-ink-soft">Không có phiên nào đang mở.</p>
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {state.data.map((s) => (
        <li key={s.id} className="flex items-center justify-between gap-2 rounded-lg bg-butter px-3 py-1.5">
          <span>
            Mở lúc {new Date(s.createdAt).toLocaleString('vi-VN')} · hoạt động gần nhất {new Date(s.lastSeenAt).toLocaleString('vi-VN')}
          </span>
          <Button
            variant="white"
            size="sm"
            onClick={async () => {
              try {
                await revokeGroupSession(s.id)
                reload()
                onChanged()
              } catch (e) {
                onError(e)
              }
            }}
          >
            Thu hồi
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Một nhóm mã truy cập: xem thông tin chính xác từ máy chủ và thực hiện các thao tác quản trị. */
export function AccessGroupCard({ group, onChanged, onReveal }: Props) {
  const toast = useToast()
  const [mode, setMode] = useState<Mode>('idle')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState(group.name)
  const [typedName, setTypedName] = useState('')
  const active = group.status === 'active'

  const report = (error: unknown) => {
    if (error instanceof DemoModeError) toast.info(error.message)
    else toast.error(error instanceof Error ? error.message : 'Có lỗi xảy ra.')
  }

  const run = async (task: () => Promise<void>, done?: string) => {
    setBusy(true)
    try {
      await task()
      if (done) toast.success(done)
      setMode('idle')
      onChanged()
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }

  const submitRename = (event: FormEvent) => {
    event.preventDefault()
    void run(() => renameAccessGroup(group.id, name), 'Đã đổi tên nhóm.')
  }

  const toggle = (next: Mode) => setMode((m) => (m === next ? 'idle' : next))

  return (
    <li className="flex flex-col gap-3 rounded-2xl border-2 border-ink/20 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-bold">{group.name}</h2>
        <StatusBadge active={active} />
      </div>

      <dl className="grid grid-cols-2 gap-2 rounded-xl bg-butter px-3 py-2 text-center text-sm sm:grid-cols-4">
        <div>
          <dt className="text-ink-soft">Phiên đang mở</dt>
          <dd data-testid="active-sessions" className="text-base font-bold tabular-nums">{group.activeSessions}</dd>
        </div>
        <div>
          <dt className="text-ink-soft">Ngày tạo</dt>
          <dd className="text-base font-bold">{formatDate(group.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-ink-soft">Mã đổi lần cuối</dt>
          <dd className="text-base font-bold">{formatDate(group.codeUpdatedAt)}</dd>
        </div>
        <div>
          <dt className="text-ink-soft">Truyện</dt>
          <dd className="text-base font-bold">{group.storyAccess === 'all' ? 'Tất cả' : `${group.selectedStoryCount} truyện`}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" aria-expanded={mode === 'code'} onClick={() => toggle('code')}>
          {mode === 'code' ? 'Ẩn mã' : 'Xem mã'}
        </Button>
        <Button variant="white" size="sm" onClick={() => toggle('rename')}>Đổi tên</Button>
        <Button variant="secondary" size="sm" onClick={() => toggle('reset')}>Đặt lại mã</Button>
        <Button
          variant="white"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(
              () => setAccessGroupStatus(group.id, active ? 'disabled' : 'active'),
              active ? 'Đã khóa nhóm và đăng xuất mọi phiên.' : 'Đã mở khóa nhóm. Cần nhập mã để vào lại.',
            )
          }
        >
          {active ? 'Tạm khóa' : 'Mở khóa'}
        </Button>
        <Button variant="white" size="sm" onClick={() => toggle('sessions')}>Phiên</Button>
        <Button variant="white" size="sm" onClick={() => toggle('stories')}>Truyện được xem</Button>
        <Button variant="white" size="sm" onClick={() => toggle('revoke')}>Đăng xuất mọi phiên</Button>
        <Button variant="white" size="sm" onClick={() => toggle('delete')}>Xóa nhóm</Button>
      </div>

      {mode === 'code' && <GroupCodePanel group={group} onReset={() => setMode('reset')} />}

      {mode === 'rename' && (
        <form onSubmit={submitRename} className="flex flex-wrap gap-2">
          <label className="grow">
            <span className="sr-only">Tên mới của nhóm</span>
            <input className={input} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
          </label>
          <Button type="submit" variant="primary" size="sm" disabled={busy || name.trim() === '' || name.trim() === group.name}>Lưu tên</Button>
        </form>
      )}

      {mode === 'reset' && (
        <div role="group" aria-label="Xác nhận đặt lại mã" className="rounded-xl bg-blush/30 p-3 text-sm">
          <p>
            Đặt lại mã sẽ tạo mã mới, <strong>đăng xuất mọi phiên của nhóm này</strong> và mã cũ ngừng dùng được ngay. Các nhóm khác không bị ảnh hưởng.
            Ảnh đã được cấp liên kết tạm vẫn xem được cho tới khi liên kết hết hạn (vài phút).
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() =>
                void (async () => {
                  setBusy(true)
                  try {
                    onReveal(await resetAccessGroupCode(group.id, group.name))
                    setMode('idle')
                    onChanged()
                  } catch (e) {
                    report(e)
                  } finally {
                    setBusy(false)
                  }
                })()
              }
            >
              Xác nhận đặt lại mã
            </Button>
            <Button variant="white" size="sm" onClick={() => setMode('idle')}>Hủy</Button>
          </div>
        </div>
      )}

      {mode === 'revoke' && (
        <div role="group" aria-label="Xác nhận đăng xuất mọi phiên" className="rounded-xl bg-blush/30 p-3 text-sm">
          <p>Đăng xuất toàn bộ {group.activeSessions} phiên đang mở của nhóm này? Mã vẫn dùng được để vào lại.</p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => void run(async () => void (await revokeGroupSessions(group.id)), 'Đã đăng xuất mọi phiên của nhóm.')}
            >
              Xác nhận đăng xuất
            </Button>
            <Button variant="white" size="sm" onClick={() => setMode('idle')}>Hủy</Button>
          </div>
        </div>
      )}

      {mode === 'delete' && (
        <div role="group" aria-label="Xác nhận xóa nhóm" className="rounded-xl bg-[#ffe3e0] p-3 text-sm">
          <p>
            Xóa nhóm sẽ xóa vĩnh viễn nhóm, mã và các phiên của nhóm. Truyện không bị ảnh hưởng. Gõ lại đúng tên nhóm để xác nhận:
          </p>
          <label className="mt-2 block">
            <span className="sr-only">Gõ tên nhóm để xác nhận xóa</span>
            <input className={input} value={typedName} onChange={(e) => setTypedName(e.target.value)} placeholder={group.name} />
          </label>
          <div className="mt-2 flex gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busy || typedName.trim() !== group.name}
              onClick={() => void run(() => deleteAccessGroup(group.id), 'Đã xóa nhóm.')}
            >
              Xóa nhóm vĩnh viễn
            </Button>
            <Button variant="white" size="sm" onClick={() => { setMode('idle'); setTypedName('') }}>Hủy</Button>
          </div>
        </div>
      )}

      {mode === 'sessions' && <SessionsList groupId={group.id} onError={report} onChanged={onChanged} />}

      {mode === 'stories' && (
        <GroupStoriesEditor
          groupId={group.id}
          groupName={group.name}
          onError={report}
          onSaved={() => {
            toast.success('Đã lưu truyện nhóm được xem.')
            onChanged()
          }}
        />
      )}
    </li>
  )
}
