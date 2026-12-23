import { useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { ResolvedImage } from '@/components/ResolvedImage'
import { IS_SUPABASE } from '@/config/dataSource'
import type { ImageAsset } from '@/types/story'

interface ImagePickerProps {
  title: string
  assets: ImageAsset[]
  selectedUrl?: string
  onPick: (asset: ImageAsset) => void
  /** Tải ảnh từ máy lên kho và trả về tham chiếu; ném lỗi tiếng Việt nếu ảnh không hợp lệ. */
  onUpload: (file: File) => Promise<ImageAsset>
  onClose: () => void
  /** Cho phép tải ảnh mới từ máy (mặc định có). Tắt khi chọn ảnh bìa: bìa phải là hình đã có trong truyện. */
  allowUpload?: boolean
}

/**
 * Bảng chọn hình: tải ảnh từ máy, hoặc chọn ảnh đã tải lên / hình có sẵn (gồm cả hình trích xuất từ PDF).
 */
export function ImagePicker({ title, assets, selectedUrl, onPick, onUpload, onClose, allowUpload = true }: ImagePickerProps) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleFile = async (file: File | undefined) => {
    if (!file) return
    setError(null)
    setUploading(true)
    try {
      onPick(await onUpload(file))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không tải được ảnh này.')
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="rounded-2xl border-2 border-ink/20 bg-blush/20 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-lg font-bold">{title}</h3>
        <div className="flex gap-2">
          {allowUpload && (
            <Button variant="primary" size="sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
              {uploading ? 'Đang xử lý ảnh…' : '⬆ Tải ảnh từ máy'}
            </Button>
          )}
          <Button variant="white" size="sm" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
      {allowUpload && (
        <>
          <label htmlFor={inputId} className="sr-only">
            Chọn ảnh từ máy tính
          </label>
          <input
            ref={inputRef}
            id={inputId}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            onChange={(event) => void handleFile(event.target.files?.[0])}
          />
          <p className="mb-2 text-xs text-ink-soft">
            PNG, JPG hoặc WebP, tối đa 15 MB. Ảnh lớn được tự thu nhỏ (giữ nguyên tỷ lệ) và{' '}
            {IS_SUPABASE ? 'lưu trong kho riêng tư trên máy chủ.' : 'lưu trong trình duyệt này.'}
          </p>
        </>
      )}
      {error && (
        <p role="alert" className="mb-2 rounded-xl bg-[#ffe3e0] px-3 py-2 text-sm font-semibold text-[#a3321d]">
          {error}
        </p>
      )}
      {assets.length === 0 ? (
        <p className="py-4 text-center text-ink-soft">Chưa có hình nào để chọn.</p>
      ) : (
        <ul className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
          {assets.map((asset) => {
            const selected = asset.url === selectedUrl
            return (
              <li key={asset.url}>
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onPick(asset)}
                  className={`group block w-full cursor-pointer overflow-hidden rounded-xl border-2 bg-white text-left transition focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum ${
                    selected ? 'border-orange-deep' : 'border-ink/40 hover:border-ink'
                  }`}
                >
                  <ResolvedImage
                    src={asset.url}
                    alt=""
                    width={400}
                    height={300}
                    loading="lazy"
                    className="aspect-[4/3] w-full bg-blush/30 object-contain"
                  />
                  <span className="line-clamp-2 block px-2 py-1 text-xs leading-tight">{asset.label}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
