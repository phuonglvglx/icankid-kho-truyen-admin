import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Button } from '@/components/Button'
import { LoadingState } from '@/components/LoadingState'
import { Notice } from '@/components/Notice'
import { PageHeader } from '@/components/PageHeader'
import { useToast } from '@/components/useToast'
import { IS_SUPABASE } from '@/config/dataSource'
import { extractPdfFile, type PdfImport } from '@/features/pdf/extractPdfFile'
import { PdfExtractionError } from '@/features/pdf/pdfErrors'
import { PdfImportReport } from '@/features/pdf/PdfImportReport'
import { PdfUploadField } from '@/features/pdf/PdfUploadField'
import { MAX_PDF_PAGES, MAX_PDF_SIZE_MB } from '@/features/pdf/validation'
import { CATEGORIES } from '@/features/stories/categories'
import { PdfImportError } from '@/services/errors'
import { IMPORT_STEP_LABEL } from '@/services/pdfImport/pdfImportMapping'
import { importPdfAsStory, type ImportProgress } from '@/services/pdfImportService'
import type { CategoryId } from '@/types/story'

const STEPS = ['Tải PDF lên', 'Trích xuất chữ & hình', 'Duyệt & chỉnh sửa', 'Xuất bản']

const fieldClass =
  'min-h-12 w-full rounded-xl border-2 border-ink/20 bg-white px-4 text-lg focus:outline-4 focus:outline-offset-2 focus:outline-plum disabled:opacity-60'

type Phase =
  | { kind: 'form' }
  | { kind: 'analyzing'; page: number; pageCount: number | null }
  | { kind: 'review'; analysis: PdfImport }
  | { kind: 'saving'; progress: ImportProgress }

interface Failure {
  message: string
  /** Chỉ có khi lỗi xảy ra lúc lưu: đã hoàn tác sạch chưa, và phần còn sót. */
  cleanedUp?: boolean
  leftovers?: string[]
}

const prettyTitle = (fileName: string) => fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()

function analysisMessage(error: unknown): string {
  if (error instanceof PdfExtractionError) return error.message
  return 'Không đọc được file PDF này. Hãy thử file khác.'
}

