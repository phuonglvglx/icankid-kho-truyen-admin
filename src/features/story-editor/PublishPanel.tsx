import { Button } from '@/components/Button'
import { IS_SUPABASE } from '@/config/dataSource'

export type PublishFlow =
  | { step: 'checking' }
  | { step: 'problems'; problems: string[] }
  | { step: 'confirm-publish' }
  | { step: 'confirm-revert' }
  | { step: 'confirm-unpublish' }

interface PublishPanelProps {
  flow: PublishFlow
  /** Truyện đang có bản xuất bản (bé đang đọc): xuất bản sẽ THAY THẾ bản đó. */
  alreadyPublished: boolean
  onConfirm: () => void
  onCancel: () => void
}

const box = 'mb-1 rounded-2xl border-2 border-ink/20 p-4'

/** Khung kiểm tra & xác nhận trước khi xuất bản / chuyển về nháp. Chế độ demo local luôn nhắc đây là bản demo trong trình duyệt. */
export function PublishPanel({ flow, alreadyPublished, onConfirm, onCancel }: PublishPanelProps) {
  if (flow.step === 'checking') {
    return (
      <div role="status" className={`${box} bg-butter font-semibold`}>
        Đang kiểm tra tên truyện, nội dung và hình ảnh…
      </div>
    )
  }

  if (flow.step === 'problems') {
    return (
      <div role="alertdialog" aria-label="Chưa thể xuất bản" className={`${box} bg-[#ffe3e0]`}>
        <p className="font-display text-lg font-bold">Chưa thể xuất bản. Hãy sửa các vấn đề sau:</p>
        <ul className="my-2 list-disc space-y-1 pl-6">
          {flow.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
        <Button variant="white" size="sm" onClick={onCancel}>
          Đã hiểu
        </Button>
      </div>
    )
  }

  if (flow.step === 'confirm-revert') {
    return (
      <div role="alertdialog" aria-label="Xác nhận chuyển về nháp" className={`${box} bg-butter`}>
        <p className="font-display text-lg font-bold">Chuyển về nháp từ bản đã xuất bản?</p>
        <p className="mb-3">
          Bản nháp sẽ được đặt lại đúng bằng nội dung đang xuất bản; mọi chỉnh sửa chưa xuất bản sẽ bị bỏ.{' '}
          <strong>Bản đang xuất bản và nội dung bé đang đọc không thay đổi.</strong>
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onConfirm}>
            Chuyển về nháp
          </Button>
          <Button variant="white" size="sm" onClick={onCancel}>
            Hủy
          </Button>
        </div>
      </div>
    )
  }

  if (flow.step === 'confirm-unpublish') {
    return (
      <div role="alertdialog" aria-label="Xác nhận gỡ khỏi thư viện" className={`${box} bg-[#ffe3e0]`}>
        <p className="font-display text-lg font-bold">Gỡ truyện khỏi thư viện của bé?</p>
        <p className="mb-3">
          Bé sẽ không đọc được truyện này nữa. Bản nháp của bạn được giữ nguyên, nhưng bản đang xuất bản sẽ bị gỡ: muốn
          bé đọc lại, bạn cần xuất bản lại từ bản nháp.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" size="sm" onClick={onConfirm}>
            Gỡ khỏi thư viện
          </Button>
          <Button variant="white" size="sm" onClick={onCancel}>
            Hủy
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div role="alertdialog" aria-label="Xác nhận xuất bản" className={`${box} bg-leaf/50`}>
      <p className="font-display text-lg font-bold">
        {alreadyPublished ? 'Thay bản đang xuất bản bằng bản nháp này?' : IS_SUPABASE ? 'Xuất bản truyện này?' : 'Xuất bản demo truyện này?'}
      </p>
      <p className="mb-3">
        {alreadyPublished ? (
          <>
            Bé sẽ thấy <strong>nội dung mới ngay</strong> trong thư viện, và bản đang xuất bản hiện tại sẽ bị thay thế.
          </>
        ) : IS_SUPABASE ? (
          <>
            Các nhóm được phép xem truyện này sẽ thấy nó trong thư viện <strong>ngay sau khi xuất bản</strong>. Nhóm chỉ xem một số truyện
            được chọn thì cần thêm truyện này ở mục Nhóm mã truy cập.
          </>
        ) : (
          <>
            Truyện sẽ hiện trong thư viện của bé <strong>trên trình duyệt này</strong>.
          </>
        )}
        {!IS_SUPABASE && ' Đây là xuất bản demo, chưa phải xuất bản thật trên máy chủ.'}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="green" size="sm" onClick={onConfirm}>
          {alreadyPublished ? 'Thay bản xuất bản' : IS_SUPABASE ? 'Xuất bản' : 'Xuất bản demo'}
        </Button>
        <Button variant="white" size="sm" onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </div>
  )
}
