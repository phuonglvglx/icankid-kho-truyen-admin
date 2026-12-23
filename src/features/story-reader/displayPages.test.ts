import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { StoryBlock, StoryPage } from '../../types/story.ts'
import {
  FIGURE_MAX_RATIO,
  PHOTO_TEXT_FRAME_STEPS,
  PORTRAIT_MAX_RATIO,
  buildDisplayPages,
  estimateTextHeight,
  figureBoxRatio,
  hasText,
  imageOrientation,
  isTextOnly,
  photoTextFrameRatio,
  snapFrameRatio,
  sortedBlocks,
  withPageFrames,
} from './displayPages.ts'
import { computeBookLayout, isSameRatio } from './book/pageLayout.ts'
import { pageSpeechText } from './speech/pageSpeech.ts'

const text = (id: string, content: string, sortOrder: number): StoryBlock => ({ id, type: 'text', content, sortOrder })
const image = (id: string, sortOrder: number, alt = `alt-${id}`): StoryBlock => ({ id, type: 'image', imageUrl: `img/${id}.png`, alt, sortOrder })
const page = (blocks: StoryBlock[]): StoryPage => ({ pageNumber: 1, blocks })

/** Kích thước theo id ảnh: land = 16:9, land2 = 3:2, tall = 9:16, tall2 = 3:4, sq = 1:1, near = 0,952, slim = 0,905, four3 = 4:3, pano = 10:1, unk = chưa biết. */
const DIMS: Record<string, { width?: number; height?: number }> = {
  'img/land.png': { width: 800, height: 450 },
  'img/land2.png': { width: 1200, height: 800 },
  'img/tall.png': { width: 450, height: 800 },
  'img/tall2.png': { width: 600, height: 800 },
  'img/sq.png': { width: 600, height: 600 },
  'img/near.png': { width: 600, height: 630 },
  'img/slim.png': { width: 570, height: 630 },
  'img/zero.png': { width: 0, height: 0 },
  'img/four3.png': { width: 800, height: 600 },
  'img/pano.png': { width: 2000, height: 200 },
}
const getDims = (ref: string) => DIMS[ref]
const ids = (blocks: StoryBlock[]) => blocks.map((b) => b.id)
const shape = (pages: StoryPage[]) => buildDisplayPages(pages, getDims).map((d) => ({ v: d.variant, ids: ids(d.blocks) }))

/** n câu, mỗi câu ~40 ký tự (khoảng 2 dòng ở cỡ chữ gọn của trang ảnh-chữ). */
const sentences = (n: number) => Array.from({ length: n }, (_, i) => `Bé thỏ nhỏ chạy qua cánh đồng số ${i + 1}.`).join(' ')

describe('imageOrientation', () => {
  test('ngang / dọc / vuông theo kích thước thật; không hợp lệ → null (không đoán)', () => {
    assert.equal(imageOrientation({ width: 800, height: 450 }), 'landscape')
    assert.equal(imageOrientation({ width: 450, height: 800 }), 'portrait')
    assert.equal(imageOrientation({ width: 600, height: 600 }), 'landscape')
    assert.equal(imageOrientation(null), null)
    assert.equal(imageOrientation(undefined), null)
    assert.equal(imageOrientation({ width: 0, height: 0 }), null)
    assert.equal(imageOrientation({ width: Number.NaN, height: 10 }), null)
    assert.equal(imageOrientation({ width: 10 }), null)
  })

  test('ngưỡng: ngay dưới PORTRAIT_MAX_RATIO là dọc, từ ngưỡng trở lên là ngang', () => {
    assert.equal(PORTRAIT_MAX_RATIO, 0.95)
    assert.equal(imageOrientation({ width: 949, height: 1000 }), 'portrait')
    assert.equal(imageOrientation({ width: 950, height: 1000 }), 'landscape')
  })
})

