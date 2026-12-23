import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { ExtractedImageFile, ExtractedPage, ExtractionResult } from '../../features/pdf/types.ts'
import { PdfImportError, StorageError, StoryIdTakenError } from '../errors.ts'
import { runImport, type ImportDeps, type ImportProgress, type PdfImportInput } from './runImport.ts'

const image = (id: string, source: ExtractedImageFile['source'] = 'embedded'): ExtractedImageFile => ({
  id, pageNumber: Number(id.match(/^p(\d+)/)?.[1] ?? 1), source, mimeType: 'image/webp', width: 10, height: 10, fingerprint: id,
  blob: new Blob([new Uint8Array(8)], { type: 'image/webp' }),
})
const pages: ExtractedPage[] = [
  { pageNumber: 1, kind: 'text', textChars: 9, warnings: [], blocks: [{ type: 'text', content: 'Xin chào' }, { type: 'image', imageId: 'p1-i1', alt: 'a' }] },
  { pageNumber: 2, kind: 'scan', textChars: 0, warnings: [], blocks: [{ type: 'image', imageId: 'p2-snapshot', alt: 'b' }] },
]
const extraction = (over: Partial<ExtractionResult> = {}): ExtractionResult => ({
  pages, images: [image('p1-i1'), image('p2-snapshot', 'page-snapshot')], coverImageId: 'p1-i1',
  report: { pageCount: 2, textPages: 1, scanPages: 1, emptyPages: 0, textBlocks: 1, imageCount: 2, skippedImages: 0, repeatedImagesRemoved: 0, droppedPageNumbers: 0, isScanned: false, warnings: ['w'], durationMs: 1 },
  ...over,
})
const input = (over: Partial<PdfImportInput> = {}): PdfImportInput => ({
  title: 'Thỏ con', description: 'mô tả', category: 'animals',
  file: new File([new Uint8Array(4)], 'a.pdf', { type: 'application/pdf' }),
  extraction: extraction(), source: { name: 'a.pdf', size: 4, sha256: 'a'.repeat(64), pageCount: 2 }, ...over,
})

interface Harness { deps: ImportDeps; log: string[] }
/** failAt: tên bước giả lập lỗi; failUndo: nhãn hoàn tác bị lỗi */
function harness(opts: { failAt?: string; failUndo?: string[]; taken?: string[]; withSource?: boolean } = {}): Harness {
  const log: string[] = []
  let n = 0
  const maybeFail = (name: string) => {
    if (opts.failAt === name) throw new StorageError(`lỗi giả lập ở ${name}`)
  }
  const deps: ImportDeps = {
    async createDraftStory(i) {
      log.push(`create:${i.id}`)
      if (opts.taken?.includes(i.id)) throw new StoryIdTakenError(i.id)
      maybeFail('create')
    },
    async updateDraft(id, u) {
      log.push(`draft:${id}:${u.pages?.length}`)
      maybeFail('draft')
    },
    async setCoverImage(id, c) {
      log.push(`cover:${id}:${c}`)
      maybeFail('cover')
    },
    async setWorkflowStatus(id, s) {
      log.push(`status:${id}:${s}`)
      maybeFail('status')
    },
    async discardStory(id) {
      log.push(`discard:${id}`)
      if (opts.failUndo?.includes('discard')) throw new Error('x')
    },
    async uploadImage(file) {
      log.push(`image:${file.name}`)
      if (opts.failAt === 'image2' && log.filter((l) => l.startsWith('image:')).length === 2) throw new StorageError('lỗi ảnh 2')
      return { ref: `sb:uploads/${file.name}` }
    },
    async removeImage(ref) {
      log.push(`rm-image:${ref}`)
      if (opts.failUndo?.includes('image')) throw new Error('x')
    },
    random: () => `r${++n}ab`,
    makeId: (p) => `${p}-${++n}`,
  }
  if (opts.withSource ?? true) {
    deps.saveSource = async (id, _i, ctx) => {
      ctx.onProgress({ step: 'uploading-pdf' })
      log.push(`pdf-upload:${id}`)
      maybeFail('pdf-upload')
      ctx.registerUndo('PDF gốc', async () => {
        log.push('rm-pdf')
        if (opts.failUndo?.includes('pdf')) throw new Error('x')
      })
      ctx.onProgress({ step: 'saving-source' })
      log.push(`source-row:${id}`)
      maybeFail('source-row')
    }
  }
  return { deps, log }
}

