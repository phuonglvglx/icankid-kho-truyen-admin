import type { StoryPage } from '../../../types/story.ts'

/**
 * Phần THUẦN của tính năng đọc truyện bằng giọng nói (Web Speech API): lấy chữ của MỘT trang, chia thành các đoạn ngắn, chọn giọng tiếng Anh.
 * Không phụ thuộc React/DOM nên kiểm thử được bằng node:test.
 */

/** Độ dài tối đa (ký tự) của một đoạn đọc. Một số trình duyệt (Chrome) tự ngắt giọng đọc khi đoạn quá dài. */
export const MAX_CHUNK_CHARS = 180

/**
 * Chữ cần đọc của MỘT trang: chỉ các khối chữ, theo `sortOrder` (cùng `sortOrder` giữ thứ tự gốc), đã cắt khoảng trắng đầu/cuối,
 * bỏ khối rỗng, nối bằng xuống dòng. KHÔNG đọc `alt` của ảnh. Trang không có chữ → chuỗi rỗng.
 */
export function pageSpeechText(page: Pick<StoryPage, 'blocks'> | null | undefined): string {
  if (!page) return ''
  return page.blocks
    .map((block, index) => ({ block, index }))
    .filter(({ block }) => block.type === 'text')
    .sort((a, b) => a.block.sortOrder - b.block.sortOrder || a.index - b.index)
    .map(({ block }) => (block.type === 'text' ? block.content.trim() : ''))
    .filter((content) => content !== '')
    .join('\n')
}