describe('buildDisplayPages: trang không cần tách', () => {
  test('chỉ chữ, chỉ một ảnh, trống, nhiều khối chữ liên tiếp: mỗi trang gốc một trang hiển thị', () => {
    assert.deepEqual(shape([page([text('a', 'Chỉ chữ.', 0)])]), [{ v: 'flow', ids: ['a'] }])
    assert.deepEqual(shape([page([image('land', 0)])]), [{ v: 'flow', ids: ['land'] }])
    assert.deepEqual(shape([page([])]), [{ v: 'flow', ids: [] }])
    assert.deepEqual(shape([page([text('a', 'Một.', 0), text('b', 'Hai.', 1), text('c', 'Ba.', 2)])]), [{ v: 'flow', ids: ['a', 'b', 'c'] }])
    assert.deepEqual(shape([page([text('w', '  ', 0), text('x', '', 1)])]), [{ v: 'flow', ids: ['w', 'x'] }])
  })

  test('ảnh chưa biết kích thước + chữ → nhóm đó giữ nguyên MỘT trang (không đoán theo tên/URL)', () => {
    assert.deepEqual(shape([page([image('unk', 0), text('t', 'Chữ.', 1)])]), [{ v: 'flow', ids: ['unk', 't'] }])
    assert.deepEqual(shape([page([image('zero', 0), text('t', 'Chữ.', 1)])]), [{ v: 'flow', ids: ['zero', 't'] }])
    const noDims = buildDisplayPages([page([image('tall', 0), text('t', 'Chữ.', 1)])], () => undefined)
    assert.equal(noDims.length, 1, 'tên "tall" trong URL không làm thay đổi gì khi thiếu kích thước')
    assert.equal(noDims[0].variant, 'flow')
  })
})

describe('2.1 – chữ đứng trước ảnh', () => {
  test('Text A → Image 1 → Text B → Image 2 → Text C = trang chữ A, ảnh 1 + chữ B, ảnh 2 + chữ C', () => {
    const out = shape([page([text('A', 'Chữ A.', 0), image('land', 1), text('B', 'Chữ B.', 2), image('land2', 3), text('C', 'Chữ C.', 4)])])
    assert.deepEqual(out, [
      { v: 'flow', ids: ['A'] },
      { v: 'photo-text', ids: ['land', 'B'] },
      { v: 'photo-text', ids: ['land2', 'C'] },
    ])
  })

  test('chữ A không bị ghép vào trang ảnh 1, kể cả khi A có nhiều đoạn', () => {
    const out = shape([page([text('A1', 'Một.', 0), text('A2', 'Hai.', 1), image('land', 2), text('B', 'Ba.', 3)])])
    assert.deepEqual(out, [
      { v: 'flow', ids: ['A1', 'A2'] },
      { v: 'photo-text', ids: ['land', 'B'] },
    ])
  })

  test('chữ rồi một ảnh ngang (không chữ sau): trang chữ, rồi trang ảnh full-bleed (ảnh KHÔNG bị đưa lên đầu)', () => {
    assert.deepEqual(shape([page([text('a', 'Một.', 0), text('b', 'Hai.', 1), image('land', 2)])]), [
      { v: 'flow', ids: ['a', 'b'] },
      { v: 'flow', ids: ['land'] },
    ])
  })
})

