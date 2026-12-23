import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanText, layoutPageText, splitLongText } from './textLayout.ts'
import type { RawTextItem } from './types.ts'

const PAGE = { width: 600, height: 800 }
const word = (x: number, y: number, str: string, fontSize = 12, hasEOL = false): RawTextItem => ({
  str,
  x,
  y,
  width: str.length * fontSize * 0.5,
  fontSize,
  hasEOL,
})
/** Một dòng gồm nhiều từ, mỗi từ là một mẩu riêng (cách nhau một khoảng trống nhỏ nhưng thật). */
const line = (y: number, text: string, x = 50, fontSize = 12): RawTextItem[] => {
  const out: RawTextItem[] = []
  let cursor = x
  const words = text.split(' ')
  words.forEach((w, i) => {
    out.push(word(cursor, y, w, fontSize, i === words.length - 1))
    cursor += w.length * fontSize * 0.5 + fontSize * 0.3
  })
  return out
}

describe('layoutPageText', () => {
  it('các mẩu cùng dòng được nối bằng dấu cách; hai đoạn cách nhau khoảng trống lớn thì tách đoạn', () => {
    const items = [
      ...line(100, 'Chú thỏ nhỏ đi tìm bạn'),
      ...line(116, 'trong khu rừng xanh.'),
      ...line(180, 'Bạn gấu đang ngủ say.'),
    ]
    const { paragraphs, chars } = layoutPageText(items, PAGE)
    assert.deepEqual(paragraphs.map((p) => p.text), ['Chú thỏ nhỏ đi tìm bạn trong khu rừng xanh.', 'Bạn gấu đang ngủ say.'])
    assert.ok(paragraphs[0].top < paragraphs[1].top, 'đoạn đầu phải nằm trên')
    assert.equal(chars, 'Chúthỏnhỏđitìmbạntrongkhurừngxanh.Bạngấuđangngủsay.'.length)
  })

  it('giữ thứ tự trong tệp, không sắp xếp lại theo tọa độ (bố cục hai cột)', () => {
    // cột trái (x=50) rồi cột phải (x=330), cả hai bắt đầu từ y=100
    const items = [...line(100, 'Cột trái dòng một', 50), ...line(116, 'Cột trái dòng hai', 50), ...line(100, 'Cột phải dòng một', 330), ...line(116, 'Cột phải dòng hai', 330)]
    const { paragraphs } = layoutPageText(items, PAGE)
    assert.deepEqual(paragraphs.map((p) => p.text), ['Cột trái dòng một Cột trái dòng hai', 'Cột phải dòng một Cột phải dòng hai'])
  })

  it('nối từ bị ngắt bằng gạch nối cuối dòng', () => {
    const items = [...line(100, 'Bé rất thích cây bóng-'), ...line(116, 'bay màu đỏ.')]
    assert.deepEqual(layoutPageText(items, PAGE).paragraphs.map((p) => p.text), ['Bé rất thích cây bóngbay màu đỏ.'])
  })

  it('không nối khi sau gạch nối là chữ hoa hoặc số (không phải từ bị ngắt)', () => {
    const items = [...line(100, 'Ông Nam -'), ...line(116, 'Bà Lan.')]
    assert.deepEqual(layoutPageText(items, PAGE).paragraphs.map((p) => p.text), ['Ông Nam - Bà Lan.'])
  })

  it('dòng dài nối tiếp thành một đoạn; câu ngắn kết thúc bằng dấu chấm đóng đoạn (mỗi câu một dòng)', () => {
    const items = [...line(100, 'Một ngày nọ, thỏ con đi dạo trong khu rừng xanh mát và rộng lớn.'), ...line(116, 'Thỏ vui quá.'), ...line(132, 'Thỏ nhảy lên!')]
    assert.deepEqual(layoutPageText(items, PAGE).paragraphs.map((p) => p.text), [
      'Một ngày nọ, thỏ con đi dạo trong khu rừng xanh mát và rộng lớn. Thỏ vui quá.',
      'Thỏ nhảy lên!',
    ])
  })

  it('bỏ "số trang" ở mép dưới/trên và báo lại; không bỏ số nằm giữa trang', () => {
    const items = [...line(50, 'Một đoạn chữ ở giữa trang.'), ...line(300, '42'), ...line(770, '7')]
    const result = layoutPageText(items, PAGE)
    assert.deepEqual(result.paragraphs.map((p) => p.text), ['Một đoạn chữ ở giữa trang.', '42'])
    assert.equal(result.droppedPageNumbers, 1)
  })

  it('trang không có chữ → không có đoạn nào, chars = 0', () => {
    assert.deepEqual(layoutPageText([], PAGE), { paragraphs: [], chars: 0, droppedPageNumbers: 0, droppedOverprinted: 0 })
    assert.equal(layoutPageText([word(10, 10, '   ')], PAGE).chars, 0)
  })

  it('bỏ qua mẩu có tọa độ hỏng (NaN) thay vì làm hỏng cả trang', () => {
    const items = [word(Number.NaN, 100, 'hỏng'), ...line(120, 'Chữ lành.')]
    assert.deepEqual(layoutPageText(items, PAGE).paragraphs.map((p) => p.text), ['Chữ lành.'])
  })
})

