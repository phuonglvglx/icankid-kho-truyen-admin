import { useState } from 'react'
import { Button } from '@/components/Button'
import { Notice } from '@/components/Notice'
import { useToast } from '@/components/useToast'
import { createSourcePdfUrl, type StorySource } from '@/services/pdfSourceService'
import { formatDate } from '@/utils/date'

interface ImportInfoPanelProps {
  storyId: string
  /** Nguồn PDF đã lưu trên máy chủ (chỉ chế độ Supabase). */
  source: StorySource | null
  /** Cảnh báo của lần nhập vừa xong (truyền qua điều hướng); dùng cho chế độ demo, nơi không lưu PDF gốc. */
  freshWarnings: string[]
  /** Vừa nhập PDF xong (có trạng thái điều hướng): luôn hiện panel, kể cả khi không có cảnh báo, để nhắc rõ PDF gốc có được lưu hay không. */
  freshImport?: boolean
}

const formatSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)

/**
 * Thông tin về PDF mà truyện được nhập từ đó: cảnh báo cần xử lý thủ công (trang quét, trang trống…) và nút mở PDF gốc để
 * đối chiếu khi gõ lại chữ. PDF gốc chỉ mở được bằng liên kết ký ngắn hạn dành cho admin; bé không bao giờ thấy PDF.
 */
export function ImportInfoPanel({ storyId, source, freshWarnings, freshImport = false }: ImportInfoPanelProps) {
  const toast = useToast()
  const [hidden, setHidden] = useState(false)
  const [opening, setOpening] = useState(false)

  const stored = source?.extraction
  const warnings = freshWarnings.length > 0 ? freshWarnings : (stored?.warnings ?? [])
  if (hidden || (!source && warnings.length === 0 && !freshImport)) return null

  const openPdf = async () => {
    setOpening(true)
    try {
      const url = await createSourcePdfUrl(storyId)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không mở được PDF gốc.')
    } finally {
      setOpening(false)
    }
  }

  return (
    <Notice tone={warnings.length > 0 ? 'warning' : 'info'}>
      <div className="flex flex-col gap-2">
        {source && (
          <p>
            <strong>Nhập từ PDF:</strong> {source.originalName} ({source.pageCount} trang, {formatSize(source.sizeBytes)}) ngày{' '}
            {formatDate(source.createdAt)}.
            {stored && (
              <>
                {' '}
                {stored.textPages} trang có chữ
                {stored.scanPages > 0 ? `, ${stored.scanPages} trang không có chữ cho giọng đọc` : ''}
                {stored.emptyPages > 0 ? `, ${stored.emptyPages} trang trống` : ''}.
              </>
            )}
          </p>
        )}
        {!source && (
          <p>
            <strong>Nhập từ PDF (chế độ demo):</strong> PDF gốc không được lưu; truyện chỉ nằm trong trình duyệt này.
          </p>
        )}
        {warnings.length > 0 && (
          <ul className="list-disc pl-5">
            {warnings.slice(0, 8).map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          {source && (
            <Button variant="white" size="sm" onClick={() => void openPdf()} disabled={opening}>
              {opening ? 'Đang mở…' : 'Mở PDF gốc'}
            </Button>
          )}
          <Button variant="white" size="sm" onClick={() => setHidden(true)}>
            Ẩn thông báo
          </Button>
        </div>
      </div>
    </Notice>
  )
}
