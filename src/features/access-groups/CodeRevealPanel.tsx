import { useState } from 'react'
import { Button } from '@/components/Button'
import type { CodeReveal } from '@/types/access'
import { copyText } from '@/utils/clipboard'

/**
 * Hiển thị mã ngay sau khi tạo nhóm / đặt lại mã. Mã đã được máy chủ lưu dạng mã hóa (reveal.stored) nên admin xem lại được bằng "Xem mã" của nhóm;
 * nếu máy chủ chưa cấu hình khóa lưu mã (stored = false) thì đây là lần duy nhất mã hiện ra. Mã chỉ nằm trong state của trang này và biến mất
 * khi bấm "Tôi đã lưu mã" hoặc rời trang.
 */
export function CodeRevealPanel({ reveal, onDone }: { reveal: CodeReveal; onDone: () => void }) {
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null)

  const copy = async () => {
    // Clipboard API, rồi đường dự phòng; cả hai thất bại thì người dùng tự chép từ ô bên dưới
    setCopied((await copyText(reveal.code)) ? 'yes' : 'failed')
  }

  return (
    <section
      aria-labelledby="code-reveal-title"
      className="mb-6 rounded-2xl border-2 border-[#e0b33b] bg-butter p-5 shadow-toy-sm"
    >
      <h2 id="code-reveal-title" className="text-xl font-bold">
        {reveal.kind === 'created' ? 'Đã tạo nhóm' : 'Đã đặt lại mã'} “{reveal.groupName}”
      </h2>
      <p className="mt-1 text-sm" data-testid="reveal-note">
        {reveal.stored ? (
          <>Mã đã được lưu mã hóa: bạn có thể xem lại bất cứ lúc nào bằng nút <strong>Xem mã</strong> của nhóm.</>
        ) : reveal.storeProblem === 'invalid_key' ? (
          <>
            Đây là <strong>lần duy nhất</strong> mã hiện ra: khóa lưu mã không hợp lệ nên không xem lại được. Hãy kiểm tra cấu hình CODE_VAULT_KEY. Nếu mất mã, hãy đặt lại mã.
          </>
        ) : (
          <>
            Đây là <strong>lần duy nhất</strong> mã hiện ra: máy chủ chưa cấu hình khóa lưu mã nên không xem lại được. Nếu mất, hãy đặt lại mã.
          </>
        )}
        {reveal.kind === 'reset' && ' Mã cũ đã hết hiệu lực và mọi phiên cũ của nhóm này đã bị đăng xuất.'}
      </p>
      <p
        data-testid="revealed-code"
        className="my-4 select-all rounded-xl bg-white px-4 py-3 text-center font-mono text-3xl font-extrabold tracking-[0.2em]"
      >
        {reveal.code}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={copy}>
          Sao chép mã
        </Button>
        <Button variant="primary" onClick={onDone}>
          Tôi đã lưu mã
        </Button>
        <span role="status" className="text-sm font-semibold">
          {copied === 'yes' && 'Đã sao chép.'}
          {copied === 'failed' && 'Không sao chép tự động được, hãy chọn và chép mã ở trên.'}
        </span>
      </div>
    </section>
  )
}
