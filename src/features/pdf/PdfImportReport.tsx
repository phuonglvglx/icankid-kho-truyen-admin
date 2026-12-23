import { Notice } from '@/components/Notice'
import type { ExtractionResult, PdfSourceInfo } from './types'

const kindLabel = { text: 'Có chữ cho giọng đọc', scan: 'Không có chữ để đọc', empty: 'Trống' } as const
const MAX_WARNINGS = 10

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className={`rounded-2xl border-2 border-ink/20 p-3 ${tone}`}>
      <dd className="font-display text-3xl font-extrabold tabular-nums">{value}</dd>
      <dt className="text-sm font-semibold">{label}</dt>
    </div>
  )
}

const excerpt = (text: string) => (text.length > 70 ? `${text.slice(0, 70)}…` : text)

/**
 * Kết quả trích xuất để admin xem TRƯỚC khi tạo truyện: số trang theo loại, số hình, cảnh báo, và đoạn đầu của từng trang.
 * Không giả định PDF nào cũng có chữ: trang quét/trống được nêu rõ, kèm hướng xử lý thủ công (không OCR).
 */
export function PdfImportReport({ extraction, source }: { extraction: ExtractionResult; source: PdfSourceInfo }) {
  const { report, pages } = extraction
  const warnings = report.warnings.slice(0, MAX_WARNINGS)

  return (
    <section aria-labelledby="extract-title" className="rounded-2xl border-2 border-ink/20 bg-white p-4">
      <h2 id="extract-title" className="mb-1 text-xl font-bold">
        Kết quả đọc PDF
      </h2>
      <p className="mb-3 text-sm text-ink-soft">
        {source.name} · {source.pageCount} trang · đọc trong {(report.durationMs / 1000).toFixed(1)} giây
      </p>

      <dl className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Trang có chữ" value={report.textPages} tone="bg-leaf/60" />
        <Stat label="Trang không có chữ cho giọng đọc" value={report.scanPages} tone="bg-butter" />
        <Stat label="Trang trống" value={report.emptyPages} tone="bg-white" />
        <Stat label="Ảnh trang đã tạo" value={report.imageCount} tone="bg-blush/50" />
      </dl>

      {report.isScanned && (
        <Notice tone="warning" className="mb-3">
          <strong>PDF này không có lớp văn bản.</strong> Hệ thống không tự nhận dạng chữ (không OCR) nên giọng đọc không có gì để đọc. Mỗi trang
          đã có ảnh trang đầy đủ; nếu cần giọng đọc, hãy gõ lại chữ trong trình chỉnh sửa (chữ đó chỉ dành cho giọng đọc, không hiện trên trang).
        </Notice>
      )}
      <Notice tone="info" className="mb-3">
        Mỗi trang PDF được chuyển thành <strong>một ảnh hoàn chỉnh</strong> giống như khi mở PDF gốc. Chữ bên dưới chỉ lấy từ lớp văn bản của
        PDF và <strong>chỉ dành cho giọng đọc</strong>, không hiện thành trang chữ. Chữ nằm trong hình ảnh, chữ đã chuyển thành đường nét hoặc chữ
        trong chú thích vẫn hiện trên ảnh nhưng giọng đọc <strong>không đọc được</strong> (không có OCR).
      </Notice>
      {warnings.length > 0 && (
        <Notice tone="warning" className="mb-3">
          <p className="font-semibold">Lưu ý khi đọc PDF:</p>
          <ul className="list-disc pl-5">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
            {report.warnings.length > MAX_WARNINGS && <li>…và {report.warnings.length - MAX_WARNINGS} lưu ý khác.</li>}
          </ul>
        </Notice>
      )}

      <details className="rounded-xl border border-ink/20 bg-cream/60 p-3">
        <summary className="cursor-pointer font-semibold">Xem nhanh từng trang</summary>
        <ol className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm">
          {pages.map((page) => {
            const firstText = page.blocks.find((b) => b.type === 'text')
            const images = page.blocks.filter((b) => b.type === 'image').length
            return (
              <li key={page.pageNumber} className="flex flex-wrap gap-x-2">
                <span className="font-bold">Trang {page.pageNumber}</span>
                <span className="rounded-full bg-white px-2 text-xs font-bold">{kindLabel[page.kind]}</span>
                <span className="text-ink-soft">{images > 0 ? 'có ảnh trang' : 'không có ảnh trang'}</span>
                {firstText && firstText.type === 'text' && <span className="min-w-0 flex-1 basis-full sm:basis-auto">“{excerpt(firstText.content)}”</span>}
              </li>
            )
          })}
        </ol>
      </details>
    </section>
  )
}
