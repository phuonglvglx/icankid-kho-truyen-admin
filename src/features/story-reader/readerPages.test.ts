import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { StoryBlock, StoryPage } from '../../types/story.ts'
import { computeBookLayout } from './book/pageLayout.ts'
import { sortedBlocks } from './displayPages.ts'
import { buildReaderPages, readerPageAccessibleText, storyHasImages } from './readerPages.ts'
import { pageSpeechText } from './speech/pageSpeech.ts'

const text = (id: string, content: string, sortOrder: number): StoryBlock => ({ id, type: 'text', content, sortOrder })
const image = (id: string, sortOrder: number, alt = `alt-${id}`): StoryBlock => ({ id, type: 'image', imageUrl: `img/${id}.png`, alt, sortOrder })
const page = (blocks: StoryBlock[]): StoryPage => ({ pageNumber: 1, blocks })

const DIMS: Record<string, { width: number; height: number }> = {
  'img/land.png': { width: 800, height: 450 },
  'img/tall.png': { width: 450, height: 800 },
}
const getDims = (ref: string) => DIMS[ref]
const ids = (blocks: StoryBlock[]) => blocks.map((b) => b.id)

/** Dãy chữ của truyện theo thứ tự đọc đúng: từng trang gốc theo sortOrder, cắt khoảng trắng, bỏ rỗng. */
const sourceTexts = (pages: StoryPage[]) =>
  pages.flatMap((p) => sortedBlocks(p).flatMap((b) => (b.type === 'text' && b.content.trim() !== '' ? [b.content.trim()] : [])))
/** Ghép chữ đọc của mọi trang trình đọc, tách lại thành từng đoạn. */
const readerTexts = (pages: StoryPage[]) =>
  buildReaderPages(pages, getDims).flatMap((p) => (p.speechText === '' ? [] : p.speechText.split('\n')))

describe('buildReaderPages: chỉ hiển thị hình ảnh', () => {
  test('ảnh ngang + chữ → một trang chỉ có ảnh, chữ nằm trong speechText', () => {
    const pages = buildReaderPages([page([image('land', 1), text('t', 'Hello there.', 2)])], getDims)
    assert.equal(pages.length, 1)
    assert.deepEqual(ids(pages[0].blocks), ['land'])
    assert.equal(pages[0].variant, 'flow')
    assert.equal(pages[0].speechText, 'Hello there.')
  })

  test('ảnh dọc + chữ → một trang ảnh (KHÔNG tách thành trang chữ)', () => {
    const pages = buildReaderPages([page([image('tall', 1), text('t', 'A tall tale.', 2)])], getDims)
    assert.equal(pages.length, 1)
    assert.deepEqual(ids(pages[0].blocks), ['tall'])
    assert.equal(pages[0].speechText, 'A tall tale.')
  })

  test('ảnh không có chữ → một trang ảnh, speechText rỗng', () => {
    const pages = buildReaderPages([page([image('land', 1)])], getDims)
    assert.equal(pages.length, 1)
    assert.equal(pages[0].speechText, '')
  })

  test('không trang nào chứa khối chữ (kể cả khi chưa biết kích thước ảnh)', () => {
    const src = [page([image('unk', 1), text('t', 'x', 2)]), page([text('t2', 'y', 1)]), page([image('land', 1), text('t3', 'z', 2)])]
    for (const p of buildReaderPages(src, getDims)) assert.ok(p.blocks.every((b) => b.type === 'image'))
  })

  test('mỗi trang ảnh đều là "trang ảnh" của bố cục sách (một ảnh, không chữ)', () => {
    const pages = buildReaderPages(
      [page([image('land', 1), text('a', 'One.', 2)]), page([text('b', 'Only text.', 1)]), page([image('tall', 1), text('c', 'Two.', 2)])],
      getDims,
    )
    const layout = computeBookLayout(pages, getDims)
    assert.deepEqual(layout.kinds, ['image', 'image'])
  })

  test('nhiều ảnh trong một trang gốc → mỗi ảnh một trang theo thứ tự sortOrder, chữ đi theo ảnh đứng trước nó', () => {
    const pages = buildReaderPages(
      [page([text('t2', 'Second.', 4), image('tall', 3), image('land', 1), text('t1', 'First.', 2)])],
      getDims,
    )
    assert.deepEqual(pages.map((p) => ids(p.blocks)), [['land'], ['tall']])
    assert.deepEqual(pages.map((p) => p.speechText), ['First.', 'Second.'])
    assert.deepEqual(pages.map((p) => p.sourceIndex), [0, 0])
  })

  test('chữ trước ảnh đầu tiên của cùng trang → đọc ở ảnh đầu tiên, trước chữ của chính ảnh', () => {
    const pages = buildReaderPages([page([text('lead', 'Once upon a time.', 1), image('land', 2), text('t', 'The end.', 3)])], getDims)
    assert.equal(pages.length, 1)
    assert.equal(pages[0].speechText, 'Once upon a time.\nThe end.')
  })

  test('alt của ảnh KHÔNG BAO GIỜ nằm trong speechText', () => {
    const pages = buildReaderPages([page([image('land', 1, 'SECRET ALT'), text('t', 'Spoken.', 2)]), page([image('tall', 1, 'OTHER ALT')])], getDims)
    for (const p of pages) assert.ok(!p.speechText.includes('ALT'))
  })

  test('khối chữ trắng không tạo trang và không thành chữ đọc', () => {
    const pages = buildReaderPages([page([image('land', 1), text('w', '   \n ', 2), text('t', '  Kept.  ', 3)])], getDims)
    assert.equal(pages.length, 1)
    assert.equal(pages[0].speechText, 'Kept.')
  })
})

