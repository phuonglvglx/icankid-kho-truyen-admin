import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { encodeWithinBudget, scaleToFit, type ImageEncoder } from './imageBudget.ts'
import { fingerprintDistance, fingerprintPixels, isMostlyBlank, SAME_IMAGE_DISTANCE } from './imageAnalysis.ts'
import { findRepeatedImages, selectEmbeddedImages, type RepeatEntry } from './imageSelection.ts'
import type { ImageCandidate } from './types.ts'

const blob = (size: number, type: string) => new Blob([new Uint8Array(size)], { type })
const budget = { maxBytes: 1000, maxDimension: 1600 }

describe('scaleToFit', () => {
  it('thu nhỏ giữ tỷ lệ, không phóng to', () => {
    assert.deepEqual(scaleToFit(3200, 1600, 1600), { width: 1600, height: 800 })
    assert.deepEqual(scaleToFit(800, 600, 1600), { width: 800, height: 600 })
  })
})

describe('encodeWithinBudget', () => {
  it('trả về lần mã hóa đầu tiên nằm trong ngân sách và giới hạn cạnh dài', async () => {
    const calls: Array<[number, number, string, number]> = []
    const encoder: ImageEncoder = async (w, h, mime, q) => {
      calls.push([w, h, mime, q])
      return blob(500, mime)
    }
    const out = await encodeWithinBudget(encoder, { width: 4000, height: 2000 }, budget)
    assert.ok(out)
    assert.equal(out.width, 1600)
    assert.equal(out.height, 800)
    assert.equal(out.mimeType, 'image/webp')
    assert.equal(calls.length, 1)
  })

  it('quá nặng thì giảm chất lượng rồi giảm kích thước cho tới khi vừa', async () => {
    // dung lượng tỷ lệ với diện tích và chất lượng
    const encoder: ImageEncoder = async (w, h, mime, q) => blob(Math.round(w * h * q * 0.002), mime)
    const out = await encodeWithinBudget(encoder, { width: 1000, height: 1000 }, budget)
    assert.ok(out)
    assert.ok(out.blob.size <= budget.maxBytes)
    assert.ok(out.width < 1000, 'phải đã giảm kích thước')
  })

  it('không nén vừa ngân sách ở mọi mức → null (không trả ảnh quá nặng)', async () => {
    const encoder: ImageEncoder = async (_w, _h, mime) => blob(5_000_000, mime)
    assert.equal(await encodeWithinBudget(encoder, { width: 1000, height: 1000 }, budget), null)
  })

  it('trình duyệt không mã hóa được WebP (trả PNG) → chuyển sang JPEG và không thử lại WebP', async () => {
    const calls: string[] = []
    const encoder: ImageEncoder = async (_w, _h, mime) => {
      calls.push(mime)
      return mime === 'image/webp' ? blob(500, 'image/png') : blob(500, 'image/jpeg')
    }
    const out = await encodeWithinBudget(encoder, { width: 100, height: 100 }, budget)
    assert.equal(out?.mimeType, 'image/png') // PNG hợp lệ và nằm trong ngân sách nên được nhận ngay
    assert.deepEqual(calls, ['image/webp'])
    const heavyPng: ImageEncoder = async (_w, _h, mime) => (mime === 'image/webp' ? blob(5000, 'image/png') : blob(400, 'image/jpeg'))
    const out2 = await encodeWithinBudget(heavyPng, { width: 100, height: 100 }, budget)
    assert.equal(out2?.mimeType, 'image/jpeg')
  })

  it('bộ mã hóa ném lỗi hoặc trả null → bỏ qua mức đó, cuối cùng null', async () => {
    const throwing: ImageEncoder = async () => {
      throw new Error('hết bộ nhớ')
    }
    assert.equal(await encodeWithinBudget(throwing, { width: 100, height: 100 }, budget), null)
    assert.equal(await encodeWithinBudget(async () => null, { width: 100, height: 100 }, budget), null)
  })

  it('kích thước nguồn không hợp lệ → null', async () => {
    assert.equal(await encodeWithinBudget(async (_w, _h, m) => blob(1, m), { width: 0, height: 10 }, budget), null)
  })

  it('loại tệp lạ (không phải webp/jpeg/png) bị từ chối', async () => {
    assert.equal(await encodeWithinBudget(async () => blob(10, 'image/gif'), { width: 10, height: 10 }, budget), null)
  })
})

const cand = (over: Partial<ImageCandidate> = {}): ImageCandidate => ({ key: 'a', x: 50, y: 100, width: 300, height: 200, pixelWidth: 600, pixelHeight: 400, ...over })

