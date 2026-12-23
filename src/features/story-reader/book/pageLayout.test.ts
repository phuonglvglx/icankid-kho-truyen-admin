import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { StoryBlock, StoryPage } from '../../../types/story.ts'
import {
  clampRatio,
  computeBookLayout,
  dominantRatio,
  imageRatio,
  inheritFrameRatios,
  isSameRatio,
  MAX_RATIO,
  MIN_RATIO,
  PAPER_RATIO,
  soleImageRef,
  UNKNOWN_IMAGE_RATIO,
} from './pageLayout.ts'

let seq = 0
const text = (content: string): StoryBlock => ({ id: `t${seq++}`, type: 'text', content, sortOrder: seq })
const image = (ref: string): StoryBlock => ({ id: `i${seq++}`, type: 'image', imageUrl: ref, alt: 'mô tả', sortOrder: seq })
const page = (...blocks: StoryBlock[]): StoryPage => ({ pageNumber: 1, blocks })

const dimsOf = (table: Record<string, [number, number] | undefined>) => (ref: string) => {
  const d = table[ref]
  return d ? { width: d[0], height: d[1] } : undefined
}

describe('soleImageRef: nhận diện "trang ảnh"', () => {
  it('đúng một ảnh, không chữ → trang ảnh', () => {
    assert.equal(soleImageRef(page(image('a'))), 'a')
  })
  it('một ảnh + chữ chỉ có khoảng trắng/xuống dòng vẫn là trang ảnh (chữ trống không hiển thị)', () => {
    assert.equal(soleImageRef(page(text('   \n\t '), image('a'), text(''))), 'a')
  })
  it('chữ + ảnh (có cả chú thích) → trang giấy', () => {
    assert.equal(soleImageRef(page(image('a'), text('Chú thích'))), null)
    assert.equal(soleImageRef(page(text('Mở đầu'), image('a'))), null)
  })
  it('nhiều ảnh (kể cả cùng một ảnh lặp) → trang giấy', () => {
    assert.equal(soleImageRef(page(image('a'), image('b'))), null)
    assert.equal(soleImageRef(page(image('a'), image('a'))), null)
  })
  it('trang trống, chỉ chữ, chỉ chữ trống → trang giấy', () => {
    assert.equal(soleImageRef(page()), null)
    assert.equal(soleImageRef(page(text('Chỉ có chữ'))), null)
    assert.equal(soleImageRef(page(text('  '))), null)
  })
  it('block ảnh có tham chiếu rỗng → không phải trang ảnh', () => {
    assert.equal(soleImageRef(page(image(''))), null)
    assert.equal(soleImageRef(page(image('   '))), null)
  })
})

describe('imageRatio: kích thước hợp lệ', () => {
  it('tính rộng/cao', () => {
    assert.equal(imageRatio({ width: 1600, height: 900 }), 1600 / 900)
    assert.equal(imageRatio({ width: 900, height: 1600 }), 900 / 1600)
    assert.equal(imageRatio({ width: 500, height: 500 }), 1)
  })
  it('thiếu, 0, âm, NaN, Infinity, sai kiểu → null', () => {
    for (const bad of [undefined, null, {}, { width: 100 }, { height: 100 }, { width: 0, height: 100 }, { width: 100, height: 0 }, { width: -1, height: 100 }, { width: Number.NaN, height: 100 }, { width: 100, height: Number.POSITIVE_INFINITY }, { width: '100' as unknown as number, height: 100 }]) {
      assert.equal(imageRatio(bad as never), null, JSON.stringify(bad))
    }
  })
})

describe('dominantRatio', () => {
  it('tỷ lệ trung vị của nhóm gần nhau', () => {
    const r = dominantRatio([1.76, 1.78, 1.8])
    assert.ok(r && r.size === 3 && Math.abs(r.ratio - 1.78) < 1e-9)
  })
  it('dung sai 3% tương đối: 1.0 và 1.03 cùng nhóm, 1.0 và 1.04 khác nhóm', () => {
    assert.equal(dominantRatio([1, 1.03])?.size, 2)
    assert.equal(dominantRatio([1, 1.04])?.size, 1)
  })
  it('nhóm đông nhất thắng; hòa → nhóm xuất hiện trước', () => {
    assert.equal(dominantRatio([0.75, 1.78, 1.78, 1.78])?.ratio, 1.78)
    assert.equal(dominantRatio([0.75, 1.78])?.ratio, 0.75)
  })
  it('rỗng → null', () => {
    assert.equal(dominantRatio([]), null)
  })
})

describe('clampRatio', () => {
  it('kẹp trong [0.5, 2]', () => {
    assert.equal(clampRatio(0.1), MIN_RATIO)
    assert.equal(clampRatio(5), MAX_RATIO)
    assert.equal(clampRatio(1.33), 1.33)
  })
})