describe('buildReaderPages: trang chỉ có chữ không hiển thị, chữ gắn vào ảnh liền trước', () => {
  test('trang chữ giữa hai trang ảnh → bỏ khỏi sách, chữ đọc SAU chữ của ảnh liền trước', () => {
    const pages = buildReaderPages(
      [page([image('land', 1), text('a', 'Page one.', 2)]), page([text('b', 'Interlude.', 1)]), page([image('tall', 1), text('c', 'Page three.', 2)])],
      getDims,
    )
    assert.equal(pages.length, 2)
    assert.deepEqual(pages.map((p) => p.sourceIndex), [0, 2])
    assert.deepEqual(pages.map((p) => p.speechText), ['Page one.\nInterlude.', 'Page three.'])
  })

  test('nhiều trang chữ liên tiếp → cùng gắn vào ảnh liền trước, đúng thứ tự', () => {
    const pages = buildReaderPages(
      [page([image('land', 1)]), page([text('a', 'A.', 1)]), page([text('b', 'B.', 1)]), page([image('tall', 1), text('c', 'C.', 2)])],
      getDims,
    )
    assert.deepEqual(pages.map((p) => p.speechText), ['A.\nB.', 'C.'])
  })

  test('trang chữ ở cuối truyện → gắn vào ảnh cuối', () => {
    const pages = buildReaderPages([page([image('land', 1), text('a', 'A.', 2)]), page([text('z', 'The end of the book.', 1)])], getDims)
    assert.equal(pages.length, 1)
    assert.equal(pages[0].speechText, 'A.\nThe end of the book.')
  })

  test('trang chữ ở đầu truyện (chưa có ảnh liền trước) → đọc TRƯỚC chữ của ảnh đầu tiên', () => {
    const pages = buildReaderPages(
      [page([text('i1', 'Intro one.', 1)]), page([text('i2', 'Intro two.', 1)]), page([text('lead', 'Lead.', 1), image('land', 2), text('t', 'Tail.', 3)])],
      getDims,
    )
    assert.equal(pages.length, 1)
    assert.equal(pages[0].speechText, 'Intro one.\nIntro two.\nLead.\nTail.')
  })

  test('trang trống (không khối nào) hoặc chỉ khoảng trắng → không hiển thị, không ảnh hưởng chữ đọc', () => {
    const pages = buildReaderPages(
      [page([image('land', 1), text('a', 'A.', 2)]), page([]), page([text('w', '  ', 1)]), page([image('tall', 1), text('c', 'C.', 2)])],
      getDims,
    )
    assert.deepEqual(pages.map((p) => p.speechText), ['A.', 'C.'])
  })

  test('sortOrder chỉ có nghĩa trong từng trang gốc (không đảo chữ giữa các trang)', () => {
    const pages = buildReaderPages(
      [page([image('land', 1), text('a', 'Early page.', 999)]), page([text('b', 'Later page.', 1)])],
      getDims,
    )
    assert.equal(pages[0].speechText, 'Early page.\nLater page.')
  })
})

describe('buildReaderPages: truyện không có ảnh nào', () => {
  test('giữ nguyên trang chữ như trước (mỗi trang gốc một trang), chữ đọc của từng trang', () => {
    const src = [page([text('a', 'Alpha.', 1)]), page([text('b', 'Beta.', 1), text('c', 'Gamma.', 2)])]
    const pages = buildReaderPages(src, getDims)
    assert.equal(storyHasImages(src), false)
    assert.deepEqual(pages.map((p) => p.speechText), ['Alpha.', 'Beta.\nGamma.'])
    assert.deepEqual(pages.map((p) => ids(p.blocks)), [['a'], ['b', 'c']])
    assert.deepEqual(pages.map((p) => p.speechText), src.map(pageSpeechText))
  })

  test('truyện không có trang nào → không có trang', () => {
    assert.deepEqual(buildReaderPages([], getDims), [])
  })
})

