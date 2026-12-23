import { useState } from 'react'
import { Button } from '@/components/Button'
import { useAsync } from '@/hooks/useAsync'
import { getAccessGroupCode } from '@/services/accessGroupService'
import type { AccessGroup } from '@/types/access'
import { copyText } from '@/utils/clipboard'

const UNAVAILABLE: Record<'not_stored' | 'vault_not_configured' | 'vault_key_invalid' | 'unreadable' | 'demo', string> = {
  not_stored: 'Mã cũ không thể khôi phục. Nhóm này được tạo trước khi hệ thống lưu mã để xem lại; hãy đặt lại mã để tạo mã mới.',
  vault_not_configured: 'Máy chủ chưa cấu hình khóa lưu mã nên chưa xem lại được mã. Hãy nhờ người quản trị hệ thống cấu hình CODE_VAULT_KEY, hoặc đặt lại mã rồi chép ngay.',
  vault_key_invalid: 'Khóa lưu mã không hợp lệ. Hãy kiểm tra cấu hình CODE_VAULT_KEY.',
  unreadable: 'Không đọc được mã đã lưu của nhóm này. Hãy đặt lại mã để tạo mã mới.',
  demo: 'Chế độ demo local không lưu mã nên không có mã để xem.',
}

/**
 * Mã truy cập HIỆN TẠI của một nhóm (mở rộng trong thẻ nhóm). Tải theo yêu cầu cho ĐÚNG nhóm này khi admin bấm "Xem mã" — không bao giờ tải mã của
 * cả danh sách. Máy chủ giải mã và chỉ trả cho admin; mã chỉ nằm trong state của panel này (không lưu trình duyệt, không ghi log) và biến mất khi thu gọn.
 * Khi mã đổi (đặt lại mã → codeVersion tăng) panel tự tải lại mã mới.
 */
export function GroupCodePanel({ group, onReset }: { group: AccessGroup; onReset: () => void }) {
  const { state, reload } = useAsync(() => getAccessGroupCode(group.id), `${group.id}:${group.codeVersion}`)
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)

  if (state.status === 'loading') return <p role="status" data-testid="group-code-loading">Đang tải mã…</p>
  if (state.status === 'error') {
    return (
      <div role="alert" data-testid="group-code-error" className="flex flex-wrap items-center gap-2 rounded-xl bg-[#ffe3e0] p-3 text-sm">
        <span>Không tải được mã của nhóm này. Hãy thử lại.</span>
        <Button variant="white" size="sm" onClick={reload}>Thử lại</Button>
      </div>
    )
  }
  if (state.data.status === 'unavailable') {
    return (
      <div data-testid="group-code-unavailable" className="flex flex-col items-start gap-2 rounded-xl bg-butter p-3 text-sm">
        <p>{UNAVAILABLE[state.data.reason]}</p>
        {state.data.reason !== 'demo' && <Button variant="secondary" size="sm" onClick={onReset}>Đặt lại mã</Button>}
      </div>
    )
  }

  const { code } = state.data
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-butter p-3">
      <p className="text-sm text-ink-soft">Mã truy cập hiện tại của nhóm (đưa mã này cho bé/phụ huynh để vào đọc truyện):</p>
      <p
        data-testid="group-code"
        className="select-all break-all rounded-xl bg-white px-3 py-2 text-center font-mono text-2xl font-extrabold tracking-[0.15em] sm:text-3xl"
      >
        {code}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            void copyText(code).then((done) => setCopied(done ? 'yes' : 'failed'))
          }}
        >
          Sao chép mã
        </Button>
        <Button variant="white" size="sm" onClick={onReset}>Đặt lại mã</Button>
        <span role="status" className="text-sm font-semibold">
          {copied === 'yes' && 'Đã sao chép.'}
          {copied === 'failed' && 'Không sao chép tự động được, hãy chọn và chép mã ở trên.'}
        </span>
      </div>
    </div>
  )
}