describe('computeBookLayout', () => {
  it('không có trang ảnh → 3:4 như trước, mọi trang là giấy', () => {
    const layout = computeBookLayout([page(text('a')), page(text('b'), image('x')), page(image('x'), image('y')), page()], dimsOf({ x: [1600, 900] }))
    assert.equal(layout.ratio, PAPER_RATIO)
    assert.deepEqual(layout.kinds, ['paper', 'paper', 'paper', 'paper'])
    assert.equal(layout.uniform, true)
  })
  it('toàn ảnh ngang 16:9 → khung 16:9, đúng thứ tự loại trang', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b')), page(image('c'))], dimsOf({ a: [1600, 900], b: [1920, 1080], c: [1280, 720] }))
    assert.ok(Math.abs(layout.ratio - 16 / 9) < 1e-9)
    assert.deepEqual(layout.kinds, ['image', 'image', 'image'])
    assert.deepEqual(layout.imageRefs, ['a', 'b', 'c'])
    assert.equal(layout.uniform, true)
  })
  it('4:3, 1:1, 9:16', () => {
    assert.ok(Math.abs(computeBookLayout([page(image('a'))], dimsOf({ a: [800, 600] })).ratio - 4 / 3) < 1e-9)
    assert.equal(computeBookLayout([page(image('a'))], dimsOf({ a: [700, 700] })).ratio, 1)
    assert.ok(Math.abs(computeBookLayout([page(image('a'))], dimsOf({ a: [900, 1600] })).ratio - 9 / 16) < 1e-9)
  })
  it('tỷ lệ gần nhau trong 3% → trung vị; trang giấy xen kẽ không ảnh hưởng tỷ lệ', () => {
    const layout = computeBookLayout(
      [page(image('a')), page(text('chữ')), page(image('b')), page(image('c')), page(image('d'), text('chú thích'))],
      dimsOf({ a: [1000, 1000], b: [1020, 1000], c: [1010, 1000], d: [100, 900] }),
    )
    assert.ok(Math.abs(layout.ratio - 1.01) < 1e-9)
    assert.deepEqual(layout.kinds, ['image', 'paper', 'image', 'image', 'paper'])
    assert.equal(layout.uniform, true)
  })
  it('trộn dọc/ngang: `ratio` là nhóm đông nhất, uniform=false (khung từng trang xem frameRatios)', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b')), page(image('c'))], dimsOf({ a: [1600, 900], b: [900, 1600], c: [1600, 900] }))
    assert.ok(Math.abs(layout.ratio - 16 / 9) < 1e-9)
    assert.equal(layout.uniform, false)
  })
  it('thiếu/0/NaN kích thước: bỏ qua trang đó khi tính, vẫn là trang ảnh', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b')), page(image('c')), page(image('d'))], (ref) => (({ a: { width: 1000, height: 1000 }, b: { width: 0, height: 0 }, c: { width: Number.NaN, height: 5 } }) as Record<string, { width: number; height: number }>)[ref])
    assert.equal(layout.ratio, 1)
    assert.deepEqual(layout.kinds, ['image', 'image', 'image', 'image'])
    assert.equal(layout.uniform, true)
  })
  it('không trang ảnh nào có kích thước hợp lệ → 4:3', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b'))], () => ({ width: 0, height: 0 }))
    assert.equal(layout.ratio, UNKNOWN_IMAGE_RATIO)
    assert.deepEqual(layout.kinds, ['image', 'image'])
  })
  it('tỷ lệ cực đoan bị kẹp', () => {
    assert.equal(computeBookLayout([page(image('a'))], dimsOf({ a: [3000, 300] })).ratio, MAX_RATIO)
    assert.equal(computeBookLayout([page(image('a'))], dimsOf({ a: [300, 3000] })).ratio, MIN_RATIO)
  })
  it('truyện rỗng → 3:4, không lỗi', () => {
    const layout = computeBookLayout([], () => undefined)
    assert.equal(layout.ratio, PAPER_RATIO)
    assert.deepEqual(layout.kinds, [])
  })
})

describe('isSameRatio', () => {
  it('cùng khung khi lệch ≤ 3%, khác khung khi hơn', () => {
    assert.equal(isSameRatio(1, 1.029), true)
    assert.equal(isSameRatio(1.029, 1), true)
    assert.equal(isSameRatio(1, 1.04), false)
    assert.equal(isSameRatio(1.04, 1), false)
    assert.equal(isSameRatio(16 / 9, 9 / 16), false)
  })
})

describe('inheritFrameRatios: trang không có tỷ lệ kế thừa trang ảnh gần nhất phía trước', () => {
  it('kế thừa phía trước; trang đầu chưa có gì phía trước thì lấy phía sau; không có gì thì mặc định', () => {
    assert.deepEqual(inheritFrameRatios([null, 2, null, null, 0.5, null], 1), [2, 2, 2, 2, 0.5, 0.5])
    assert.deepEqual(inheritFrameRatios([null, null], 1.25), [1.25, 1.25])
    assert.deepEqual(inheritFrameRatios([], 1), [])
  })
  it('không đổi mảng đầu vào', () => {
    const input = [null, 2]
    inheritFrameRatios(input, 1)
    assert.deepEqual(input, [null, 2])
  })
})