describe('2.2 – ảnh ngang có chữ liên quan: mỗi ảnh một trang', () => {
  test('ảnh + nhiều đoạn chữ → một trang, chữ giữ thứ tự', () => {
    assert.deepEqual(shape([page([image('land', 0), text('a', 'Một.', 1), text('b', 'Hai.', 2), text('c', 'Ba.', 3)])]), [{ v: 'photo-text', ids: ['land', 'a', 'b', 'c'] }])
  })

  test('hai ảnh ngang, mỗi ảnh có chữ riêng → hai trang, không gom ảnh', () => {
    const out = shape([page([image('land', 0), text('a', 'Chữ của ảnh 1.', 1), image('land2', 2), text('b', 'Chữ của ảnh 2.', 3), text('c', 'Thêm.', 4)])])
    assert.deepEqual(out, [
      { v: 'photo-text', ids: ['land', 'a'] },
      { v: 'photo-text', ids: ['land2', 'b', 'c'] },
    ])
  })

  test('hai ảnh liên tiếp không có chữ giữa chúng: ảnh thứ nhất là trang ảnh riêng, ảnh thứ hai nhận chữ phía sau', () => {
    assert.deepEqual(shape([page([image('land', 0), image('land2', 1), text('a', 'Chữ.', 2)])]), [
      { v: 'flow', ids: ['land'] },
      { v: 'photo-text', ids: ['land2', 'a'] },
    ])
  })

  test('ba ảnh liên tiếp, không chữ → ba trang ảnh riêng', () => {
    assert.deepEqual(shape([page([image('land', 0), image('land2', 1), image('sq', 2)])]), [
      { v: 'flow', ids: ['land'] },
      { v: 'flow', ids: ['land2'] },
      { v: 'flow', ids: ['sq'] },
    ])
  })

  test('ảnh cuối không có chữ phía sau → trang ảnh riêng', () => {
    assert.deepEqual(shape([page([image('land', 0), text('a', 'Chữ.', 1), image('land2', 2)])]), [
      { v: 'photo-text', ids: ['land', 'a'] },
      { v: 'flow', ids: ['land2'] },
    ])
  })

  test('ảnh vuông và gần vuông (≥ 0,95) tính là ngang → photo-text; 0,905 là dọc → tách', () => {
    for (const id of ['sq', 'near']) assert.equal(buildDisplayPages([page([image(id, 0), text('a', 'Chữ.', 1)])], getDims)[0].variant, 'photo-text', id)
    assert.deepEqual(shape([page([image('slim', 0), text('a', 'Chữ.', 1)])]), [
      { v: 'flow', ids: ['slim'] },
      { v: 'flow', ids: ['a'] },
    ])
  })

  test('ảnh panorama 10:1 + chữ vẫn là một trang photo-text', () => {
    assert.deepEqual(shape([page([image('pano', 0), text('a', 'Chữ.', 1)])]), [{ v: 'photo-text', ids: ['pano', 'a'] }])
  })
})

describe('2.3 – ảnh dọc có chữ: hai trang riêng, ảnh trước chữ sau', () => {
  test('ảnh rồi chữ → [trang ảnh, trang chữ]', () => {
    const out = buildDisplayPages([page([image('tall', 0), text('a', 'Chữ một.', 1), text('b', 'Chữ hai.', 2)])], getDims)
    assert.deepEqual(out.map((d) => ids(d.blocks)), [['tall'], ['a', 'b']])
    assert.deepEqual(out.map((d) => d.sourceIndex), [0, 0])
    assert.ok(out.every((d) => d.variant === 'flow'))
  })

  test('chữ – ảnh dọc – chữ → ba trang theo đúng thứ tự', () => {
    assert.deepEqual(shape([page([text('a', 'Trước.', 0), image('tall', 1), text('b', 'Sau.', 2)])]).map((d) => d.ids), [['a'], ['tall'], ['b']])
  })

  test('hai ảnh dọc liên tiếp + chữ → mỗi ảnh một trang, chữ một trang', () => {
    assert.deepEqual(shape([page([image('tall', 0), image('tall2', 1), text('a', 'Chữ.', 2)])]).map((d) => d.ids), [['tall'], ['tall2'], ['a']])
  })

  test('ảnh ngang rồi ảnh dọc rồi chữ: ảnh ngang là trang ảnh riêng, ảnh dọc và chữ tách', () => {
    assert.deepEqual(shape([page([image('land', 0), image('tall', 1), text('a', 'Chữ.', 2)])]).map((d) => d.ids), [['land'], ['tall'], ['a']])
  })

  test('ngang + chữ rồi dọc + chữ: photo-text rồi ảnh dọc rồi trang chữ', () => {
    assert.deepEqual(shape([page([image('land', 0), text('a', 'Một.', 1), image('tall', 2), text('b', 'Hai.', 3)])]), [
      { v: 'photo-text', ids: ['land', 'a'] },
      { v: 'flow', ids: ['tall'] },
      { v: 'flow', ids: ['b'] },
    ])
  })

  test('trang ảnh sau khi tách thực sự là "trang ảnh" của bố cục sách, trang chữ là trang giấy', () => {
    const out = buildDisplayPages([page([image('tall', 0), text('a', 'Chữ.', 1)])], getDims)
    const layout = computeBookLayout(out, getDims)
    assert.deepEqual(layout.kinds, ['image', 'paper'])
    assert.deepEqual(layout.imageRefs, ['img/tall.png', null])
  })
})

