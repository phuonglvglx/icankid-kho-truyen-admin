import { pickEnglishVoice, splitSentences, type VoiceLike } from './pageSpeech.ts'

/**
 * Bộ điều khiển đọc truyện bằng Web Speech API (`speechSynthesis`) cho MỘT trang tại một thời điểm.
 *
 * Thuần TypeScript, không phụ thuộc React/DOM: `speechSynthesis`, `SpeechSynthesisUtterance` và đồng hồ được tiêm vào, nên kiểm thử bằng node:test
 * với đối tượng giả. Quy tắc:
 *  - KHÔNG BAO GIỜ tự phát: chỉ `play()`/`replay()`/`resume()` do người dùng bấm mới phát. Đổi nội dung (đổi trang/đổi truyện) và `detach()` luôn dừng.
 *  - Mỗi lần bắt đầu/dừng tăng `gen` (thế hệ). Callback của utterance cũ (onend/onerror sau cancel(), thứ tự không nhất quán giữa trình duyệt)
 *    thấy thế hệ đã đổi thì BỎ QUA → bấm liên tiếp không tạo luồng đọc chồng nhau.
 *  - Chỉ đọc bằng giọng tiếng Anh (`en`, `en-*`, `eng`); không bao giờ chọn giọng ngôn ngữ khác. Không có giọng Anh → KHÔNG gọi `speak()` (kể cả giọng mặc định của máy). Danh sách giọng nạp bất đồng bộ nên chờ
 *    `voiceschanged` tối đa `voiceWaitMs` rồi mới kết luận thiếu giọng; giọng xuất hiện muộn hơn vẫn được nhận.
 *  - Nội dung chia thành các đoạn ngắn (mỗi câu một utterance). Tạm dừng dùng pause()/resume() thật; thiết bị không hỗ trợ (synth.paused không đổi)
 *    thì dừng hẳn và đọc lại từ đoạn đang đọc.
 *  - Đọc xong KHÔNG làm gì khác (không lật trang).
 *  - Watchdog: mỗi đoạn đọc có đồng hồ canh. Sau `speak()` mà không có `onstart`/`onend`/`onerror` trong `startTimeoutMs` (và trình duyệt cũng không
 *    báo `speaking`/`pending`), hoặc đã `onstart` mà không kết thúc trong thời hạn tính theo độ dài đoạn → hủy phiên và chuyển sang `error`, không để
 *    `speaking` treo vô hạn. Đồng hồ bị hủy khi onstart (chuyển sang canh kết thúc), onend, onerror, pause, cancel, đổi trang; đồng hồ cũ không chạm
 *    được phiên mới (kiểm tra thế hệ + đoạn).
 *  - Mất giọng Anh giữa phiên (danh sách giọng đổi) → kết thúc phiên (idle + no-voice) ở lần phát câu kế, không giả vờ đang đọc.
 *  - Mọi lỗi từ `speechSynthesis`/`SpeechSynthesisUtterance` (tạo utterance, speak, cancel, pause, resume) đều được bắt → `error`, không ném ra ngoài.
 */

export interface UtteranceLike {
  lang: string
  voice: unknown
  rate: number
  pitch: number
  volume: number
  onstart: ((event: unknown) => void) | null
  onend: ((event: unknown) => void) | null
  onerror: ((event: { error?: string }) => void) | null
}

export interface SpeechSynthLike {
  speak(utterance: UtteranceLike): void
  cancel(): void
  pause(): void
  resume(): void
  getVoices(): ReadonlyArray<VoiceLike>
  readonly speaking: boolean
  readonly pending: boolean
  readonly paused: boolean
  addEventListener?(type: 'voiceschanged', listener: () => void): void
  removeEventListener?(type: 'voiceschanged', listener: () => void): void
}