/** Từ kết thúc một câu: chấm/hỏi/than/… (kèm dấu đóng ngoặc/nháy). "3.5" không kết thúc câu vì dấu chấm không ở cuối từ. */
const SENTENCE_END = /[.!?…]["'”’)\]]*$/
/** Từ kết thúc một vế câu (chỗ ngắt mềm khi câu quá dài). */
const SOFT_BREAK = /[,;:–—]["'”’)\]]*$/

/** Cắt từ dài hơn `max` thành các mảnh ≤ max (hiếm: chuỗi không có khoảng trắng). */
function sliceWord(word: string, max: number): string[] {
  const out: string[] = []
  for (let i = 0; i < word.length; i += max) out.push(word.slice(i, i + max))
  return out
}

/**
 * Chia một câu dài thành các đoạn, MỖI ĐOẠN ≤ max (đảm bảo tuyệt đối: từ dài hơn max đã bị cắt cứng trước đó, và phần dư sau mỗi lần cắt được
 * kiểm tra lại). Ngắt luôn ở ranh giới từ. Ưu tiên ngắt sau dấu phẩy/chấm phẩy/hai chấm nếu vế đầu không quá ngắn (≥ max/3), không thì ngắt ở
 * từ cuối cùng còn vừa.
 */
function splitLongSentence(sentence: string, max: number): string[] {
  const words = sentence.split(' ').flatMap((w) => (w.length > max ? sliceWord(w, max) : [w]))
  const minSoft = Math.floor(max / 3)
  const chunks: string[] = []
  let current: string[] = []
  let length = 0
  /** Phát ra `count` từ đầu của `current`, giữ phần còn lại. */
  const flush = (count: number) => {
    chunks.push(current.slice(0, count).join(' '))
    current = current.slice(count)
    length = current.length === 0 ? 0 : current.join(' ').length
  }
  /** Số từ nên phát ra: tới dấu ngắt mềm gần cuối nhất nếu vế đầu đủ dài, không thì toàn bộ. */
  const cutPoint = (): number => {
    let prefix = 0
    let soft = 0
    for (let i = 0; i < current.length - 1; i++) {
      prefix += (i === 0 ? 0 : 1) + current[i].length
      if (SOFT_BREAK.test(current[i]) && prefix >= minSoft) soft = i + 1
    }
    return soft > 0 ? soft : current.length
  }
  for (const word of words) {
    // Mỗi lần phát ra ít nhất một từ nên vòng lặp luôn kết thúc; thoát khi từ mới vừa với phần còn lại.
    while (current.length > 0 && length + 1 + word.length > max) flush(cutPoint())
    current.push(word)
    length = current.join(' ').length
  }
  if (current.length > 0) flush(current.length)
  return chunks
}

/**
 * Chia chữ thành các đoạn đọc: mỗi câu một đoạn (theo . ! ? … và xuống dòng); câu quá dài (> `maxChars`) được cắt tiếp ở dấu phẩy/giữa các từ.
 * Đoạn đọc ngắn giúp trình duyệt không tự ngắt, và cho phép "tạm dừng bằng cách dừng rồi đọc lại từ đoạn đang đọc" khi thiết bị không có
 * pause/resume thật. Chuỗi rỗng/chỉ có khoảng trắng → [].
 */
export function splitSentences(text: string, maxChars: number = MAX_CHUNK_CHARS): string[] {
  const max = Math.max(1, Math.floor(maxChars))
  const chunks: string[] = []
  for (const paragraph of text.split(/\r?\n+/)) {
    const words = paragraph.split(/\s+/).filter((w) => w !== '')
    let sentence: string[] = []
    const close = () => {
      if (sentence.length === 0) return
      const joined = sentence.join(' ')
      if (joined.length <= max) chunks.push(joined)
      else chunks.push(...splitLongSentence(joined, max))
      sentence = []
    }
    for (const word of words) {
      sentence.push(word)
      if (SENTENCE_END.test(word)) close()
    }
    close()
  }
  return chunks
}

/** Phần của SpeechSynthesisVoice mà logic chọn giọng dùng. */
export interface VoiceLike {
  lang: string
  localService?: boolean
  name?: string
}

/** Chuẩn hóa mã ngôn ngữ: chữ thường, "_" → "-" (Android báo "en_US"). */
export const normalizeLang = (lang: string | null | undefined): string => (lang ?? '').trim().toLowerCase().replace(/_/g, '-')

/** Giọng tiếng Anh: "en", "en-*" (en-US, en_GB, en-AU, …) hoặc mã ISO 639-2 "eng"/"eng-*" mà một số thiết bị báo. Mọi ngôn ngữ khác (kể cả tiếng Việt) là KHÔNG. */
export const isEnglishVoice = (voice: VoiceLike): boolean => /^(en|eng)(-|$)/.test(normalizeLang(voice.lang))

/** Thứ tự ưu tiên vùng khi nhiều giọng Anh cùng loại: en-US, en-GB, "en" chung; các vùng khác (en-AU, en-CA, …) xếp sau. */
const ENGLISH_REGION_ORDER = ['en-us', 'en-gb', 'en']

/**
 * Chọn giọng tiếng Anh tốt nhất. Thứ tự ưu tiên (ổn định): giọng cài trong máy (`localService`, chạy được khi không có mạng) → en-US → en-GB →
 * "en" chung → các locale Anh khác; hòa thì giữ thứ tự thiết bị báo. KHÔNG BAO GIỜ trả về giọng không phải tiếng Anh (kể cả giọng mặc định
 * của thiết bị hay giọng tiếng Việt): không có giọng Anh → null.
 */
export function pickEnglishVoice<T extends VoiceLike>(voices: ReadonlyArray<T> | null | undefined): T | null {
  if (!voices) return null
  let best: T | null = null
  let bestScore = -1
  for (const voice of voices) {
    if (!isEnglishVoice(voice)) continue
    const region = ENGLISH_REGION_ORDER.indexOf(normalizeLang(voice.lang).replace(/^eng(?=-|$)/, 'en'))
    const score = (voice.localService === true ? 10 : 0) + (region >= 0 ? ENGLISH_REGION_ORDER.length - region : 0)
    if (score > bestScore) {
      best = voice
      bestScore = score
    }
  }
  return best
}