describe('runImport: thành công', () => {
  it('đúng thứ tự: tạo → PDF → siêu dữ liệu → từng hình → nháp → bìa → review; bìa là hình nhúng đầu tiên', async () => {
    const h = harness()
    const events: ImportProgress[] = []
    const out = await runImport(input(), h.deps, (p) => events.push(p))
    assert.deepEqual(h.log, [
      'create:tho-con', 'pdf-upload:tho-con', 'source-row:tho-con',
      'image:pdf-p1-i1.webp', 'image:pdf-p2-snapshot.webp',
      'draft:tho-con:2', 'cover:tho-con:sb:uploads/pdf-p1-i1.webp', 'status:tho-con:review',
    ])
    assert.equal(out.storyId, 'tho-con')
    assert.equal(out.imageCount, 2)
    assert.equal(out.pageCount, 2)
    assert.equal(out.sourceSaved, true)
    assert.deepEqual(out.warnings, ['w'])
    const steps = events.map((e) => e.step)
    assert.ok(steps.indexOf('uploading-pdf') < steps.indexOf('uploading-images'))
    assert.deepEqual(events.filter((e) => e.step === 'uploading-images').map((e) => `${e.done}/${e.total}`), ['0/2', '1/2', '2/2'])
  })
  it('không có hình nhúng → giữ ảnh bìa mặc định, KHÔNG gọi đổi bìa', async () => {
    const h = harness()
    const e = extraction({ pages: [pages[1]], images: [image('p2-snapshot', 'page-snapshot')], coverImageId: null })
    const out = await runImport(input({ extraction: e }), h.deps)
    assert.ok(!h.log.some((l) => l.startsWith('cover:')))
    assert.equal(out.coverImage, '/illustrations/s1-cover.svg')
  })
  it('chế độ demo (không có saveSource): không tải PDF, sourceSaved=false', async () => {
    const h = harness({ withSource: false })
    const out = await runImport(input(), h.deps)
    assert.ok(!h.log.some((l) => l.startsWith('pdf-') || l.startsWith('source-')))
    assert.equal(out.sourceSaved, false)
  })
  it('id trùng → thử id kế (có hậu tố), không làm hỏng', async () => {
    const h = harness({ taken: ['tho-con'] })
    const out = await runImport(input(), h.deps)
    assert.notEqual(out.storyId, 'tho-con')
    assert.match(out.storyId, /^tho-con-[a-z0-9]{1,4}$/)
  })
  it('mọi id đều trùng → lỗi rõ ràng và không để lại gì', async () => {
    const h = harness({ taken: Array.from({ length: 50 }, () => '') })
    h.deps.createDraftStory = async (i) => {
      h.log.push(`create:${i.id}`)
      throw new StoryIdTakenError(i.id)
    }
    await assert.rejects(runImport(input(), h.deps), (e: unknown) => e instanceof PdfImportError && e.cleanedUp && /mã truyện/.test(e.message))
    assert.ok(!h.log.some((l) => l.startsWith('discard') || l.startsWith('image')))
  })
})

