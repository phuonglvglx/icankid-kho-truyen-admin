import { Button } from '@/components/Button'
import type { SaveState } from './usePersistStory'

interface SaveIndicatorProps {
  saveState: SaveState
  dirty: boolean
  savedAt: Date | null
  onRetry: () => void
}

const timeFormatter = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Trạng thái lưu: Đang lưu / Đã lưu / Chưa lưu / Lỗi lưu. */
export function SaveIndicator({ saveState, dirty, savedAt, onRetry }: SaveIndicatorProps) {
  if (saveState.kind === 'error') {
    return (
      <span role="alert" className="inline-flex flex-wrap items-center gap-2 rounded-2xl bg-[#ffe3e0] px-3 py-1 text-sm font-bold text-[#a3321d]">
        <span>⚠ Lỗi lưu: {saveState.message}</span>
        <Button variant="danger" size="sm" onClick={onRetry}>
          Thử lại
        </Button>
      </span>
    )
  }

  let text: string
  let tone: string
  if (saveState.kind === 'saving') {
    text = '⟳ Đang lưu…'
    tone = 'bg-butter text-ink'
  } else if (dirty) {
    text = '● Chưa lưu'
    tone = 'bg-[#ffe3e0] text-[#a3321d]'
  } else {
    text = savedAt ? `✓ Đã lưu lúc ${timeFormatter.format(savedAt)}` : '✓ Đã lưu'
    tone = 'text-ink-soft'
  }

  return (
    <span role="status" className={`rounded-full px-3 py-0.5 text-sm font-bold ${tone}`}>
      {text}
    </span>
  )
}