/** Thêm truyện từ PDF (/admin/stories/new): chọn PDF → đọc chữ & hình → xem kết quả → tạo truyện → mở trình chỉnh sửa. */
export function AdminStoryNewPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const titleId = useId()
  const descId = useId()
  const categoryId = useId()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<CategoryId>(CATEGORIES[0].id)
  const [file, setFile] = useState<File | null>(null)
  const [errors, setErrors] = useState<{ title?: string; file?: string }>({})
  const [phase, setPhase] = useState<Phase>({ kind: 'form' })
  const [failure, setFailure] = useState<Failure | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const busy = phase.kind === 'analyzing' || phase.kind === 'saving'

  // Rời trang trong lúc đang đọc PDF: hủy việc đọc
  useEffect(() => () => abortRef.current?.abort(), [])

  // Đang lưu lên máy chủ: cảnh báo trước khi đóng tab (đóng giữa chừng có thể để lại truyện dở dang)
  useEffect(() => {
    if (phase.kind !== 'saving') return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [phase.kind])

  const chooseFile = (next: File | null) => {
    setFile(next)
    setFailure(null)
    setPhase({ kind: 'form' }) // đổi/bỏ file: kết quả phân tích cũ không còn đúng
    if (next) {
      setErrors((e) => ({ ...e, file: undefined }))
      if (!title.trim()) setTitle(prettyTitle(next.name))
    }
  }

  const analyze = async (event: FormEvent) => {
    event.preventDefault()
    const next: typeof errors = {}
    if (!title.trim()) next.title = 'Vui lòng nhập tên truyện.'
    if (!file) next.file = 'Vui lòng chọn file PDF.'
    setErrors(next)
    setFailure(null)
    if (Object.keys(next).length > 0 || !file) return

    const controller = new AbortController()
    abortRef.current = controller
    setPhase({ kind: 'analyzing', page: 0, pageCount: null })
    try {
      const analysis = await extractPdfFile(file, {
        signal: controller.signal,
        onProgress: (p) => setPhase({ kind: 'analyzing', page: p.pageNumber, pageCount: p.pageCount }),
      })
      setPhase({ kind: 'review', analysis })
    } catch (error) {
      setPhase({ kind: 'form' })
      if (error instanceof PdfExtractionError && error.code === 'cancelled') {
        toast.info('Đã hủy đọc PDF.')
      } else {
        setFailure({ message: analysisMessage(error) })
      }
    } finally {
      abortRef.current = null
    }
  }

  const create = async () => {
    if (phase.kind !== 'review' || !file) return
    const { analysis } = phase
    setFailure(null)
    setPhase({ kind: 'saving', progress: { step: 'creating' } })
    try {
      const outcome = await importPdfAsStory(
        { title, description, category, file, extraction: analysis.extraction, source: analysis.source },
        (progress) => setPhase({ kind: 'saving', progress }),
      )
      toast.success(
        outcome.sourceSaved
          ? 'Đã tạo truyện từ PDF. Hãy duyệt nội dung rồi xuất bản.'
          : 'Đã tạo truyện demo từ PDF (PDF gốc không được lưu). Hãy duyệt nội dung rồi xuất bản.',
      )
      navigate(`/admin/stories/${outcome.storyId}/preview`, { state: { importWarnings: outcome.warnings } })
    } catch (error) {
      setPhase({ kind: 'review', analysis })
      if (error instanceof PdfImportError) {
        setFailure({ message: error.message, cleanedUp: error.cleanedUp, leftovers: error.leftovers })
      } else {
        setFailure({ message: error instanceof Error ? error.message : 'Không tạo được truyện.' })
      }
    }
  }

  const currentStep = phase.kind === 'form' ? 0 : 1

  return (
    <>
      <PageHeader
        title="Thêm truyện mới"
        description="Nhập thông tin truyện và chọn file PDF. Hệ thống tách chữ và hình để bạn duyệt trước khi xuất bản."
        actions={
          <Link to="/admin/stories" className="rounded font-semibold text-plum underline underline-offset-4">
            ← Quay lại danh sách
          </Link>
        }
      />

      <ol aria-label="Quy trình" className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {STEPS.map((step, index) => (
          <li
            key={step}
            className={`rounded-2xl border border-ink/20 px-3 py-2 text-sm font-bold ${index === currentStep ? 'bg-lime' : 'bg-white text-ink-soft'}`}
          >
            <span className="mr-1 inline-flex size-6 items-center justify-center rounded-full bg-ink text-white">{index + 1}</span>
            {step}
          </li>
        ))}
      </ol>

      {IS_SUPABASE ? (
        <Notice className="mb-6">
          PDF được đọc ngay trong trình duyệt của bạn. Sau khi bạn bấm tạo truyện, <strong>PDF gốc được lưu riêng tư</strong> trên máy
          chủ (chỉ quản trị viên mở được, bé không bao giờ thấy PDF), còn chữ và hình trở thành bản nháp để bạn chỉnh sửa. Bé chỉ đọc được
          truyện sau khi bạn xuất bản.
        </Notice>
      ) : (
        <Notice tone="warning" className="mb-6">
          <strong>Chế độ demo local.</strong> Truyện tạo ra chỉ nằm trong <strong>trình duyệt hiện tại</strong> (chữ trong localStorage, hình trong
          IndexedDB); xóa dữ liệu trình duyệt là mất. <strong>PDF gốc KHÔNG được lưu</strong>. Muốn lưu thật, hãy dùng chế độ Supabase.
        </Notice>
      )}

      <form onSubmit={analyze} noValidate className="flex max-w-2xl flex-col gap-5">
        <div>
          <label htmlFor={titleId} className="mb-1 block font-display text-lg font-bold">
            Tên truyện
          </label>
          <input
            id={titleId}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            disabled={busy}
            aria-invalid={errors.title ? true : undefined}
            className={fieldClass}
            placeholder="Ví dụ: Thỏ con và củ cà rốt vàng"
          />
          {errors.title && (
            <p role="alert" className="mt-1 font-semibold text-[#a3321d]">
              {errors.title}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={descId} className="mb-1 block font-display text-lg font-bold">
            Mô tả ngắn
          </label>
          <textarea
            id={descId}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            rows={3}
            disabled={busy}
            className={`${fieldClass} py-3`}
            placeholder="Một hai câu giới thiệu truyện cho bé"
          />
        </div>

        <div>
          <label htmlFor={categoryId} className="mb-1 block font-display text-lg font-bold">
            Danh mục
          </label>
          <select id={categoryId} value={category} onChange={(e) => setCategory(e.target.value as CategoryId)} disabled={busy} className={fieldClass}>
            {CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.label}
              </option>
            ))}
          </select>
        </div>

        <div id="pdf" className="scroll-mt-6">
          <PdfUploadField file={file} onChange={chooseFile} error={errors.file} disabled={busy} />
        </div>

        {phase.kind === 'form' && (
          <div>
            <Button type="submit" size="lg">
              Phân tích PDF
            </Button>
            <p className="mt-2 text-sm text-ink-soft">
              Tối đa {MAX_PDF_SIZE_MB} MB và {MAX_PDF_PAGES} trang. Chưa có gì được lưu ở bước này.
            </p>
          </div>
        )}
      </form>

      {failure && (
        <div role="alert" className="mt-6 max-w-2xl rounded-2xl border-2 border-ink/20 bg-[#ffe3e0] p-4">
          <p className="font-display text-lg font-bold">Chưa làm xong</p>
          <p>{failure.message}</p>
          {failure.cleanedUp === true && <p className="mt-1 text-sm">Mọi thứ đã tạo dở đã được hoàn tác, không để lại gì. Bạn có thể thử lại.</p>}
          {failure.cleanedUp === false && (
            <div className="mt-2 text-sm">
              <p className="font-semibold">Chưa hoàn tác được hết. Còn sót lại:</p>
              <ul className="list-disc pl-5">
                {(failure.leftovers ?? []).map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p>Hãy vào Quản lý truyện để xóa truyện dở dang (nếu có), hoặc báo người quản trị hệ thống.</p>
            </div>
          )}
        </div>
      )}

      {phase.kind === 'analyzing' && (
        <div className="max-w-2xl">
          <LoadingState
            label={
              phase.pageCount ? `Đang đọc trang ${phase.page}/${phase.pageCount}…` : 'Đang mở PDF…'
            }
          />
          <div className="flex justify-center">
            <Button variant="white" onClick={() => abortRef.current?.abort()}>
              Hủy
            </Button>
          </div>
        </div>
      )}

      {phase.kind === 'review' && file && (
        <div className="mt-6 flex max-w-3xl flex-col gap-4">
          <PdfImportReport extraction={phase.analysis.extraction} source={phase.analysis.source} />
          <div className="flex flex-wrap gap-3">
            <Button size="lg" onClick={() => void create()}>
              Tạo truyện và mở trình chỉnh sửa
            </Button>
            <Button variant="white" size="lg" onClick={() => chooseFile(null)}>
              Chọn file khác
            </Button>
          </div>
        </div>
      )}

      {phase.kind === 'saving' && (
        <div className="max-w-2xl">
          <LoadingState
            label={
              phase.progress.step === 'uploading-images' && phase.progress.total
                ? `${IMPORT_STEP_LABEL['uploading-images']} ${phase.progress.done ?? 0}/${phase.progress.total}…`
                : IMPORT_STEP_LABEL[phase.progress.step]
            }
          />
          <p className="text-center text-sm font-semibold">Đừng đóng trang này cho tới khi xong.</p>
        </div>
      )}
    </>
  )
}