describe('selectEmbeddedImages', () => {
  const page = { width: 600, height: 800 }
  it('giữ ảnh lớn, theo thứ tự đọc', () => {
    const { selected, skipped } = selectEmbeddedImages([cand({ key: 'b', y: 400 }), cand({ key: 'a', y: 100 })], page)
    assert.deepEqual(selected.map((c) => c.key), ['a', 'b'])
    assert.equal(skipped, 0)
  })
  it('bỏ ảnh nhỏ, trang trí, đường kẻ, ít điểm ảnh', () => {
    const { selected, skipped } = selectEmbeddedImages(
      [
        cand({ key: 'icon', width: 20, height: 20 }),
        cand({ key: 'tiny-px', pixelWidth: 10, pixelHeight: 10 }),
        cand({ key: 'rule', width: 500, height: 4, pixelWidth: 500, pixelHeight: 4 }),
        cand({ key: 'small-area', width: 60, height: 60 }),
        cand({ key: 'ok' }),
      ],
      page,
    )
    assert.deepEqual(selected.map((c) => c.key), ['ok'])
    assert.equal(skipped, 4)
  })
  it('cùng một ảnh vẽ nhiều lần trên trang chỉ lấy một', () => {
    const { selected, skipped } = selectEmbeddedImages([cand({ key: 'a' }), cand({ key: 'a', y: 500 })], page)
    assert.equal(selected.length, 1)
    assert.equal(skipped, 1)
  })
})

describe('findRepeatedImages', () => {
  const logoSpot = { x: 0.05, y: 0.03, width: 0.15, height: 0.07 }
  const bigSpot = { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }
  const e = (fingerprint: string, pageNumber: number, placement = logoSpot): RepeatEntry => ({ fingerprint, pageNumber, placement })

  it('logo nhỏ, cùng vị trí, ở hầu hết các trang → bị loại; hình riêng từng trang không', () => {
    const entries = [...[1, 2, 3, 4].map((p) => e('LOGO', p)), ...[1, 2, 3, 4].map((p) => e(`rieng-${p}`, p, bigSpot))]
    assert.deepEqual([...findRepeatedImages(entries, 4)].sort(), [0, 1, 2, 3])
  })
  it('dưới ba trang, hoặc dưới một nửa số trang → giữ (truyện dài dùng lại một nhân vật)', () => {
    assert.equal(findRepeatedImages([1, 2].map((p) => e('x', p)), 2).size, 0)
    assert.equal(findRepeatedImages([1, 2, 3].map((p) => e('nen', p)), 60).size, 0)
  })
  it('hình LỚN lặp lại (ảnh nền, minh họa dùng lại) được giữ dù giống hệt nhau', () => {
    assert.equal(findRepeatedImages([1, 2, 3, 4].map((p) => e('nen', p, bigSpot)), 4).size, 0)
  })
  it('giống nhau nhưng đặt ở vị trí khác nhau → giữ (không phải logo cố định)', () => {
    const entries = [1, 2, 3, 4].map((p) => e('mat-troi', p, { ...logoSpot, x: 0.05 + p * 0.2 }))
    assert.equal(findRepeatedImages(entries, 4).size, 0)
  })
  it('gom các dấu vân tay chỉ lệch do làm tròn vào cùng một hình', () => {
    const base = '1.50:' + '8'.repeat(192)
    const near = '1.50:' + '8'.repeat(191) + '9'
    assert.equal(findRepeatedImages([e(base, 1), e(near, 2), e(base, 3), e(near, 4)], 4).size, 4)
  })
  it('hai hình khác nhau (cách xa) không bị gom', () => {
    const a = '1.50:' + '8'.repeat(192)
    const b2 = '1.50:' + 'f'.repeat(192)
    assert.equal(findRepeatedImages([e(a, 1), e(b2, 2), e(a, 3), e(b2, 4)], 4).size, 0)
  })
})

describe('phân tích điểm ảnh', () => {
  const fill = (w: number, h: number, rgba: [number, number, number, number]) => {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let i = 0; i < w * h; i++) data.set(rgba, i * 4)
    return data
  }
  it('isMostlyBlank: trắng, trong suốt → true; có nội dung → false', () => {
    assert.equal(isMostlyBlank(fill(50, 50, [255, 255, 255, 255])), true)
    assert.equal(isMostlyBlank(fill(50, 50, [0, 0, 0, 0])), true)
    const data = fill(50, 50, [255, 255, 255, 255])
    for (let i = 0; i < 400; i++) data.set([0, 0, 0, 255], i * 4) // 16% điểm đen
    assert.equal(isMostlyBlank(data), false)
    assert.equal(isMostlyBlank(new Uint8ClampedArray(0)), true)
  })
  it('fingerprintPixels: cùng ảnh ở hai độ phân giải → trùng; ảnh khác → khác', () => {
    const gradient = (w: number, h: number) => {
      const d = new Uint8ClampedArray(w * h * 4)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set([(x / w) * 255, (y / h) * 255, 128, 255], (y * w + x) * 4)
      return d
    }
    const a = fingerprintPixels(gradient(200, 100), 200, 100)
    assert.ok(fingerprintDistance(a, fingerprintPixels(gradient(400, 200), 400, 200)) <= SAME_IMAGE_DISTANCE)
    assert.ok(fingerprintDistance(a, fingerprintPixels(fill(200, 100, [10, 10, 10, 255]), 200, 100)) > SAME_IMAGE_DISTANCE)
    assert.equal(fingerprintDistance(a, fingerprintPixels(gradient(100, 200), 100, 200)), Number.POSITIVE_INFINITY, 'tỷ lệ khung khác nhau')
  })
})
