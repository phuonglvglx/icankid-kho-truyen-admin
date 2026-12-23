import { useState } from 'react'
import { Button } from '@/components/Button'
import { IS_SUPABASE } from '@/config/dataSource'

interface DeleteStorySectionProps {
  /** Truyện đang có bản xuất bản (bé đang đọc): KHÔNG được xóa, phải gỡ khỏi thư viện trước. */
  published: boolean
  /** Xóa truyện; trả về thông báo lỗi hoặc null nếu thành công (khi đó trang sẽ chuyển đi). */
  onDelete: () => Promise<string | null>
  disabled?: boolean
}

/**
 * Xóa truyện CHƯA xuất bản (nháp / chờ duyệt). Truyện đang xuất bản không có nút xóa; database và repository cũng từ chối.
 * Ở chế độ Supabase, PDF gốc trong bucket riêng tư bị xóa cùng truyện; ảnh không còn dùng được dọn bằng "Dọn ảnh không dùng".
 */
export function DeleteStorySection({ published, onDelete, disabled = false }: DeleteStorySectionProps) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (published) {
    return (
      <section aria-label="Xóa truyện" className="rounded-2xl border-2 border-dashed border-ink/25 p-4 text-sm text-ink-soft">
        <strong className="text-ink">Xóa truyện:</strong> truyện đang xuất bản nên chưa xóa được. Hãy bấm “Gỡ khỏi thư viện” trước, rồi quay lại đây.
      </section>
    )
  }

  const confirm = async () => {
    setBusy(true)
    setError(null)
    const message = await onDelete()
    // Thành công: trang đã chuyển đi, không còn gì để cập nhật.
    if (message) {
      setError(message)
      setBusy(false)
    }
  }

  return (
    <section aria-label="Xóa truyện" className="rounded-2xl border-2 border-dashed border-ink/25 p-4">
      {!confirming ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="flex-1 text-sm text-ink-soft">
            Không cần truyện này nữa? Chỉ xóa được truyện <strong>chưa xuất bản</strong>.
          </p>
          <Button variant="danger" size="sm" onClick={() => setConfirming(true)} disabled={disabled}>
            Xóa truyện
          </Button>
        </div>
      ) : (
        <div role="alertdialog" aria-label="Xác nhận xóa truyện" className="rounded-2xl border-2 border-ink/20 bg-[#ffe3e0] p-3">
          <p className="font-display text-lg font-bold">Xóa truyện này?</p>
          <p className="mb-3 text-sm">
            {IS_SUPABASE ? (
              <>
                Bản nháp và <strong>PDF gốc</strong> đã tải lên sẽ bị xóa. Ảnh của truyện chưa bị xóa ngay: hãy dùng “Dọn ảnh không dùng” ở
                trang Tổng quan (ảnh vừa tải lên được giữ lại khoảng 10 phút). Không hoàn tác được.
              </>
            ) : (
              <>
                Truyện sẽ bị xóa khỏi trình duyệt này. Ảnh chưa bị xóa ngay: hãy dùng “Dọn ảnh không dùng” ở trang Tổng quan. Không hoàn tác được.
              </>
            )}
          </p>
          {error && (
            <p role="alert" className="mb-3 font-semibold text-[#a3321d]">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" size="sm" onClick={() => void confirm()} disabled={busy}>
              {busy ? 'Đang xóa…' : 'Xóa truyện'}
            </Button>
            <Button variant="white" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
              Hủy
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
