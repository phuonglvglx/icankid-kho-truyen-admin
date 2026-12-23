import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { StoryPage } from '../../../types/story.ts'
import { MAX_CHUNK_CHARS, isEnglishVoice, normalizeLang, pageSpeechText, pickEnglishVoice, splitSentences } from './pageSpeech.ts'

const text = (id: string, content: string, sortOrder: number) => ({ id, type: 'text' as const, content, sortOrder })
const image = (id: string, sortOrder: number, alt = 'Ảnh minh họa') => ({ id, type: 'image' as const, imageUrl: `img/${id}.png`, alt, sortOrder })
const page = (blocks: StoryPage['blocks']): StoryPage => ({ pageNumber: 1, blocks })

describe('pageSpeechText', () => {
  test('chỉ lấy khối chữ, theo sortOrder, cắt khoảng trắng, nối bằng xuống dòng', () => {
    const p = page([text('b', '  Câu hai.  ', 20), image('i', 15), text('a', 'Câu một.', 10)])
    assert.equal(pageSpeechText(p), 'Câu một.\nCâu hai.')
  })

  test('KHÔNG đọc alt của ảnh', () => {
    const p = page([image('i', 1, 'Chú mèo đang ngủ'), text('a', 'Xin chào.', 2)])
    assert.equal(pageSpeechText(p), 'Xin chào.')
    assert.ok(!pageSpeechText(p).includes('mèo'))
  })

  test('trang ảnh, trang trống, khối chữ chỉ có khoảng trắng, trang không tồn tại → chuỗi rỗng', () => {
    assert.equal(pageSpeechText(page([image('i', 1)])), '')
    assert.equal(pageSpeechText(page([])), '')
    assert.equal(pageSpeechText(page([text('a', '   \n  ', 1)])), '')
    assert.equal(pageSpeechText(undefined), '')
    assert.equal(pageSpeechText(null), '')
  })

  test('cùng sortOrder giữ thứ tự gốc (sắp xếp ổn định); không đổi mảng đầu vào', () => {
    const blocks = [text('x', 'Một.', 1), text('y', 'Hai.', 1), text('z', 'Ba.', 0)]
    const copy = [...blocks]
    assert.equal(pageSpeechText(page(blocks)), 'Ba.\nMột.\nHai.')
    assert.deepEqual(blocks, copy)
  })

  test('chỉ trả về chữ của đúng trang được đưa vào (không lẫn trang khác)', () => {
    const p1 = page([text('a', 'Trang một.', 1)])
    const p2 = page([text('b', 'Trang hai.', 1)])
    assert.equal(pageSpeechText(p1), 'Trang một.')
    assert.equal(pageSpeechText(p2), 'Trang hai.')
  })
})

describe('splitSentences', () => {
  test('rỗng / khoảng trắng → []', () => {
    assert.deepEqual(splitSentences(''), [])
    assert.deepEqual(splitSentences('  \n \n  '), [])
  })

  test('mỗi câu một đoạn; dấu câu tiếng Việt và dấu ngoặc/nháy đóng', () => {
    assert.deepEqual(splitSentences('Bé Na đi học. Trời mưa to quá! Bạn có ô không? "Có chứ!" Na cười…'), [
      'Bé Na đi học.',
      'Trời mưa to quá!',
      'Bạn có ô không?',
      '"Có chứ!"',
      'Na cười…',
    ])
  })

  test('xuống dòng luôn ngắt đoạn (mỗi khối chữ là một đoạn), kể cả khi thiếu dấu chấm', () => {
    assert.deepEqual(splitSentences('Tiêu đề không chấm\nCâu sau.'), ['Tiêu đề không chấm', 'Câu sau.'])
    assert.deepEqual(splitSentences('A.\r\nB.'), ['A.', 'B.'])
  })

  test('số thập phân và dấu chấm giữa từ không ngắt câu', () => {
    assert.deepEqual(splitSentences('Giá 3.5 đồng nhé. Xong.'), ['Giá 3.5 đồng nhé.', 'Xong.'])
  })

  test('khoảng trắng thừa được gộp', () => {
    assert.deepEqual(splitSentences('  Một   câu \t dài.   Câu   hai.  '), ['Một câu dài.', 'Câu hai.'])
  })

  test('câu dài hơn giới hạn được cắt, ưu tiên sau dấu phẩy; mọi đoạn ≤ giới hạn; không mất chữ', () => {
    const long = Array.from({ length: 12 }, (_, i) => `vế số ${i + 1} của câu rất dài`).join(', ') + '.'
    const chunks = splitSentences(long, 60)
    assert.ok(chunks.length > 1)
    for (const c of chunks) assert.ok(c.length <= 60, `đoạn quá dài (${c.length}): ${c}`)
    assert.equal(chunks.join(' ').replace(/\s+/g, ' '), long)
    // Ưu tiên ngắt ở dấu phẩy: mọi đoạn (trừ đoạn cuối) kết thúc bằng dấu phẩy khi mỗi vế đủ ngắn.
    for (const c of chunks.slice(0, -1)) assert.ok(c.endsWith(','), `đoạn không ngắt ở dấu phẩy: ${c}`)
  })

  test('câu dài không có dấu phẩy → cắt giữa các từ; từ siêu dài bị cắt cứng; không mất chữ', () => {
    const words = Array.from({ length: 40 }, (_, i) => `từ${i}`).join(' ')
    const chunks = splitSentences(words, 50)
    for (const c of chunks) assert.ok(c.length <= 50)
    assert.equal(chunks.join(' '), words)
    const giant = 'a'.repeat(95)
    const sliced = splitSentences(giant, 40)
    assert.deepEqual(sliced.map((c) => c.length), [40, 40, 15])
    assert.equal(sliced.join(''), giant)
  })

  test('mặc định dùng MAX_CHUNK_CHARS; truyện thật dài vẫn ra các đoạn nhỏ', () => {
    const para = Array.from({ length: 30 }, (_, i) => `Đây là câu số ${i} của một trang truyện khá dài.`).join(' ')
    const chunks = splitSentences(para)
    assert.equal(chunks.length, 30)
    assert.ok(chunks.every((c) => c.length <= MAX_CHUNK_CHARS))
  })
})