describe('buildReaderPages: bất biến đọc', () => {
  const stories: Record<string, StoryPage[]> = {
    'ảnh + chữ': [page([image('land', 1), text('a', 'A.', 2)]), page([image('tall', 1), text('b', 'B.', 2)])],
    'xen trang chữ': [page([text('i', 'Intro.', 1)]), page([image('land', 1), text('a', 'A.', 2)]), page([text('m', 'Middle.', 1)]), page([image('tall', 1), text('b', 'B.', 2)]), page([text('z', 'Zed.', 1)])],
    'chữ trước ảnh + nhiều ảnh': [page([text('l', 'Lead.', 1), image('land', 2), text('a', 'A.', 3), image('tall', 4), text('b', 'B.', 5)]), page([]), page([text('c', 'C.', 1)])],
    'sortOrder đảo ngược': [page([text('b', 'Second.', 5), text('a', 'First.', 2), image('land', 1)]), page([image('tall', 7), text('c', 'Third.', 9)])],
    'chữ trắng xen kẽ': [page([text('w', ' ', 1), image('land', 2), text('a', ' A. ', 3)]), page([text('w2', '\n', 1)]), page([image('tall', 1)])],
  }
  for (const [name, src] of Object.entries(stories)) {
    test(`${name}: ghép chữ đọc của mọi trang = chữ của truyện theo thứ tự (không mất, không lặp, không đảo)`, () => {
      assert.deepEqual(readerTexts(src), sourceTexts(src))
    })
    test(`${name}: số ảnh hiển thị = số khối ảnh của truyện, đúng thứ tự`, () => {
      const expected = src.flatMap((p) => sortedBlocks(p).filter((b) => b.type === 'image').map((b) => b.id))
      const shown = buildReaderPages(src, getDims).flatMap((p) => ids(p.blocks))
      assert.deepEqual(shown, expected)
    })
  }
})

describe('readerPageAccessibleText: chữ cho trình đọc màn hình', () => {
  test('trang ảnh có chữ → từng đoạn đúng thứ tự của speechText (chữ chuyển từ trang chỉ-chữ cũng có mặt)', () => {
    const pages = buildReaderPages(
      [page([text('i', 'Intro.', 1)]), page([image('land', 1), text('a', 'Alpha one.', 2), text('b', 'Alpha two.', 3)]), page([text('m', 'Middle.', 1)])],
      getDims,
    )
    assert.deepEqual(readerPageAccessibleText(pages[0]), ['Intro.', 'Alpha one.', 'Alpha two.', 'Middle.'])
  })

  test('KHÔNG BAO GIỜ gồm alt của ảnh', () => {
    const pages = buildReaderPages([page([image('land', 1, 'SECRET ALT'), text('t', 'Spoken.', 2)])], getDims)
    assert.deepEqual(readerPageAccessibleText(pages[0]), ['Spoken.'])
  })

  test('trang ảnh không có chữ → [] (không dòng rỗng)', () => {
    const pages = buildReaderPages([page([image('land', 1)]), page([image('tall', 1), text('w', '  ', 2)])], getDims)
    assert.deepEqual(readerPageAccessibleText(pages[0]), [])
    assert.deepEqual(readerPageAccessibleText(pages[1]), [])
  })

  test('mỗi trang chỉ mang chữ CỦA MÌNH: ghép chữ mọi trang = chữ của truyện, không đọc trùng giữa các trang', () => {
    const src = [page([text('l', 'Lead.', 1), image('land', 2), text('a', 'A.', 3), image('tall', 4), text('b', 'B.', 5)]), page([text('c', 'C.', 1)])]
    const pages = buildReaderPages(src, getDims)
    assert.deepEqual(pages.map(readerPageAccessibleText), [['Lead.', 'A.'], ['B.', 'C.']])
    assert.deepEqual(pages.flatMap(readerPageAccessibleText), sourceTexts(src))
  })

  test('truyện không có ảnh (trang chữ đã hiển thị chữ thật) → [] để không bị đọc hai lần', () => {
    const pages = buildReaderPages([page([text('a', 'Alpha.', 1)]), page([text('b', 'Beta.', 1)])], getDims)
    assert.deepEqual(pages.map(readerPageAccessibleText), [[], []])
  })

  test('không có trang → []', () => {
    assert.deepEqual(readerPageAccessibleText(undefined), [])
    assert.deepEqual(readerPageAccessibleText(null), [])
  })
})
