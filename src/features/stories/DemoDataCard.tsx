import { useState } from 'react'
import { Button } from '@/components/Button'
import { ErrorState } from '@/components/ErrorState'
import { useToast } from '@/components/useToast'
import { IS_SUPABASE } from '@/config/dataSource'
import { useAsync } from '@/hooks/useAsync'
import {
  clearDataBackups,
  executeImageCleanup,
  getStorageSummary,
  hasDataBackups,
  IMAGE_GRACE_MS,
  planImageCleanup,
  resetDemoData,
  type CleanupPlan,
} from '@/services/storageService'

const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(0, Math.round(bytes / 1024))} KB`

type Panel =
  | { kind: 'none' }
  | { kind: 'cleanup'; plan: CleanupPlan }
  | { kind: 'cleanup-error'; message: string }
  | { kind: 'reset' }
  | { kind: 'clear-backups' }

/** Thẻ "Dữ liệu demo": xem dung lượng, dọn ảnh không dùng (có xác nhận), khôi phục dữ liệu mẫu. */
export function DemoDataCard({ onChanged }: { onChanged: () => void }) {
  const toast = useToast()
  const { state, reload } = useAsync(() => getStorageSummary())
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState<Panel>({ kind: 'none' })

  const run = async (task: () => Promise<void>) => {
    setBusy(true)
    try {
      await task()
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Thao tác không thành công.')
    } finally {
      setBusy(false)
      reload()
    }
  }

  /** Bước 1: chỉ tính toán, CHƯA xóa gì. */
  const planCleanup = () =>
    run(async () => {
      try {
        const plan = await planImageCleanup()
        if (plan.candidates.length === 0) {
          toast.info(
            plan.keptInUse + plan.keptByEditor + plan.keptByGrace === 0
              ? 'Không có ảnh tải lên nào.'
              : 'Không có ảnh nào cần dọn: mọi ảnh đều đang được dùng hoặc mới tải lên.',
          )
          setPanel({ kind: 'none' })
        } else {
          setPanel({ kind: 'cleanup', plan })
        }
      } catch (error) {
        setPanel({ kind: 'cleanup-error', message: error instanceof Error ? error.message : 'Không dọn được ảnh.' })
      }
    })

  /** Bước 2: sau khi xác nhận; kiểm tra lại toàn bộ trước khi xóa. */
  const confirmCleanup = (plan: CleanupPlan) =>
    run(async () => {
      try {
        const { removed, bytes, skipped } = await executeImageCleanup(plan)
        toast.info(
          `Đã dọn ${removed} ảnh không dùng (${formatBytes(bytes)}).` +
            (skipped > 0 ? ` Giữ lại ${skipped} ảnh vì vừa có nơi dùng tới.` : ''),
        )
        setPanel({ kind: 'none' })
      } catch (error) {
        setPanel({ kind: 'cleanup-error', message: error instanceof Error ? error.message : 'Không dọn được ảnh.' })
      }
    })

  const reset = () =>
    run(async () => {
      await resetDemoData()
      setPanel({ kind: 'none' })
      onChanged()
      toast.info('Đã khôi phục dữ liệu mẫu và xóa ảnh đã tải lên.')
    })

  const clearBackups = () =>
    run(async () => {
      clearDataBackups()
      setPanel({ kind: 'none' })
      toast.info('Đã xóa bản sao lưu dữ liệu cũ.')
    })

  const graceMinutes = IMAGE_GRACE_MS / 60000

  return (
    <section aria-labelledby="demo-data-title" className="mt-6 rounded-2xl border-2 border-ink/20 bg-white p-5">
      <h2 id="demo-data-title" className="mb-1 text-xl font-bold">
        {IS_SUPABASE ? 'Lưu trữ ảnh' : 'Dữ liệu demo trong trình duyệt'}
      </h2>
      <p className="mb-3 text-sm text-ink-soft">
        {IS_SUPABASE
          ? 'Truyện lưu trong database Supabase; ảnh tải lên lưu ở bucket riêng tư story-images.'
          : 'Truyện lưu ở localStorage, ảnh tải lên lưu ở IndexedDB. Chỉ có trên trình duyệt và máy này.'}
      </p>

      {state.status === 'loading' && <p className="text-sm text-ink-soft">Đang đọc dung lượng lưu trữ…</p>}
      {state.status === 'error' && <ErrorState message="Không đọc được thông tin lưu trữ." onRetry={reload} />}
      {state.status === 'success' && (
        <>
          <p>
            <strong>{state.data.storyCount}</strong> truyện{!IS_SUPABASE && ` (${formatBytes(state.data.storiesBytes)})`} ·{' '}
            <strong>{state.data.imageCount}</strong> ảnh tải lên ({formatBytes(state.data.imageBytes)}
            {state.data.unusedImageCount > 0 && `, ${state.data.unusedImageCount} ảnh không còn dùng`})
          </p>

          {panel.kind === 'cleanup' && (
            <div role="alertdialog" aria-label="Xác nhận dọn ảnh" className="mt-3 rounded-2xl bg-butter p-3">
              <p className="font-display text-lg font-bold">
                Sẽ xóa {panel.plan.candidates.length} ảnh không dùng ({formatBytes(panel.plan.bytes)})
              </p>
              <p className="mb-1 text-sm">
                Giữ lại: {panel.plan.keptInUse} ảnh đang nằm trong bản nháp hoặc bản xuất bản
                {panel.plan.keptByEditor > 0 && `, ${panel.plan.keptByEditor} ảnh đang dùng trong editor đang mở`}
                {panel.plan.keptByGrace > 0 && `, ${panel.plan.keptByGrace} ảnh mới tải lên (dưới ${graceMinutes} phút)`}.
              </p>
              <p className="mb-2 text-sm text-ink-soft">Không hoàn tác được. Ảnh được kiểm tra lại một lần nữa ngay trước khi xóa.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" size="sm" onClick={() => void confirmCleanup(panel.plan)} disabled={busy}>
                  Xóa {panel.plan.candidates.length} ảnh
                </Button>
                <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'none' })}>
                  Hủy
                </Button>
              </div>
            </div>
          )}

          {panel.kind === 'cleanup-error' && (
            <div role="alert" className="mt-3 rounded-2xl bg-[#ffe3e0] p-3">
              <p className="mb-2 font-semibold">{panel.message}</p>
              <p className="mb-2 text-sm">Không có ảnh nào bị xóa.</p>
              <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'none' })}>
                Đóng
              </Button>
            </div>
          )}

          {panel.kind === 'reset' && (
            <div role="alertdialog" aria-label="Xác nhận khôi phục dữ liệu mẫu" className="mt-3 rounded-2xl bg-[#ffe3e0] p-3">
              <p className="mb-2 font-semibold">
                Xóa mọi chỉnh sửa (cả bản nháp lẫn bản xuất bản) và ảnh đã tải lên, quay về 9 truyện mẫu ban đầu? Không hoàn tác được.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" size="sm" onClick={() => void reset()} disabled={busy}>
                  Khôi phục dữ liệu mẫu
                </Button>
                <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'none' })}>
                  Hủy
                </Button>
              </div>
            </div>
          )}

          {panel.kind === 'clear-backups' && (
            <div role="alertdialog" aria-label="Xác nhận xóa bản sao lưu" className="mt-3 rounded-2xl bg-[#ffe3e0] p-3">
              <p className="mb-2 font-semibold">Xóa bản sao lưu dữ liệu cũ? Sau đó không thể lấy lại dữ liệu gốc trước khi nâng cấp.</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="danger" size="sm" onClick={() => void clearBackups()} disabled={busy}>
                  Xóa bản sao lưu
                </Button>
                <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'none' })}>
                  Hủy
                </Button>
              </div>
            </div>
          )}

          {panel.kind === 'none' && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => void planCleanup()} disabled={busy}>
                Dọn ảnh không dùng
              </Button>
              {!IS_SUPABASE && (
                <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'reset' })} disabled={busy}>
                  Khôi phục dữ liệu mẫu
                </Button>
              )}
              {!IS_SUPABASE && hasDataBackups() && (
                <Button variant="white" size="sm" onClick={() => setPanel({ kind: 'clear-backups' })} disabled={busy}>
                  Xóa bản sao lưu dữ liệu cũ
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