describe('chọn giọng tiếng Anh', () => {
  test('chuẩn hóa mã ngôn ngữ', () => {
    assert.equal(normalizeLang('en_US'), 'en-us')
    assert.equal(normalizeLang(' EN-gb '), 'en-gb')
    assert.equal(normalizeLang(undefined), '')
  })

  test('nhận biết giọng Anh: en, en-US, en_GB, en-AU, en-CA, eng, eng-USA; loại mọi ngôn ngữ khác (kể cả "enm", "end", "ens")', () => {
    for (const lang of ['en', 'en-US', 'en_GB', 'en-AU', 'en-CA', 'EN-in', 'eng', 'eng-USA']) assert.equal(isEnglishVoice({ lang }), true, lang)
    for (const lang of ['vi', 'vi-VN', 'vi_VN', 'vie', 'fr-FR', 'enm', 'end', 'ens', 'e', '', 'ja-JP', 'es-ES']) assert.equal(isEnglishVoice({ lang }), false, lang)
  })

  test('danh sách rỗng / null → null', () => {
    assert.equal(pickEnglishVoice([]), null)
    assert.equal(pickEnglishVoice(null), null)
    assert.equal(pickEnglishVoice(undefined), null)
  })

  test('KHÔNG BAO GIỜ chọn giọng tiếng Việt: chỉ có giọng Việt → null; trộn với giọng Anh thì chọn giọng Anh', () => {
    const vietnamese = [
      { lang: 'vi-VN', name: 'Linh', localService: true },
      { lang: 'vi_VN', name: 'Android', localService: true },
      { lang: 'vi', name: 'Generic', localService: true },
      { lang: 'vie', name: 'Vie', localService: true },
      { lang: 'vie-VNM', name: 'Vie VNM', localService: true },
    ]
    assert.equal(pickEnglishVoice(vietnamese), null)
    const en = { lang: 'en-US', name: 'Samantha', localService: false }
    assert.equal(pickEnglishVoice([...vietnamese, en]), en)
    assert.equal(pickEnglishVoice([en, ...vietnamese]), en)
    // giọng tên "English" nhưng ngôn ngữ tiếng Việt vẫn là giọng Việt → không chọn
    assert.equal(pickEnglishVoice([{ lang: 'vi-VN', name: 'English (US)', localService: true }]), null)
  })

  test('không có giọng Anh (chỉ giọng khác, kể cả mặc định) → null, KHÔNG rơi về giọng mặc định', () => {
    const voices = [
      { lang: 'fr-FR', name: 'Thomas', localService: true },
      { lang: 'ja-JP', name: 'Kyoko', localService: true, default: true },
    ]
    assert.equal(pickEnglishVoice(voices), null)
  })

  test('ưu tiên localService hơn giọng mạng, kể cả khi giọng mạng là en-US còn giọng máy là en-AU', () => {
    const netUs = { lang: 'en-US', name: 'Net US', localService: false }
    const localAu = { lang: 'en-AU', name: 'Local AU', localService: true }
    assert.equal(pickEnglishVoice([netUs, localAu]), localAu)
    assert.equal(pickEnglishVoice([localAu, netUs]), localAu)
  })

  test('cùng loại localService: en-US trước en-GB trước "en" chung trước các locale khác; hòa hẳn thì giữ thứ tự thiết bị (ổn định)', () => {
    const au = { lang: 'en-AU', localService: true }
    const generic = { lang: 'en', localService: true }
    const gb = { lang: 'en-GB', localService: true }
    const us = { lang: 'en_US', localService: true }
    assert.equal(pickEnglishVoice([au, generic, gb, us]), us)
    assert.equal(pickEnglishVoice([au, generic, gb]), gb)
    assert.equal(pickEnglishVoice([au, generic]), generic)
    assert.equal(pickEnglishVoice([au]), au)
    const a = { lang: 'en-CA', localService: true }
    const b = { lang: 'en-AU', localService: true }
    assert.equal(pickEnglishVoice([a, b]), a)
    assert.equal(pickEnglishVoice([b, a]), b)
    // kết quả không phụ thuộc vào việc gọi nhiều lần
    assert.equal(pickEnglishVoice([au, generic, gb, us]), pickEnglishVoice([au, generic, gb, us]))
  })

  test('mã ISO 639-2 "eng" được nhận, xếp sau en-US cùng loại', () => {
    const eng = { lang: 'eng-USA', localService: true }
    const us = { lang: 'en-US', localService: true }
    assert.equal(pickEnglishVoice([eng]), eng)
    assert.equal(pickEnglishVoice([eng, us]), us)
  })

  test('trộn nhiều ngôn ngữ: chọn đúng giọng Anh', () => {
    const en = { lang: 'en-GB', localService: false }
    assert.equal(pickEnglishVoice([{ lang: 'vi-VN', localService: true }, en, { lang: 'ja-JP', localService: true }]), en)
  })

  test('lang undefined/null không làm hỏng', () => {
    const en = { lang: 'en' }
    assert.equal(pickEnglishVoice([{ lang: undefined as unknown as string }, { lang: null as unknown as string }, en]), en)
  })
})