describe('runImport: lỗi ở từng bước → hoàn tác đúng thứ tự', () => {
  const fails = async (opts: Parameters<typeof harness>[0]) => {
    const h = harness(opts)
    const error = await runImport(input(), h.deps).then(() => null, (e: unknown) => e)
    assert.ok(error instanceof PdfImportError, 'phải ném PdfImportError')
    return { h, error }
  }
  it('tạo truyện lỗi → truyện chưa tồn tại nên vẫn gọi hủy là an toàn; không tải gì', async () => {
    const { h, error } = await fails({ failAt: 'create' })
    assert.equal(error.step, 'creating')
    assert.ok(!h.log.some((l) => l.startsWith('pdf-') || l.startsWith('image')))
    assert.equal(error.cleanedUp, true)
  })
  it('tải PDF lỗi → hủy truyện; chưa có ảnh', async () => {
    const { h, error } = await fails({ failAt: 'pdf-upload' })
    assert.equal(error.step, 'uploading-pdf')
    assert.deepEqual(h.log.slice(-1), ['discard:tho-con'])
    assert.ok(!h.log.some((l) => l.startsWith('image:')))
    assert.equal(error.cleanedUp, true)
  })
  it('lưu siêu dữ liệu lỗi sau khi PDF đã lên → xóa PDF rồi hủy truyện', async () => {
    const { h, error } = await fails({ failAt: 'source-row' })
    assert.deepEqual(h.log.slice(-2), ['rm-pdf', 'discard:tho-con'])
    assert.equal(error.cleanedUp, true)
  })
  it('hình thứ hai lỗi → xóa hình thứ nhất, rồi PDF, rồi truyện (thứ tự ngược)', async () => {
    const { h, error } = await fails({ failAt: 'image2' })
    assert.equal(error.step, 'uploading-images')
    assert.deepEqual(h.log.slice(-3), ['rm-image:sb:uploads/pdf-p1-i1.webp', 'rm-pdf', 'discard:tho-con'])
    assert.equal(error.cleanedUp, true)
    assert.match(error.message, /lỗi ảnh 2/)
  })
  it('ghi bản nháp lỗi → xóa cả hai hình, PDF, truyện', async () => {
    const { h } = await fails({ failAt: 'draft' })
    assert.deepEqual(h.log.slice(-4), ['rm-image:sb:uploads/pdf-p2-snapshot.webp', 'rm-image:sb:uploads/pdf-p1-i1.webp', 'rm-pdf', 'discard:tho-con'])
  })
  it('đặt trạng thái review lỗi ở bước cuối → vẫn hoàn tác toàn bộ (không để truyện "processing" mồ côi)', async () => {
    const { h, error } = await fails({ failAt: 'status' })
    assert.equal(error.step, 'finishing')
    assert.equal(h.log.at(-1), 'discard:tho-con')
  })
  it('đổi ảnh bìa lỗi → hoàn tác toàn bộ', async () => {
    const { h } = await fails({ failAt: 'cover' })
    assert.equal(h.log.at(-1), 'discard:tho-con')
  })
})

describe('runImport: hoàn tác cũng có thể lỗi → báo rõ phần còn sót, vẫn cố hoàn tác phần còn lại', () => {
  it('xóa ảnh lỗi nhưng vẫn xóa PDF và truyện; leftovers liệt kê ảnh', async () => {
    const h = harness({ failAt: 'draft', failUndo: ['image'] })
    const error = await runImport(input(), h.deps).then(() => null, (e: unknown) => e)
    assert.ok(error instanceof PdfImportError)
    assert.equal(error.cleanedUp, false)
    assert.equal(error.leftovers.length, 2)
    assert.ok(error.leftovers.every((l) => l.startsWith('ảnh ')))
    assert.ok(h.log.includes('rm-pdf') && h.log.includes('discard:tho-con'))
  })
  it('hủy truyện lỗi → leftovers chứa truyện', async () => {
    const h = harness({ failAt: 'draft', failUndo: ['discard'] })
    const error = await runImport(input(), h.deps).then(() => null, (e: unknown) => e)
    assert.ok(error instanceof PdfImportError)
    assert.deepEqual(error.leftovers, ['truyện "tho-con"'])
  })
})

describe('runImport: bảo vệ nội bộ', () => {
  it('hình chưa có tham chiếu (không lẽ xảy ra) → hủy thay vì lưu truyện thiếu hình', async () => {
    const h = harness()
    h.deps.uploadImage = async (file) => ({ ref: file.name.includes('snapshot') ? '' : `sb:uploads/${file.name}` })
    const error = await runImport(input(), h.deps).then(() => null, (e: unknown) => e)
    assert.ok(error instanceof PdfImportError)
    assert.match(error.message, /Lỗi nội bộ/)
    assert.equal(h.log.at(-1), 'discard:tho-con')
  })
})