describe('cleanText', () => {
  it('chuẩn hóa NFC để tiếng Việt tổ hợp thành dựng sẵn, gộp khoảng trắng, bỏ ký tự điều khiển', () => {
    const decomposed = 'Thỏ'.normalize('NFD') // o + dấu hỏi tổ hợp
    assert.notEqual(decomposed, 'Thỏ')
    assert.equal(cleanText(` ${decomposed}\u00a0con\u0000  ngoan\t`), 'Thỏ con ngoan')
  })
  it('tách ligature', () => {
    assert.equal(cleanText('\ufb01nd \ufb02y'), 'find fly')
  })
})

describe('splitLongText', () => {
  it('văn bản ngắn giữ nguyên', () => {
    assert.deepEqual(splitLongText('abc', 10), ['abc'])
  })
  it('chia ở dấu câu khi có thể và mỗi khối ≤ giới hạn; không mất chữ', () => {
    const text = Array.from({ length: 60 }, (_, i) => `Câu số ${i}.`).join(' ')
    const parts = splitLongText(text, 100)
    assert.ok(parts.length > 1)
    for (const part of parts) assert.ok(part.length <= 100, `khối quá dài: ${part.length}`)
    assert.equal(parts.join(' ').replace(/\s/g, ''), text.replace(/\s/g, ''))
    assert.ok(parts.slice(0, -1).every((p) => p.endsWith('.')), 'phải ngắt sau dấu chấm')
  })
  it('chuỗi không có khoảng trắng bị cắt cứng thay vì lặp vô hạn', () => {
    const parts = splitLongText('x'.repeat(250), 100)
    assert.deepEqual(parts.map((p) => p.length), [100, 100, 50])
  })
})

describe('layoutPageText: chữ in chồng (giả in đậm) chỉ đọc một lần', () => {
  const all = (items: RawTextItem[]) => layoutPageText(items, PAGE).paragraphs.map((p) => p.text).join('\n')
  const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

  it('cùng nội dung, cùng vị trí (lệch 0,3 pt) → một bản', () => {
    const text = all([...line(100, 'Hello brave little rabbit.'), ...line(100, 'Hello brave little rabbit.').map((i) => ({ ...i, x: i.x + 0.3 }))])
    assert.equal(count(text, 'Hello brave little rabbit.'), 1, text)
  })

  it('cả một lớp chữ được in lại ở cuối luồng nội dung (không liền kề) vẫn chỉ còn một bản', () => {
    const base = [...line(100, 'Một con thỏ nhỏ'), ...line(160, 'chạy về nhà.')]
    const text = all([...base, ...base.map((i) => ({ ...i, x: i.x + 0.4, y: i.y + 0.2 }))])
    assert.equal(count(text, 'Một con thỏ nhỏ'), 1, text)
    assert.equal(count(text, 'chạy về nhà.'), 1, text)
  })

  it('hai dòng giống hệt nhau ở hai vị trí khác nhau (điệp khúc) → giữ nguyên cả hai', () => {
    const text = all([...line(100, 'La la la, sing along.'), ...line(150, 'La la la, sing along.')])
    assert.equal(count(text, 'La la la, sing along.'), 2, text)
  })

  it('cùng chữ ở hai cột (cùng dòng, cách xa nhau) → giữ nguyên cả hai', () => {
    const text = all([word(50, 100, 'Yes', 12, false), word(300, 100, 'Yes', 12, true)])
    assert.equal(count(text, 'Yes'), 2, text)
  })

  it('chữ giống nhau liền kề với khoảng cách thật (không chồng lên nhau) → giữ nguyên', () => {
    const text = all([word(50, 100, 'no', 12), word(68, 100, 'no', 12, true)])
    assert.equal(count(text, 'no'), 2, text)
  })
})