describe('splitSentences: giới hạn độ dài thực sự được bảo đảm', () => {
  test('dấu phẩy sớm rồi một chuỗi dài (ca từng cho đoạn 200 ký tự với giới hạn 180): mọi đoạn ≤ 180, không mất/đảo chữ', () => {
    const run = Array.from({ length: 34 }, () => 'abcd').join(' ') // 169 ký tự, không dấu câu
    const text = `Một, ${run} ${'x'.repeat(30)} kết thúc.`
    const chunks = splitSentences(text, 180)
    for (const c of chunks) assert.ok(c.length <= 180, `đoạn dài ${c.length}`)
    assert.equal(chunks.join(' '), text)
  })

  test('vế đầu quá ngắn thì không ngắt ở dấu phẩy sớm (tránh đoạn vụn); ngắt ở ranh giới từ', () => {
    const text = `A, ${'từ '.repeat(80).trim()}.`
    const chunks = splitSentences(text, 100)
    assert.ok(chunks[0].length > 33, `đoạn đầu quá vụn: "${chunks[0]}"`)
    for (const c of chunks) assert.ok(c.length <= 100)
    assert.equal(chunks.join(' '), text)
  })

  test('vế đủ dài vẫn được ưu tiên ngắt sau dấu phẩy', () => {
    const left = 'vế đầu khá dài để làm một đoạn riêng,'
    const text = `${left} ${'tiếp tục '.repeat(12).trim()}.`
    const chunks = splitSentences(text, 60)
    assert.equal(chunks[0], left)
    for (const c of chunks) assert.ok(c.length <= 60)
  })

  test('bất biến trên 4000 chuỗi ngẫu nhiên (giới hạn 1–200, có dấu câu, dấu phẩy, từ siêu dài): mọi đoạn khác rỗng, đã cắt khoảng trắng, ≤ giới hạn; ghép lại giữ nguyên chữ theo thứ tự', () => {
    let seed = 20240607
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    const parts = ['a', 'bé', 'Na', 'đi', 'học', '.', '!', '?', '…', ',', ';', ':', '"', '3.5', '\n', 'ơi...', 'TP.', '(xong).', 'chuyện', 'cổ', 'tích', 'x'.repeat(50), 'siêu'.repeat(30)]
    for (let n = 0; n < 4000; n++) {
      const text = Array.from({ length: Math.floor(rnd() * 150) }, () => parts[Math.floor(rnd() * parts.length)]).join(rnd() < 0.5 ? ' ' : '')
      const max = 1 + Math.floor(rnd() * 200)
      const chunks = splitSentences(text, max)
      for (const c of chunks) {
        assert.ok(c.length > 0 && c.length <= max && c === c.trim(), `vi phạm (max ${max}, dài ${c.length}): ${JSON.stringify(c)}`)
      }
      const words = text.split(/\s+/).filter(Boolean)
      const hasGiant = words.some((w) => w.length > max)
      const back = chunks.join(hasGiant ? '' : ' ').split(/\s+/).filter(Boolean)
      assert.equal(hasGiant ? back.join('') : back.join(' '), hasGiant ? words.join('') : words.join(' '), 'mất hoặc đảo chữ')
    }
  })
})