describe('2.4 – các trường hợp khác', () => {
  test('khối chữ trắng không tạo trang riêng và không bị mất', () => {
    const out = buildDisplayPages([page([text('w1', ' ', 0), image('tall', 1), text('w2', '', 2), text('a', 'Chữ.', 3), text('w3', '\n', 4)])], getDims)
    assert.deepEqual(out.map((d) => ids(d.blocks)), [['w1', 'tall'], ['w2', 'a', 'w3']])
    const photo = buildDisplayPages([page([text('w', '  ', 0), image('land', 1), text('a', 'Chữ.', 2)])], getDims)
    assert.equal(photo.length, 1)
    assert.equal(photo[0].variant, 'photo-text')
    assert.deepEqual(ids(photo[0].blocks), ['w', 'land', 'a'])
  })

  test('dùng sortOrder (không dùng thứ tự mảng); cùng sortOrder giữ thứ tự gốc (ổn định)', () => {
    const p = page([text('c', 'Ba.', 30), image('tall', 10), text('b', 'Hai.', 20), text('d', 'Bốn.', 30)])
    assert.deepEqual(ids(sortedBlocks(p)), ['tall', 'b', 'c', 'd'])
    assert.deepEqual(shape([p]).map((d) => d.ids), [['tall'], ['b', 'c', 'd']])
    const ties = page([image('land', 5), text('x', 'Một.', 5), text('y', 'Hai.', 5), text('z', 'Ba.', 5)])
    assert.deepEqual(shape([ties]), [{ v: 'photo-text', ids: ['land', 'x', 'y', 'z'] }])
  })

  test('không đổi dữ liệu gốc (mảng và đối tượng khối); khối hiển thị là chính đối tượng gốc, alt giữ nguyên', () => {
    const img = image('tall', 0, 'Chú mèo đứng trên mái nhà')
    const blocks = [text('a', 'Chữ.', 1), img]
    const copy = JSON.parse(JSON.stringify(blocks))
    const p = page(blocks)
    const out = buildDisplayPages([p], getDims)
    assert.deepEqual(blocks, copy)
    assert.equal(p.blocks, blocks)
    assert.equal(out[0].blocks[0], img)
  })

  test('nhiều trang gốc: sourceIndex đúng, việc tách trang trước không ảnh hưởng trang sau', () => {
    const out = buildDisplayPages(
      [page([text('a', 'Một.', 0)]), page([image('tall', 0), text('b', 'Hai.', 1)]), page([image('land', 0), text('c', 'Ba.', 1)]), page([image('tall2', 0)])],
      getDims,
    )
    assert.deepEqual(out.map((d) => d.sourceIndex), [0, 1, 1, 2, 3])
    assert.deepEqual(out.map((d) => d.variant), ['flow', 'flow', 'flow', 'photo-text', 'flow'])
  })

  test('bất biến trên 4000 trang ngẫu nhiên: ghép các trang hiển thị = đúng dãy khối đã sắp xếp (không mất, không nhân đôi, không đổi thứ tự)', () => {
    let seed = 987654
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const imageIds = ['land', 'land2', 'tall', 'tall2', 'sq', 'near', 'slim', 'unk', 'zero', 'pano', 'four3']
    for (let n = 0; n < 4000; n++) {
      const count = Math.floor(rnd() * 8)
      const blocks: StoryBlock[] = []
      for (let i = 0; i < count; i++) {
        const order = Math.floor(rnd() * 8) // có trùng sortOrder
        blocks.push(rnd() < 0.5 ? text(`t${i}`, rnd() < 0.2 ? '  ' : `Chữ ${i}.`, order) : image(imageIds[Math.floor(rnd() * imageIds.length)], order))
      }
      const src = page(blocks)
      const out = buildDisplayPages([src], getDims)
      const flat = out.flatMap((d) => d.blocks)
      const expected = sortedBlocks(src)
      assert.equal(flat.length, expected.length)
      flat.forEach((block, k) => assert.equal(block, expected[k], 'đúng khối (cùng đối tượng) đúng vị trí'))
      assert.ok(out.every((d) => d.sourceIndex === 0))
      assert.ok(out.length >= 1)
      if (blocks.length > 0) assert.ok(out.every((d) => d.blocks.length > 0), 'không có trang rỗng')
      for (const d of out) {
        const imgs = d.blocks.filter((b) => b.type === 'image').length
        assert.ok(imgs <= 1, 'không bao giờ gom nhiều ảnh vào một trang')
        if (d.variant === 'photo-text') {
          assert.equal(imgs, 1)
          assert.ok(d.blocks.some(hasText))
          const meaningful = d.blocks.filter((b) => b.type === 'image' || hasText(b))
          assert.equal(meaningful[0].type, 'image', 'ảnh đứng đầu trang, chữ là chữ SAU ảnh')
        }
        if (imgs === 1 && d.blocks.some(hasText)) assert.equal(d.variant === 'photo-text' || imageOrientation(getDims((d.blocks.find((b) => b.type === 'image') as { imageUrl: string }).imageUrl)) === null, true, 'ảnh + chữ chung trang chỉ khi ngang hoặc chưa biết kích thước')
      }
    }
  })

  test('TTS: chữ đọc được của các trang hiển thị ghép lại = chữ của trang gốc, đúng thứ tự, không nhân đôi; trang ảnh không có chữ, không đọc alt', () => {
    const src = page([text('a', 'Mở đầu.', 0), image('tall', 1, 'ảnh bí mật'), text('b', 'Kết thúc.', 2)])
    const out = buildDisplayPages([src], getDims)
    assert.deepEqual(out.map((d) => pageSpeechText(d)), ['Mở đầu.', '', 'Kết thúc.'])
    assert.equal(out.map((d) => pageSpeechText(d)).filter(Boolean).join('\n'), pageSpeechText(src))
    const wide = page([text('a', 'Một.', 0), image('land', 1, 'không đọc alt'), text('b', 'Hai.', 2), image('land2', 3, 'cũng không'), text('c', 'Ba.', 4)])
    const speech = buildDisplayPages([wide], getDims).map((d) => pageSpeechText(d))
    assert.deepEqual(speech, ['Một.', 'Hai.', 'Ba.'])
    assert.equal(speech.join('\n'), pageSpeechText(wide))
  })
})

