import { useId, useRef, useState, type DragEvent } from 'react'
import { Button } from '@/components/Button'
import { MAX_PDF_PAGES, MAX_PDF_SIZE_MB, validatePdfFile } from './validation'

const formatSize = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`

interface PdfUploadFieldProps {
  file: File | null
  onChange: (file: File | null) => void
  error?: string | null
  /** Khóa ô chọn (đang phân tích / đang lưu). */
  disabled?: boolean
}

/**
 * Ô chọn file PDF. Chỉ chọn file và kiểm tra nhanh loại/dung lượng theo thông tin của File; việc đọc nội dung (chữ ký PDF,
 * số trang, trích xuất) do features/pdf/extractPdfFile làm sau khi bấm "Phân tích PDF".
 */
export function PdfUploadField({ file, onChange, error, disabled = false }: PdfUploadFieldProps) {
  const inputId = useId()
  const errorId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  // Lỗi cụ thể của file vừa chọn (sai loại, quá lớn) ưu tiên hơn lỗi chung "chưa chọn file" của form
  const shownError = localError ?? error

  const accept = (candidate: File | undefined) => {
    if (!candidate || disabled) return
    const problem = validatePdfFile(candidate)
    setLocalError(problem)
    onChange(problem ? null : candidate)
  }

  const handleDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    accept(event.dataTransfer.files[0])
  }

  return (
    <div>
      <label htmlFor={inputId} className="mb-1 block font-display text-lg font-bold">
        File PDF truyện
      </label>
      <div
        onDragOver={(event) => {
          event.preventDefault()
          if (!disabled) setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-8 text-center transition ${
          dragging ? 'border-plum bg-blush/30' : shownError ? 'border-orange-deep bg-[#fff1ee]' : 'border-ink/50 bg-white'
        }`}
      >
        <span className="text-5xl" aria-hidden="true">
          📄
        </span>
        {file ? (
          <p className="font-semibold">
            {file.name} <span className="font-normal text-ink-soft">({formatSize(file.size)})</span>
          </p>
        ) : (
          <p className="text-ink-soft">Kéo thả file PDF vào đây hoặc bấm nút bên dưới</p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="pink" size="sm" onClick={() => inputRef.current?.click()} disabled={disabled}>
            {file ? 'Chọn file khác' : 'Chọn file PDF'}
          </Button>
          {file && (
            <Button
              variant="white"
              size="sm"
              disabled={disabled}
              onClick={() => {
                setLocalError(null)
                onChange(null)
                if (inputRef.current) inputRef.current.value = ''
              }}
            >
              Bỏ chọn
            </Button>
          )}
        </div>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept="application/pdf,.pdf"
          className="sr-only"
          disabled={disabled}
          aria-describedby={shownError ? errorId : undefined}
          onChange={(event) => accept(event.target.files?.[0])}
        />
        <p className="text-sm text-ink-soft">
          Tối đa {MAX_PDF_SIZE_MB} MB và {MAX_PDF_PAGES} trang
        </p>
      </div>
      {shownError && (
        <p id={errorId} role="alert" className="mt-2 font-semibold text-[#a3321d]">
          {shownError}
        </p>
      )}
    </div>
  )
}