describe('computeBookLayout: frameRatios (khung theo từng trang)', () => {
  const close = (a: number[], b: number[]) => {
    assert.equal(a.length, b.length)
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${i}: ${v} ≠ ${b[i]}`))
  }
  it('truyện đồng tỷ lệ: mọi trang đúng bằng `ratio` (không bao giờ remount)', () => {
    const layout = computeBookLayout([page(image('a')), page(text('chữ')), page(image('b')), page()], dimsOf({ a: [1600, 900], b: [1280, 720] }))
    close(layout.frameRatios, [16 / 9, 16 / 9, 16 / 9, 16 / 9])
    assert.ok(Math.abs(layout.minRatio - 16 / 9) < 1e-9)
  })
  it('ảnh trong dung sai 3% dùng đúng tỷ lệ chủ đạo (giữ khung của Giai đoạn A)', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b')), page(image('c'))], dimsOf({ a: [1000, 1000], b: [1020, 1000], c: [1010, 1000] }))
    assert.deepEqual(layout.frameRatios, [layout.ratio, layout.ratio, layout.ratio])
    assert.ok(Math.abs(layout.ratio - 1.01) < 1e-9)
  })
  it('xen kẽ ngang/dọc: mỗi trang có khung riêng; `ratio` vẫn là nhóm đông nhất', () => {
    const layout = computeBookLayout(
      [page(image('a')), page(image('b')), page(image('c')), page(image('d')), page(image('e'))],
      dimsOf({ a: [1600, 900], b: [900, 1600], c: [1600, 900], d: [900, 1600], e: [1600, 900] }),
    )
    close(layout.frameRatios, [16 / 9, 9 / 16, 16 / 9, 9 / 16, 16 / 9])
    assert.ok(Math.abs(layout.ratio - 16 / 9) < 1e-9)
    assert.ok(Math.abs(layout.minRatio - 9 / 16) < 1e-9)
    assert.equal(layout.uniform, false)
  })
  it('4 tỷ lệ 3:4, 4:3, 9:16, 16:9 đều có khung đúng tỷ lệ của mình', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b')), page(image('c')), page(image('d'))], dimsOf({ a: [600, 800], b: [800, 600], c: [900, 1600], d: [1600, 900] }))
    close(layout.frameRatios, [3 / 4, 4 / 3, 9 / 16, 16 / 9])
  })
  it('trang giấy kế thừa trang ảnh phía trước; trang giấy ở đầu kế thừa trang ảnh đầu tiên', () => {
    const layout = computeBookLayout(
      [page(text('Mở đầu')), page(image('a')), page(text('chữ')), page(image('b')), page(image('c'), text('chú thích')), page(image('d'))],
      dimsOf({ a: [1600, 900], b: [900, 1600], c: [1600, 900], d: [1600, 900] }),
    )
    assert.deepEqual(layout.kinds, ['paper', 'image', 'paper', 'image', 'paper', 'image'])
    close(layout.frameRatios, [16 / 9, 16 / 9, 16 / 9, 9 / 16, 9 / 16, 16 / 9])
  })
  it('trang ảnh chưa biết kích thước kế thừa như trang giấy (vẫn là trang ảnh)', () => {
    const layout = computeBookLayout([page(image('a')), page(image('x')), page(image('b'))], dimsOf({ a: [900, 1600], b: [1600, 900] }))
    assert.deepEqual(layout.kinds, ['image', 'image', 'image'])
    close(layout.frameRatios, [9 / 16, 9 / 16, 16 / 9])
  })
  it('tỷ lệ cực đoan bị kẹp ở từng trang', () => {
    const layout = computeBookLayout([page(image('a')), page(image('b'))], dimsOf({ a: [3000, 300], b: [300, 3000] }))
    assert.deepEqual(layout.frameRatios, [MAX_RATIO, MIN_RATIO])
    assert.equal(layout.minRatio, MIN_RATIO)
  })
  it('không có trang ảnh / không biết kích thước / truyện rỗng: mọi trang một khung mặc định', () => {
    assert.deepEqual(computeBookLayout([page(text('a')), page()], () => undefined).frameRatios, [PAPER_RATIO, PAPER_RATIO])
    assert.deepEqual(computeBookLayout([page(image('a')), page(text('b'))], () => undefined).frameRatios, [UNKNOWN_IMAGE_RATIO, UNKNOWN_IMAGE_RATIO])
    assert.deepEqual(computeBookLayout([], () => undefined).frameRatios, [])
    assert.equal(computeBookLayout([], () => undefined).minRatio, PAPER_RATIO)
  })
})