export interface SpeechEnv {
  /** `window.speechSynthesis`, hoặc null khi trình duyệt không có. */
  synth: SpeechSynthLike | null
  /** Tạo utterance (`new SpeechSynthesisUtterance(text)`), hoặc null khi không có. */
  createUtterance: ((text: string) => UtteranceLike) | null
  setTimer?: (task: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export interface SpeechOptions {
  /** Chờ danh sách giọng (voiceschanged) tối đa chừng này trước khi kết luận thiếu giọng tiếng Anh. */
  voiceWaitMs?: number
  /** Sau pause()/resume(), chờ chừng này rồi kiểm tra thiết bị có thật sự làm theo không. */
  checkMs?: number
  /** Tốc độ đọc (1 = bình thường); hơi chậm cho trẻ em. */
  rate?: number
  /** Watchdog: chờ tối đa chừng này sau speak() cho tín hiệu đầu tiên (onstart/onend/onerror). Đủ lớn cho giọng khởi động chậm. */
  startTimeoutMs?: number
  /** Watchdog: sau onstart, thời hạn để đoạn kết thúc = endBaseMs + độ dài đoạn × endPerCharMs / rate. */
  endBaseMs?: number
  endPerCharMs?: number
}

/** unsupported: không có API · checking: đang chờ danh sách giọng · no-voice: không có giọng Anh · ready: có giọng Anh. */
export type SpeechSupport = 'unsupported' | 'checking' | 'no-voice' | 'ready'
/** preparing: đã bấm Nghe nhưng giọng chưa nạp xong (sẽ tự đọc khi có giọng, hoặc báo thiếu giọng khi quá hạn). */
export type SpeechState = 'idle' | 'preparing' | 'speaking' | 'paused' | 'ended' | 'error'

export interface SpeechSnapshot {
  support: SpeechSupport
  state: SpeechState
  /** Trang hiện tại có chữ để đọc. */
  hasText: boolean
}

export interface SpeechController {
  getSnapshot(): SpeechSnapshot
  subscribe(listener: () => void): () => void
  /** Gắn vào môi trường (nghe voiceschanged, bắt đầu chờ giọng). Trả về hàm gỡ (dừng đọc, gỡ listener). Gọi lại sau khi gỡ được (StrictMode). */
  attach(): () => void
  /** Đặt chữ của trang. Đổi `key` (trang/truyện) hoặc đổi chữ thì dừng giọng cũ và về `idle`; không bao giờ tự phát. */
  setContent(key: unknown, text: string): void
  play(): void
  pause(): void
  resume(): void
  replay(): void
  stop(): void
}

export const DEFAULT_VOICE_WAIT_MS = 3000
export const DEFAULT_CHECK_MS = 250
export const DEFAULT_RATE = 0.9
/** Giọng khởi động chậm (lần đầu, giọng mạng) có thể mất vài giây; quá 8 giây mà không có tín hiệu nào là bất thường. */
export const DEFAULT_START_TIMEOUT_MS = 8000
/** Đoạn ≤ 180 ký tự ở tốc độ 0,9 đọc mất ~15 giây; thời hạn kết thúc rộng gấp ~3 lần để không báo lỗi oan. */
export const DEFAULT_END_BASE_MS = 10_000
export const DEFAULT_END_PER_CHAR_MS = 150

export function createSpeechController(env: SpeechEnv, options: SpeechOptions = {}): SpeechController {
  const synth = env.synth
  const createUtterance = env.createUtterance
  const supported = synth !== null && createUtterance !== null && typeof synth.speak === 'function'
  const setTimer = env.setTimer ?? ((task: () => void, ms: number) => setTimeout(task, ms))
  const clearTimer = env.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const voiceWaitMs = options.voiceWaitMs ?? DEFAULT_VOICE_WAIT_MS
  const checkMs = options.checkMs ?? DEFAULT_CHECK_MS
  const rate = options.rate ?? DEFAULT_RATE
  const startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
  const endBaseMs = options.endBaseMs ?? DEFAULT_END_BASE_MS
  const endPerCharMs = options.endPerCharMs ?? DEFAULT_END_PER_CHAR_MS

  let snapshot: SpeechSnapshot = { support: supported ? 'checking' : 'unsupported', state: 'idle', hasText: false }
  const listeners = new Set<() => void>()

  let attached = false
  let voice: VoiceLike | null = null
  let contentKey: unknown = undefined
  let text = ''
  let chunks: string[] = []
  /** Thế hệ: tăng mỗi lần bắt đầu/dừng. Callback mang thế hệ cũ bị bỏ qua. */
  let gen = 0
  /** Đoạn đang đọc. */
  let index = 0
  /** Đã gọi speak() mà chưa cancel(): có thể còn tiếng/hàng đợi của mình trong trình duyệt. */
  let owns = false
  /** Giữ tham chiếu utterance đang đọc: Chrome có thể thu gom utterance chưa xong và làm mất onend. */
  const live = new Set<UtteranceLike>()
  /** native: tạm dừng bằng synth.pause(); restart: dừng hẳn, tiếp tục = đọc lại từ đoạn đang đọc. */
  let pauseMode: 'native' | 'restart' = 'native'
  let voiceTimer: unknown = null
  let checkTimer: unknown = null
  let watchTimer: unknown = null

  const set = (patch: Partial<SpeechSnapshot>) => {
    const next = { ...snapshot, ...patch }
    if (next.support === snapshot.support && next.state === snapshot.state && next.hasText === snapshot.hasText) return
    snapshot = next
    for (const listener of [...listeners]) listener()
  }

  const clearCheck = () => {
    if (checkTimer !== null) clearTimer(checkTimer)
    checkTimer = null
  }
  const clearWatch = () => {
    if (watchTimer !== null) clearTimer(watchTimer)
    watchTimer = null
  }
  const clearVoiceTimer = () => {
    if (voiceTimer !== null) clearTimer(voiceTimer)
    voiceTimer = null
  }

  /** cancel() an toàn: nếu đang ở trạng thái pause thật thì resume() để lần speak() sau không bị kẹt (lỗi đã biết của Chrome). */
  const cancelSpeech = () => {
    if (!synth) return
    try {
      synth.cancel()
      if (synth.paused) synth.resume()
    } catch {
      // trình duyệt từ chối: bỏ qua, thế hệ đã đổi nên callback cũ vô hại
    }
    owns = false
    live.clear()
  }

  /** Dừng mọi thứ của mình và về `state` (mặc định idle). */
  const halt = (state: SpeechState = 'idle') => {
    gen++
    clearCheck()
    clearWatch()
    pauseMode = 'native'
    index = 0
    if (owns) cancelSpeech()
    live.clear()
    set({ state })
  }

  /** Lỗi có kiểm soát: hủy phiên (và hàng đợi của mình nếu còn) rồi chuyển sang `error`. Không bao giờ ném ngoại lệ. */
  const fail = () => {
    gen++
    clearCheck()
    clearWatch()
    if (owns) cancelSpeech()
    owns = false
    live.clear()
    set({ state: 'error' })
  }

  /**
   * Đồng hồ canh đoạn `i` của thế hệ `g`. Giai đoạn 'start': chờ tín hiệu đầu tiên; hết hạn mà trình duyệt vẫn báo đang đọc/đang xếp hàng thì
   * chuyển sang canh kết thúc (có thiết bị phát tiếng mà không bắn onstart), ngược lại coi là speak() bị nuốt → lỗi. Giai đoạn 'end': hết hạn → lỗi.
   */
  const armWatch = (g: number, i: number, phase: 'start' | 'end') => {
    clearWatch()
    const length = (chunks[i] ?? '').length
    const ms = phase === 'start' ? startTimeoutMs : endBaseMs + (length * endPerCharMs) / rate
    watchTimer = setTimer(() => {
      watchTimer = null
      if (g !== gen || i !== index || snapshot.state !== 'speaking') return
      if (phase === 'start' && (synth?.speaking === true || synth?.pending === true)) {
        armWatch(g, i, 'end')
        return
      }
      fail()
    }, ms)
  }

  const speakAt = (i: number) => {
    if (!synth || !createUtterance) return
    if (!voice) refreshVoices() // danh sách giọng có thể vừa hồi phục
    const chosen = voice
    if (!chosen) {
      // Mất giọng Anh giữa phiên: kết thúc phiên (không giả vờ đang đọc). `support` đã là no-voice nên giao diện báo thiếu giọng.
      halt('idle')
      return
    }
    const myGen = gen
    let utterance: UtteranceLike
    try {
      utterance = createUtterance(chunks[i])
      utterance.lang = chosen.lang
      utterance.voice = chosen
      utterance.rate = rate
      utterance.pitch = 1
      utterance.volume = 1
      utterance.onstart = () => onStart(myGen, i)
      utterance.onend = () => onEnd(myGen, i)
      utterance.onerror = (event) => onError(myGen, i, event?.error)
    } catch {
      fail()
      return
    }
    live.clear()
    live.add(utterance)
    owns = true
    try {
      synth.speak(utterance)
    } catch {
      fail()
      return
    }
    armWatch(myGen, i, 'start')
  }

  const onStart = (g: number, i: number) => {
    if (g !== gen || i !== index || snapshot.state !== 'speaking') return
    armWatch(g, i, 'end')
  }

  const onEnd = (g: number, i: number) => {
    if (g !== gen || i !== index) return
    clearWatch()
    // Đang tạm dừng mà nhận onend: không phân biệt được "đọc xong thật" với "pause() thực chất là hủy" → bỏ qua; tiếp tục sẽ đọc lại đoạn
    // đang đọc (lặp lại một câu còn hơn bỏ sót chữ).
    if (snapshot.state !== 'speaking') return
    if (i + 1 < chunks.length) {
      index = i + 1
      speakAt(index)
    } else {
      owns = false
      live.clear()
      set({ state: 'ended' })
    }
  }

  const onError = (g: number, i: number, error: string | undefined) => {
    if (g !== gen || i !== index) return
    clearWatch()
    if (snapshot.state !== 'speaking') return
    // Bị hủy/ngắt bởi bên khác (mình hủy thì thế hệ đã đổi nên không tới đây): coi như dừng.
    if (error === 'canceled' || error === 'interrupted') halt('idle')
    else fail()
  }

  /** Bắt đầu đọc từ đoạn `from`, hủy mọi thứ đang đọc/xếp hàng trước đó. Chỉ gọi khi đã có giọng Anh. */
  const begin = (from: number) => {
    gen++
    clearCheck()
    clearWatch()
    pauseMode = 'native'
    chunks = splitSentences(text)
    if (chunks.length === 0 || !voice || from >= chunks.length) {
      if (owns) cancelSpeech()
      set({ state: from > 0 && chunks.length > 0 ? 'ended' : 'idle' })
      return
    }
    if (owns || synth?.speaking || synth?.pending || synth?.paused) cancelSpeech()
    index = from
    set({ state: 'speaking' })
    speakAt(index)
  }

  const refreshVoices = () => {
    if (!synth) return
    let voices: ReadonlyArray<VoiceLike> = []
    try {
      voices = synth.getVoices()
    } catch {
      voices = []
    }
    voice = pickEnglishVoice(voices)
    if (voice) {
      clearVoiceTimer()
      set({ support: 'ready' })
      if (snapshot.state === 'preparing') begin(0)
    } else if (snapshot.support === 'ready') {
      set({ support: voiceTimer === null ? 'no-voice' : 'checking' })
    }
  }

  const onVoicesChanged = () => refreshVoices()

  const onVoiceDeadline = () => {
    voiceTimer = null
    refreshVoices()
    if (!voice) {
      set({ support: 'no-voice' })
      if (snapshot.state === 'preparing') set({ state: 'idle' })
    }
  }

  const detach = () => {
    if (!attached) return
    attached = false
    halt('idle')
    clearVoiceTimer()
    try {
      synth?.removeEventListener?.('voiceschanged', onVoicesChanged)
    } catch {
      // bỏ qua
    }
  }

  /** Đọc từ đầu trang (cũng là "đọc lại": begin() hủy mọi thứ đang đọc trước khi phát nên không chồng luồng). */
  const play = () => {
    if (!supported || snapshot.state === 'preparing' || text.trim() === '') return
    if (!voice) refreshVoices()
    if (voice) begin(0)
    else if (snapshot.support === 'checking') {
      gen++
      set({ state: 'preparing' })
    }
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    attach() {
      if (attached || !supported || !synth) return detach
      attached = true
      try {
        synth.addEventListener?.('voiceschanged', onVoicesChanged)
      } catch {
        // bỏ qua
      }
      if (snapshot.support === 'checking') voiceTimer = setTimer(onVoiceDeadline, voiceWaitMs)
      refreshVoices()
      return detach
    },
    setContent(key, nextText) {
      if (key === contentKey && nextText === text) return
      contentKey = key
      text = nextText
      chunks = []
      halt('idle')
      set({ hasText: text.trim() !== '' })
    },
    play,
    pause() {
      if (!synth || snapshot.state !== 'speaking') return
      const myGen = gen
      pauseMode = 'native'
      clearWatch()
      try {
        synth.pause()
      } catch {
        // đối chiếu bên dưới
      }
      set({ state: 'paused' })
      if (synth.paused === true) return
      clearCheck()
      // pause() không có tác dụng (Android Chrome, v.v.): dừng hẳn, tiếp tục = đọc lại từ đoạn đang đọc.
      checkTimer = setTimer(() => {
        checkTimer = null
        if (myGen !== gen || snapshot.state !== 'paused' || synth.paused === true) return
        gen++
        pauseMode = 'restart'
        if (owns) cancelSpeech()
        live.clear()
      }, checkMs)
    },
    resume() {
      if (!synth || snapshot.state !== 'paused') return
      clearCheck()
      if (pauseMode === 'native') {
        const myGen = gen
        try {
          synth.resume()
        } catch {
          // đối chiếu bên dưới
        }
        set({ state: 'speaking' })
        armWatch(myGen, index, 'end')
        // Tiếng đã mất mà không báo (ví dụ nghỉ quá lâu): đọc lại từ đoạn đang đọc.
        checkTimer = setTimer(() => {
          checkTimer = null
          if (myGen !== gen || snapshot.state !== 'speaking' || synth.speaking || synth.pending) return
          begin(index)
        }, checkMs)
        return
      }
      begin(index)
    },
    replay: play,
    stop() {
      halt('idle')
    },
  }
}

/** Việc nút chính (Nghe / Tạm dừng / Tiếp tục) sẽ làm khi bấm. 'wait': đang chuẩn bị giọng, bấm không có tác dụng. */
export type ListenAction = 'play' | 'pause' | 'resume' | 'wait'

export function listenAction(snapshot: SpeechSnapshot): ListenAction {
  switch (snapshot.state) {
    case 'speaking':
      return 'pause'
    case 'paused':
      return 'resume'
    case 'preparing':
      return 'wait'
    default:
      return 'play'
  }
}

export const NOTICE_UNSUPPORTED = 'Thiết bị này chưa hỗ trợ đọc truyện thành tiếng. Bé vẫn đọc bằng mắt nhé!'
export const NOTICE_NO_TEXT = 'Trang này chỉ có hình, chưa có chữ để đọc.'
export const NOTICE_NO_VOICE = 'Thiết bị chưa có giọng đọc tiếng Anh. Bé hãy thử lại trên thiết bị khác nhé!'
export const NOTICE_ERROR = 'Chưa đọc được trang này. Bé thử lại nhé!'

/**
 * Lời nhắn thân thiện khi KHÔNG phát được (hoặc phát lỗi); null khi bình thường. Thứ tự: không hỗ trợ → trang không có chữ → thiếu giọng Anh
 * → lỗi phát. Trong lúc còn chờ danh sách giọng (`checking`) chưa kết luận thiếu giọng.
 */
export function speechNotice(snapshot: SpeechSnapshot): string | null {
  if (snapshot.support === 'unsupported') return NOTICE_UNSUPPORTED
  if (!snapshot.hasText) return NOTICE_NO_TEXT
  if (snapshot.support === 'no-voice') return NOTICE_NO_VOICE
  if (snapshot.state === 'error') return NOTICE_ERROR
  return null
}
