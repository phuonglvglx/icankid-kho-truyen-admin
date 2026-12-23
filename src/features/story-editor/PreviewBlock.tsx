import { useId, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Button } from '@/components/Button'
import { ResolvedImage } from '@/components/ResolvedImage'
import type { ImageAsset, StoryBlock } from '@/types/story'
import { ImagePicker } from './ImagePicker'

interface PreviewBlockProps {
  block: StoryBlock
  index: number
  total: number
  assets: ImageAsset[]
  /** Số trang của truyện và chỉ số trang hiện tại, để chọn trang đích khi chuyển khối. */
  pageCount: number
  pageIndex: number
  onUploadImage: (file: File) => Promise<ImageAsset>
  /** Gọi khi mở bảng chọn ảnh, để làm mới danh sách ảnh có sẵn. */
  onOpenPicker: () => void
  onMoveToPage: (targetPageIndex: number) => void
  onTextChange: (content: string) => void
  onImageChange: (changes: { imageUrl?: string; alt?: string }) => void
  onMove: (direction: -1 | 1) => void
  onDelete: () => void
}

const iconButton =
  'inline-flex size-10 cursor-pointer items-center justify-center rounded-full border border-ink/20 bg-white text-lg font-bold transition hover:bg-butter focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum disabled:pointer-events-none disabled:opacity-40'

/** Một block trong Preview Editor: kéo thả, lên/xuống, xóa và chỉnh nội dung. */
export function PreviewBlock({
  block,
  index,
  total,
  assets,
  pageCount,
  pageIndex,
  onUploadImage,
  onOpenPicker,
  onMoveToPage,
  onTextChange,
  onImageChange,
  onMove,
  onDelete,
}: PreviewBlockProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: block.id })
  const fieldId = useId()
  const [pickingImage, setPickingImage] = useState(false)

  const isText = block.type === 'text'
  const label = `${isText ? 'Đoạn văn' : 'Hình ảnh'} ${index + 1}`

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={`rounded-2xl border-2 border-ink/20 bg-white p-3 ${isDragging ? 'relative z-10 opacity-90 shadow-toy' : ''}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <button
          type="button"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Kéo để đổi vị trí: ${label}`}
          aria-roledescription="khối có thể kéo thả"
          className="inline-flex size-10 cursor-grab touch-none items-center justify-center rounded-full border-2 border-dashed border-ink/60 text-xl leading-none text-ink-soft hover:bg-butter focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum active:cursor-grabbing"
        >
          <span aria-hidden="true">⠿</span>
        </button>
        <span className={`whitespace-nowrap rounded-full border border-ink/20 px-3 py-0.5 text-sm font-bold ${isText ? 'bg-leaf' : 'bg-blush'}`}>
          {isText ? '📝 Đoạn văn' : '🖼️ Hình ảnh'}<span className="hidden sm:inline"> · {index + 1}/{total}</span>
        </span>
        <div className="ml-auto flex gap-1">
          <button type="button" className={iconButton} onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Chuyển lên: ${label}`}>
            <span aria-hidden="true">↑</span>
          </button>
          <button type="button" className={iconButton} onClick={() => onMove(1)} disabled={index === total - 1} aria-label={`Chuyển xuống: ${label}`}>
            <span aria-hidden="true">↓</span>
          </button>
          <button type="button" className={`${iconButton} hover:bg-[#ffb3b3]`} onClick={onDelete} aria-label={`Xóa: ${label}`}>
            <span aria-hidden="true">🗑</span>
          </button>
        </div>
      </div>

      {block.type === 'text' ? (
        <div>
          <label htmlFor={fieldId} className="sr-only">
            Nội dung {label}
          </label>
          <textarea
            id={fieldId}
            value={block.content}
            onChange={(event) => onTextChange(event.target.value)}
            rows={4}
            placeholder="Nhập nội dung đoạn văn…"
            className="w-full rounded-xl border-2 border-ink/30 bg-cream/50 p-3 text-lg leading-relaxed focus:border-plum focus:outline-4 focus:outline-offset-1 focus:outline-plum/40"
          />
          {!block.content.trim() && (
            <p className="mt-1 text-sm font-semibold text-[#a3321d]">Đoạn văn đang trống – bé sẽ không thấy gì ở đây.</p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <ResolvedImage
              src={block.imageUrl}
              alt={block.alt}
              width={400}
              height={300}
              className="aspect-[4/3] w-full shrink-0 rounded-xl border border-ink/20 bg-blush/30 object-contain sm:w-44"
            />
            <div className="flex flex-1 flex-col gap-2">
              <label htmlFor={fieldId} className="text-sm font-bold">
                Mô tả hình (cho trình đọc màn hình)
              </label>
              <input
                id={fieldId}
                value={block.alt}
                onChange={(event) => onImageChange({ alt: event.target.value })}
                className="min-h-10 w-full rounded-xl border-2 border-ink/30 bg-cream/50 px-3 focus:border-plum focus:outline-4 focus:outline-offset-1 focus:outline-plum/40"
              />
              <div>
                <Button
                  variant="pink"
                  size="sm"
                  onClick={() => {
                    if (!pickingImage) onOpenPicker()
                    setPickingImage((open) => !open)
                  }}
                >
                  {pickingImage ? 'Ẩn danh sách hình' : 'Đổi hình'}
                </Button>
              </div>
            </div>
          </div>
          {pickingImage && (
            <ImagePicker
              title="Chọn hình thay thế"
              assets={assets}
              selectedUrl={block.imageUrl}
              onUpload={onUploadImage}
              onPick={(asset) => {
                onImageChange({ imageUrl: asset.url, alt: asset.label })
                setPickingImage(false)
              }}
              onClose={() => setPickingImage(false)}
            />
          )}
        </div>
      )}

      {pageCount > 1 && (
        <div className="mt-2 flex justify-end">
          <label className="flex items-center gap-2 text-sm font-semibold text-ink-soft">
            <span className="sr-only">{`Chuyển ${label} sang trang khác`}</span>
            <select
              aria-label={`Chuyển ${label} sang trang khác`}
              value=""
              onChange={(event) => {
                if (event.target.value !== '') onMoveToPage(Number(event.target.value))
              }}
              className="min-h-9 cursor-pointer rounded-xl border-2 border-ink/20 bg-white px-2 text-sm font-semibold text-ink"
            >
              <option value="">Chuyển sang trang…</option>
              {Array.from({ length: pageCount }, (_, index) =>
                index === pageIndex ? null : (
                  <option key={index} value={index}>
                    Trang {index + 1}
                  </option>
                ),
              )}
            </select>
          </label>
        </div>
      )}
    </li>
  )
}