describe('helpers', () => {
  test('isTextOnly / hasText', () => {
    assert.equal(isTextOnly([text('a', 'Chữ.', 0)]), true)
    assert.equal(isTextOnly([text('a', '  ', 0)]), false)
    assert.equal(isTextOnly([text('a', 'Chữ.', 0), image('land', 1)]), false)
    assert.equal(isTextOnly([]), false)
    assert.equal(hasText(text('a', ' x ', 0)), true)
    assert.equal(hasText(image('land', 0)), false)
  })
})

describe('3/4/5 – khung riêng của trang ảnh-ngang + chữ', () => {
  const ratioFor = (aspect: number, n: number) => photoTextFrameRatio(aspect, n === 0 ? [] : [sentences(n)])

  test('estimateTextHeight: không chữ = 0; tăng theo số dòng và số đoạn; xuống dòng thật được tính', () => {
    assert.equal(estimateTextHeight([]), 0)
    assert.equal(estimateTextHeight(['', '   ']), 0)
    assert.ok(estimateTextHeight(['a']) > 0)
    assert.ok(estimateTextHeight([sentences(6)]) > estimateTextHeight([sentences(2)]))
    assert.ok(estimateTextHeight(['một', 'hai']) > estimateTextHeight(['một hai']), 'hai đoạn có khoảng cách đoạn')
    assert.ok(estimateTextHeight(['một\nhai\nba']) > estimateTextHeight(['một hai ba']))
  })

  test('snapFrameRatio: hạ xuống bậc gần nhất không vượt quá; kẹp trong [bậc đầu, bậc cuối]', () => {
    const first = PHOTO_TEXT_FRAME_STEPS[0]
    const last = PHOTO_TEXT_FRAME_STEPS.at(-1) as number
    assert.equal(snapFrameRatio(0.1), first)
    assert.equal(snapFrameRatio(100), last)
    assert.equal(snapFrameRatio(0.89), 0.75)
    assert.equal(snapFrameRatio(0.9), 0.9)
    assert.equal(snapFrameRatio(1.05), 0.9)
    for (const step of PHOTO_TEXT_FRAME_STEPS) assert.equal(snapFrameRatio(step), step)
    for (let i = 1; i < PHOTO_TEXT_FRAME_STEPS.length; i++) assert.ok(PHOTO_TEXT_FRAME_STEPS[i] / PHOTO_TEXT_FRAME_STEPS[i - 1] > 1.03, 'các bậc cách nhau quá dung sai 3% để thật sự là khung khác nhau')
  })

  test('chữ ngắn → khung rộng; chữ dài hơn → khung cao hơn hoặc bằng; chữ rất dài → khung cao nhất (ảnh giữ cỡ, chữ cuộn)', () => {
    for (const aspect of [16 / 9, 3 / 2, 4 / 3, 1, 0.952]) {
      let previous = Infinity
      for (const n of [0, 1, 2, 4, 6, 10, 20, 60]) {
        const r = ratioFor(aspect, n)
        assert.ok(PHOTO_TEXT_FRAME_STEPS.includes(r), `${aspect}/${n} nằm trong các bậc`)
        assert.ok(r <= previous + 1e-9, `${aspect}: ${n} câu không được rộng hơn ít câu hơn`)
        previous = r
      }
      assert.equal(ratioFor(aspect, 60), PHOTO_TEXT_FRAME_STEPS[0])
    }
    assert.ok(ratioFor(16 / 9, 1) >= 1.1, '16:9 + một câu: khung rộng, ít khoảng trống')
    assert.ok(ratioFor(16 / 9, 6) < ratioFor(16 / 9, 1), '16:9 + 6 câu: khung cao hơn để chữ đủ chỗ')
    assert.ok(ratioFor(16 / 9, 6) <= 0.75, '16:9 + 6 câu: khung cao (≤ 0,75) để chữ đủ chỗ, không phải cuộn')
  })

  test('ảnh dẹt hơn rộng hơn (16:9) cho khung rộng hơn ảnh vuông ở cùng lượng chữ', () => {
    for (const n of [1, 2, 4]) assert.ok(ratioFor(16 / 9, n) >= ratioFor(1, n), `${n} câu`)
  })

  test('ảnh panorama 10:1: khung ảnh được kẹp ở FIGURE_MAX_RATIO nên khung trang KHÔNG đổi so với ảnh 2,2:1; ảnh cực rộng không làm hỏng khung', () => {
    assert.equal(figureBoxRatio(10), FIGURE_MAX_RATIO)
    assert.equal(figureBoxRatio(16 / 9), 16 / 9)
    for (const n of [0, 2, 6, 20]) assert.equal(ratioFor(10, n), ratioFor(FIGURE_MAX_RATIO, n))
    assert.equal(ratioFor(10, 1), PHOTO_TEXT_FRAME_STEPS.at(-1), 'khung rộng nhất cho chữ ngắn')
    assert.ok(ratioFor(10, 2) >= ratioFor(16 / 9, 2))
  })

  describe('withPageFrames', () => {
    const story = (...pages: StoryPage[]) => {
      const display = buildDisplayPages(pages, getDims)
      return { display, base: computeBookLayout(display, getDims) }
    }

    test('MỖI trang ảnh-chữ có khung riêng theo nội dung của nó, không bị ảnh trước/sau chi phối (kể cả ảnh 16:9 và 9:16 đứng cạnh)', () => {
      const photo = page([image('four3', 0), text('a', sentences(3), 1)])
      const alone = story(photo)
      const own = withPageFrames(alone.base, alone.display, getDims).frameRatios[0]
      assert.equal(own, photoTextFrameRatio(4 / 3, [sentences(3)]))
      for (const neighbour of [image('land', 0), image('tall', 0), image('pano', 0), image('sq', 0)]) {
        const before = story(page([neighbour]), photo)
        const after = story(photo, page([neighbour]))
        assert.equal(withPageFrames(before.base, before.display, getDims).frameRatios[1], own, `sau ảnh ${neighbour.id}`)
        assert.equal(withPageFrames(after.base, after.display, getDims).frameRatios[0], own, `trước ảnh ${neighbour.id}`)
      }
    })

    test('trang ảnh giữ khung của chính nó; trang chữ thuần kế thừa khung gần nhất phía trước, không có thì phía sau', () => {
      const { display, base } = story(
        page([text('t0', 'Mở đầu.', 0)]),
        page([image('land', 0), text('a', 'Chữ ngắn.', 1)]),
        page([text('t1', 'Giữa.', 0)]),
        page([image('tall', 0)]),
      )
      const out = withPageFrames(base, display, getDims)
      const photo = photoTextFrameRatio(16 / 9, ['Chữ ngắn.'])
      assert.deepEqual(out.kinds, ['paper', 'paper', 'paper', 'image'])
      assert.equal(out.frameRatios[1], photo)
      assert.equal(out.frameRatios[0], photo, 'trang chữ đầu truyện lấy khung của trang sau')
      assert.equal(out.frameRatios[2], photo, 'trang chữ ở giữa lấy khung của trang trước')
      assert.equal(out.frameRatios[3], base.frameRatios[3], 'trang ảnh giữ khung riêng')
      assert.equal(out.minRatio, Math.min(...out.frameRatios))
      assert.equal(out.uniform, false)
    })

    test('hai trang ảnh-chữ giống nhau về nội dung dùng CHUNG một khung → truyện đồng nhất, không dựng lại sách', () => {
      const { display, base } = story(page([image('land', 0), text('a', sentences(2), 1)]), page([image('land', 0), text('b', sentences(2), 1)]), page([text('c', 'Chữ.', 0)]))
      const out = withPageFrames(base, display, getDims)
      assert.equal(out.uniform, true)
      assert.ok(out.frameRatios.every((r) => r === out.frameRatios[0]))
      assert.equal(out.ratio, out.frameRatios[0])
    })

    test('chữ ngắn / vừa / dài trên cùng ảnh 16:9 cho các khung khác nhau (rộng → cao); ảnh nguyên bản không đổi', () => {
      const frame = (n: number) => {
        const s = story(page([image('land', 0), text('a', sentences(n), 1)]))
        return withPageFrames(s.base, s.display, getDims).frameRatios[0]
      }
      assert.ok(frame(1) > frame(6) && frame(6) >= frame(30))
      assert.equal(frame(30), PHOTO_TEXT_FRAME_STEPS[0])
    })

    test('truyện có trang ảnh: tỷ lệ chủ đạo `ratio` giữ nguyên; không có trang ảnh: ratio = khung chủ đạo', () => {
      const withImages = story(page([image('land', 0)]), page([image('land', 0), text('a', 'Chữ.', 1)]))
      assert.equal(withPageFrames(withImages.base, withImages.display, getDims).ratio, withImages.base.ratio)
      const none = story(page([image('four3', 0), text('a', sentences(1), 1)]), page([image('four3', 0), text('b', sentences(1), 1)]))
      const out = withPageFrames(none.base, none.display, getDims)
      assert.equal(out.ratio, out.frameRatios[0])
      assert.notEqual(out.ratio, none.base.ratio)
    })

    test('không có trang ảnh-chữ (hoặc kích thước ảnh chưa biết): trả về đúng layout đầu vào', () => {
      const noPhoto = story(page([text('a', 'Chỉ chữ.', 0)]), page([image('tall', 0)]))
      assert.equal(withPageFrames(noPhoto.base, noPhoto.display, getDims), noPhoto.base)
      const display = buildDisplayPages([page([image('land', 0), text('a', 'Chữ.', 1)])], getDims)
      const base = computeBookLayout(display, getDims)
      assert.equal(withPageFrames(base, display, () => undefined), base)
    })

    test('không đổi layout đầu vào', () => {
      const { display, base } = story(page([image('land', 0), text('a', sentences(8), 1)]))
      const copy = JSON.parse(JSON.stringify(base))
      withPageFrames(base, display, getDims)
      assert.deepEqual(JSON.parse(JSON.stringify(base)), copy)
    })

    test('các khung kề nhau chỉ khác nhau khi thật sự khác (cùng khung thì isSameRatio)', () => {
      const { display, base } = story(page([image('land', 0), text('a', sentences(2), 1)]), page([image('sq', 0), text('b', sentences(2), 1)]))
      const out = withPageFrames(base, display, getDims)
      assert.equal(isSameRatio(out.frameRatios[0], out.frameRatios[1]), out.frameRatios[0] === out.frameRatios[1])
    })
  })
})
