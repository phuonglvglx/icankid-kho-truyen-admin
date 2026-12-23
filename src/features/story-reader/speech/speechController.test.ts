import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { VoiceLike } from './pageSpeech.ts'
import {
  NOTICE_ERROR,
  NOTICE_NO_TEXT,
  NOTICE_NO_VOICE,
  NOTICE_UNSUPPORTED,
  createSpeechController,
  listenAction,
  speechNotice,
  type SpeechSnapshot,
  type SpeechSynthLike,
  type UtteranceLike,
} from './speechController.ts'

// GOOD = giọng tiếng Anh hợp lệ; OTHER = giọng KHÔNG phải tiếng Anh (cố ý dùng giọng Việt để chứng minh không bao giờ bị chọn).
const GOOD: VoiceLike = { lang: 'en-US', name: 'Samantha', localService: true }
const OTHER: VoiceLike = { lang: 'vi-VN', name: 'Linh', localService: true }

/** speechSynthesis giả: ghi lại mọi lệnh; test tự quyết lúc nào utterance kết thúc/lỗi. */
function fakeSynth(opts: { voices?: VoiceLike[]; nativePause?: boolean; swallow?: boolean } = {}) {
  const calls: string[] = []
  const spoken: UtteranceLike[] = []
  const spokenText: string[] = []
  let voices = opts.voices ?? [GOOD]
  const nativePause = opts.nativePause ?? true
  let paused = false
  let queue: UtteranceLike[] = []
  const changed = new Set<() => void>()
  const synth: SpeechSynthLike = {
    speak(u) {
      calls.push('speak')
      spoken.push(u)
      spokenText.push((u as unknown as { text: string }).text)
      // swallow: trình duyệt nhận lệnh nhưng im lặng hoàn toàn (không xếp hàng, không bắn sự kiện nào, speaking = false).
      if (!opts.swallow) queue.push(u)
    },
    cancel() {
      calls.push('cancel')
      queue = []
    },
    pause() {
      calls.push('pause')
      if (nativePause) paused = true
    },
    resume() {
      calls.push('resume')
      paused = false
    },
    getVoices: () => voices,
    get speaking() {
      return queue.length > 0
    },
    get pending() {
      return false
    },
    get paused() {
      return paused
    },
    addEventListener: (_t, l) => void changed.add(l),
    removeEventListener: (_t, l) => void changed.delete(l),
  }
  return {
    synth,
    calls,
    spoken,
    spokenText,
    count: (name: string) => calls.filter((c) => c === name).length,
    setVoices(next: VoiceLike[]) {
      voices = next
      for (const l of [...changed]) l()
    },
    /** Đổi danh sách giọng mà KHÔNG phát voiceschanged (một số trình duyệt không bắn sự kiện). */
    setVoicesSilently(next: VoiceLike[]) {
      voices = next
    },
    /** Utterance đầu hàng đợi bắt đầu phát (onstart). */
    start() {
      const u = queue[0]
      assert.ok(u, 'không có utterance nào trong hàng đợi')
      u.onstart?.({})
    },
    listenerCount: () => changed.size,
    /** Utterance đang đọc kết thúc bình thường. */
    end() {
      const u = queue.shift()
      assert.ok(u, 'không có utterance nào đang đọc')
      u.onend?.({})
    },
    /** Gọi onend/onerror của MỘT utterance cũ (đã bị hủy): mô phỏng callback muộn của trình duyệt. */
    lateEnd: (u: UtteranceLike) => u.onend?.({}),
    lateError: (u: UtteranceLike, error: string) => u.onerror?.({ error }),
    fail(error: string) {
      const u = queue.shift()
      assert.ok(u)
      u.onerror?.({ error })
    },
    forcePaused: (v: boolean) => void (paused = v),
  }
}

/** Đồng hồ giả. */
function fakeClock() {
  let now = 0
  let id = 0
  const tasks = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimer: (fn: () => void, ms: number) => {
      tasks.set(++id, { at: now + ms, fn })
      return id
    },
    clearTimer: (h: unknown) => void tasks.delete(h as number),
    advance(ms: number) {
      const target = now + ms
      for (;;) {
        const due = [...tasks.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        tasks.delete(due[0])
        now = due[1].at
        due[1].fn()
      }
      now = target
    },
    pending: () => tasks.size,
  }
}

function setup(opts: { voices?: VoiceLike[]; nativePause?: boolean; swallow?: boolean; noSynth?: boolean; noUtterance?: boolean; attach?: boolean } = {}) {
  const f = fakeSynth(opts)
  const flags = { ctorThrows: false }
  const clock = fakeClock()
  const controller = createSpeechController(
    {
      synth: opts.noSynth ? null : f.synth,
      createUtterance: opts.noUtterance
        ? null
        : (text) => {
            if (flags.ctorThrows) throw new Error('constructor lỗi')
            return { text, lang: '', voice: null, rate: 1, pitch: 1, volume: 1, onstart: null, onend: null, onerror: null } as UtteranceLike
          },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    },
    { voiceWaitMs: 3000, checkMs: 250 },
  )
  const detach = opts.attach === false ? () => {} : controller.attach()
  return { f, clock, flags, c: controller, detach, snap: () => controller.getSnapshot() }
}

const PAGE = 'Câu một. Câu hai. Câu ba.'

describe('không autoplay', () => {
  test('gắn vào + đặt nội dung + đổi trang: KHÔNG gọi speak()', () => {
    const { f, c, clock } = setup()
    c.setContent(0, PAGE)
    c.setContent(1, 'Trang khác.')
    clock.advance(10_000)
    assert.equal(f.count('speak'), 0)
    assert.equal(c.getSnapshot().state, 'idle')
    assert.equal(c.getSnapshot().support, 'ready')
    assert.equal(c.getSnapshot().hasText, true)
  })
})

describe('phát / hết bài', () => {
  test('play() đọc lần lượt từng câu bằng giọng Anh; đọc xong → ended, không làm gì thêm', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    assert.equal(snap().state, 'speaking')
    assert.deepEqual(f.spokenText, ['Câu một.'])
    const u = f.spoken[0]
    assert.equal(u.voice, GOOD)
    assert.equal(u.lang, 'en-US')
    assert.ok(u.rate < 1 && u.rate > 0.5)
    f.end()
    assert.deepEqual(f.spokenText, ['Câu một.', 'Câu hai.'])
    f.end()
    f.end()
    assert.deepEqual(f.spokenText, ['Câu một.', 'Câu hai.', 'Câu ba.'])
    assert.equal(snap().state, 'ended')
    assert.equal(f.count('speak'), 3) // không đọc thêm gì sau khi hết trang
  })

  test('đổi trang SAU khi đọc xong → idle, không tự đọc trang mới', () => {
    const { f, c, snap } = setup()
    c.setContent(0, 'Một câu.')
    c.play()
    f.end()
    assert.equal(snap().state, 'ended')
    c.setContent(1, 'Trang hai.')
    assert.equal(snap().state, 'idle')
    assert.equal(f.count('speak'), 1)
  })

  test('chỉ đọc chữ của trang hiện tại', () => {
    const { f, c } = setup()
    c.setContent(0, 'Chữ trang một.')
    c.setContent(1, 'Chữ trang hai.')
    c.play()
    assert.deepEqual(f.spokenText, ['Chữ trang hai.'])
  })

  test('trang không có chữ: play() không gọi speak()', () => {
    const { f, c, snap } = setup()
    c.setContent(0, '')
    c.play()
    c.setContent(1, '   \n ')
    c.play()
    assert.equal(f.count('speak'), 0)
    assert.equal(snap().hasText, false)
    assert.equal(snap().state, 'idle')
  })
})

describe('đổi trang / rời Reader hủy giọng cũ', () => {
  test('đang đọc mà đổi trang → cancel(), về idle, không tự đọc trang mới', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    c.setContent(1, 'Trang mới.')
    assert.equal(f.count('cancel'), 1)
    assert.equal(snap().state, 'idle')
    assert.equal(f.count('speak'), 1)
  })

  test('hai trang có CÙNG chữ nhưng khác key → vẫn dừng', () => {
    const { f, c, snap } = setup()
    c.setContent(0, 'Giống nhau.')
    c.play()
    c.setContent(1, 'Giống nhau.')
    assert.equal(f.count('cancel'), 1)
    assert.equal(snap().state, 'idle')
  })

  test('cùng key và cùng chữ (render lại) → KHÔNG dừng giọng đang đọc', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    c.setContent(0, PAGE)
    assert.equal(f.count('cancel'), 0)
    assert.equal(snap().state, 'speaking')
  })

  test('callback muộn của utterance cũ sau khi đổi trang bị bỏ qua (không đọc tiếp câu sau, không đổi trạng thái)', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    const old = f.spoken[0]
    c.setContent(1, 'Trang mới.')
    f.lateEnd(old)
    f.lateError(old, 'canceled')
    f.lateError(old, 'synthesis-failed')
    assert.equal(f.count('speak'), 1)
    assert.equal(snap().state, 'idle')
  })

  test('rời Reader (detach) khi đang đọc → cancel(), gỡ listener, về idle', () => {
    const { f, c, detach, snap, clock } = setup()
    c.setContent(0, PAGE)
    c.play()
    assert.equal(f.listenerCount(), 1)
    detach()
    assert.equal(f.count('cancel'), 1)
    assert.equal(f.listenerCount(), 0)
    assert.equal(snap().state, 'idle')
    assert.equal(clock.pending(), 0)
  })

  test('StrictMode: gắn → gỡ → gắn lại không phát gì và không cancel khi chưa từng đọc; sau đó vẫn dùng được', () => {
    const { f, c, detach, snap } = setup()
    c.setContent(0, PAGE)
    detach()
    const detach2 = c.attach()
    assert.equal(f.count('speak'), 0)
    assert.equal(f.count('cancel'), 0)
    assert.equal(f.listenerCount(), 1)
    c.play()
    assert.equal(snap().state, 'speaking')
    detach2()
    assert.equal(f.count('cancel'), 1)
  })

  test('attach() gọi hai lần liền chỉ gắn một listener', () => {
    const { f, c } = setup()
    c.attach()
    assert.equal(f.listenerCount(), 1)
  })
})

describe('bấm liên tiếp không tạo luồng chồng nhau', () => {
  test('play() nhiều lần: mỗi lần cancel() rồi đọc lại từ đầu; chỉ một luồng sống', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    const first = f.spoken[0]
    c.play()
    c.play()
    assert.equal(f.count('speak'), 3)
    assert.equal(f.count('cancel'), 2)
    // callback muộn của hai luồng cũ không chen vào
    f.lateEnd(first)
    f.lateEnd(f.spoken[1])
    assert.equal(f.count('speak'), 3)
    assert.equal(snap().state, 'speaking')
    // luồng hiện tại vẫn chạy tiếp bình thường
    f.end()
    assert.deepEqual(f.spokenText.slice(-1), ['Câu hai.'])
  })

  test('replay() = đọc lại từ đầu, kể cả đang đọc dở, đang tạm dừng hoặc đã đọc xong', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.end()
    c.replay()
    assert.equal(f.spokenText.at(-1), 'Câu một.')
    c.pause()
    c.replay()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu một.')
    f.end()
    f.end()
    f.end()
    assert.equal(snap().state, 'ended')
    c.replay()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu một.')
  })

  test('onend và onerror("canceled") muộn của luồng cũ sau replay bị bỏ qua', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    const old = f.spoken[0]
    c.replay()
    const before = f.count('speak')
    f.lateError(old, 'interrupted')
    f.lateEnd(old)
    assert.equal(f.count('speak'), before)
    assert.equal(snap().state, 'speaking')
  })
})

describe('tạm dừng / tiếp tục', () => {
  test('pause/resume thật: đúng lệnh, không đọc lại, tiếp tục đúng câu', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.end() // đang ở câu 2
    c.pause()
    assert.equal(snap().state, 'paused')
    assert.equal(f.count('pause'), 1)
    clock.advance(1000)
    assert.equal(f.count('cancel'), 0) // pause thật nên không dừng hẳn
    c.resume()
    assert.equal(f.count('resume'), 1)
    assert.equal(snap().state, 'speaking')
    clock.advance(1000)
    assert.equal(f.count('speak'), 2) // không đọc lại
    f.end()
    assert.equal(f.spokenText.at(-1), 'Câu ba.')
  })

  test('pause/resume ở trạng thái không phù hợp bị bỏ qua', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.pause()
    c.resume()
    assert.equal(snap().state, 'idle')
    assert.equal(f.count('pause') + f.count('resume') + f.count('speak'), 0)
  })

  test('thiết bị không hỗ trợ pause thật (synth.paused không đổi): dừng hẳn, tiếp tục = đọc lại từ câu đang đọc', () => {
    const { f, c, snap, clock } = setup({ nativePause: false })
    c.setContent(0, PAGE)
    c.play()
    f.end() // câu 2 đang đọc
    c.pause()
    assert.equal(snap().state, 'paused')
    clock.advance(300)
    assert.equal(f.count('cancel'), 1) // đã dừng hẳn
    c.resume()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu hai.') // đọc lại từ đoạn đang đọc, không phải từ đầu
    assert.equal(f.count('resume'), 0)
  })

  test('thiết bị mà pause() thực chất là hủy (onerror canceled / onend sau pause) không làm nhảy sang câu kế; tiếp tục đọc lại câu đang đọc', () => {
    const { f, c, snap, clock } = setup({ nativePause: false })
    c.setContent(0, PAGE)
    c.play()
    const u = f.spoken[0]
    c.pause()
    f.lateError(u, 'canceled')
    f.lateEnd(u)
    clock.advance(300)
    assert.equal(snap().state, 'paused')
    assert.equal(f.count('speak'), 1)
    c.resume()
    assert.equal(f.spokenText.at(-1), 'Câu một.')
  })

  test('đoạn đọc xong đúng lúc đang tạm dừng (pause thật): tiếp tục đọc lại đoạn đó, không bỏ sót chữ', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, PAGE)
    c.play()
    c.pause()
    f.end() // onend tới khi đã bấm tạm dừng; hàng đợi của trình duyệt trống
    assert.equal(f.count('speak'), 1)
    c.resume()
    clock.advance(300)
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu một.')
  })

  test('tiếp tục thật nhưng tiếng đã mất (không speaking/pending): tự đọc lại từ đoạn đang đọc', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, PAGE)
    c.play()
    c.pause()
    f.forcePaused(true)
    // mô phỏng trình duyệt làm mất hàng đợi trong lúc tạm dừng
    f.synth.cancel()
    f.calls.pop()
    c.resume()
    clock.advance(300)
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu một.')
  })

  test('đổi trang khi đang tạm dừng → dừng hẳn, về idle', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    c.pause()
    c.setContent(1, 'Khác.')
    assert.equal(snap().state, 'idle')
    assert.equal(f.count('cancel'), 1)
    c.resume()
    assert.equal(snap().state, 'idle')
  })
})

describe('giọng đọc', () => {
  test('KHÔNG có giọng Anh (chỉ giọng khác, kể cả giọng Việt): sau thời gian chờ → no-voice và KHÔNG gọi speak()', () => {
    const { f, c, snap, clock } = setup({ voices: [OTHER] })
    c.setContent(0, PAGE)
    assert.equal(snap().support, 'checking') // chưa kết luận quá sớm
    clock.advance(2999)
    assert.equal(snap().support, 'checking')
    clock.advance(2)
    assert.equal(snap().support, 'no-voice')
    c.play()
    assert.equal(f.count('speak'), 0)
    assert.equal(speechNotice(snap()), NOTICE_NO_VOICE)
  })

  test('danh sách giọng nạp muộn (voiceschanged): chưa kết luận thiếu giọng; có giọng Anh thì dùng được', () => {
    const { f, c, snap, clock } = setup({ voices: [] })
    c.setContent(0, PAGE)
    clock.advance(1500)
    assert.equal(snap().support, 'checking')
    f.setVoices([OTHER, GOOD])
    assert.equal(snap().support, 'ready')
    clock.advance(10_000)
    assert.equal(snap().support, 'ready')
    c.play()
    assert.equal(f.spoken[0].voice, GOOD)
  })

  test('voiceschanged chỉ có giọng không phải tiếng Anh: vẫn chờ hết hạn rồi mới no-voice', () => {
    const { f, c, snap, clock } = setup({ voices: [] })
    c.setContent(0, PAGE)
    f.setVoices([OTHER])
    assert.equal(snap().support, 'checking')
    clock.advance(3001)
    assert.equal(snap().support, 'no-voice')
    assert.equal(c.getSnapshot().state, 'idle')
  })

  test('đã báo no-voice mà giọng Anh xuất hiện sau đó → phục hồi', () => {
    const { f, c, snap, clock } = setup({ voices: [] })
    c.setContent(0, PAGE)
    clock.advance(3001)
    assert.equal(snap().support, 'no-voice')
    f.setVoices([GOOD])
    assert.equal(snap().support, 'ready')
    c.play()
    assert.equal(f.count('speak'), 1)
  })

  test('bấm Nghe lúc giọng chưa nạp: preparing, rồi tự đọc khi giọng tới (đó là thao tác của người dùng); không speak trước đó', () => {
    const { f, c, snap } = setup({ voices: [] })
    c.setContent(0, PAGE)
    c.play()
    assert.equal(snap().state, 'preparing')
    assert.equal(f.count('speak'), 0)
    c.play() // bấm thêm trong lúc chờ: bỏ qua
    assert.equal(snap().state, 'preparing')
    f.setVoices([GOOD])
    assert.equal(snap().state, 'speaking')
    assert.deepEqual(f.spokenText, ['Câu một.'])
  })

  test('preparing mà hết hạn không có giọng Anh → idle + no-voice, không speak', () => {
    const { f, c, snap, clock } = setup({ voices: [] })
    c.setContent(0, PAGE)
    c.play()
    clock.advance(3001)
    assert.equal(snap().state, 'idle')
    assert.equal(snap().support, 'no-voice')
    assert.equal(f.count('speak'), 0)
  })

  test('preparing rồi đổi trang → không tự đọc khi giọng tới sau đó', () => {
    const { f, c, snap } = setup({ voices: [] })
    c.setContent(0, PAGE)
    c.play()
    c.setContent(1, 'Trang khác.')
    f.setVoices([GOOD])
    assert.equal(snap().state, 'idle')
    assert.equal(f.count('speak'), 0)
  })

  test('chọn giọng en_US kiểu Android và ưu tiên giọng cài trong máy', () => {
    const net = { lang: 'en-US', localService: false }
    const local = { lang: 'en_GB', localService: true }
    const { f, c } = setup({ voices: [net, local] })
    c.setContent(0, 'Chào bé.')
    c.play()
    assert.equal(f.spoken[0].voice, local)
    assert.equal(f.spoken[0].lang, 'en_GB')
  })
})

describe('không hỗ trợ / lỗi', () => {
  test('không có speechSynthesis: unsupported, mọi lệnh vô hại, có lời nhắn', () => {
    const { c, snap, detach } = setup({ noSynth: true })
    c.setContent(0, PAGE)
    c.play()
    c.pause()
    c.resume()
    c.replay()
    c.stop()
    detach()
    assert.equal(snap().support, 'unsupported')
    assert.equal(snap().state, 'idle')
    assert.equal(speechNotice(snap()), NOTICE_UNSUPPORTED)
  })

  test('có speechSynthesis nhưng thiếu SpeechSynthesisUtterance → unsupported', () => {
    const { f, c, snap } = setup({ noUtterance: true })
    c.setContent(0, PAGE)
    c.play()
    assert.equal(snap().support, 'unsupported')
    assert.equal(f.count('speak'), 0)
  })

  test('speak() ném lỗi → state error, không văng lỗi ra ngoài; thử lại được', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    const original = f.synth.speak
    f.synth.speak = () => {
      throw new Error('boom')
    }
    c.play()
    assert.equal(snap().state, 'error')
    assert.equal(speechNotice(snap()), NOTICE_ERROR)
    f.synth.speak = original
    c.play()
    assert.equal(snap().state, 'speaking')
  })

  test('onerror thật (synthesis-failed / not-allowed) → error; "canceled" từ bên ngoài → idle', () => {
    const a = setup()
    a.c.setContent(0, PAGE)
    a.c.play()
    a.f.fail('synthesis-failed')
    assert.equal(a.snap().state, 'error')

    const b = setup()
    b.c.setContent(0, PAGE)
    b.c.play()
    b.f.fail('not-allowed')
    assert.equal(b.snap().state, 'error')

    const d = setup()
    d.c.setContent(0, PAGE)
    d.c.play()
    d.f.fail('canceled') // do bên khác hủy (không phải mình)
    assert.equal(d.snap().state, 'idle')
  })

  test('getVoices() ném lỗi không làm hỏng điều khiển', () => {
    const { f, c, snap, clock } = setup({ attach: false })
    f.synth.getVoices = () => {
      throw new Error('boom')
    }
    c.attach()
    c.setContent(0, PAGE)
    c.play()
    assert.equal(snap().state, 'preparing')
    clock.advance(3001)
    assert.equal(snap().support, 'no-voice')
  })
})

describe('subscribe / snapshot', () => {
  test('snapshot ổn định (cùng tham chiếu) khi không đổi; báo listener khi đổi; hủy đăng ký', () => {
    const { c } = setup()
    c.setContent(0, PAGE)
    const a = c.getSnapshot()
    c.setContent(0, PAGE)
    assert.equal(c.getSnapshot(), a)
    let n = 0
    const off = c.subscribe(() => n++)
    c.play()
    assert.ok(n >= 1)
    const seen = n
    off()
    c.stop()
    assert.equal(n, seen)
  })
})

describe('listenAction / speechNotice', () => {
  const snap = (over: Partial<SpeechSnapshot>): SpeechSnapshot => ({ support: 'ready', state: 'idle', hasText: true, ...over })

  test('listenAction theo trạng thái', () => {
    assert.equal(listenAction(snap({ state: 'idle' })), 'play')
    assert.equal(listenAction(snap({ state: 'ended' })), 'play')
    assert.equal(listenAction(snap({ state: 'error' })), 'play')
    assert.equal(listenAction(snap({ state: 'speaking' })), 'pause')
    assert.equal(listenAction(snap({ state: 'paused' })), 'resume')
    assert.equal(listenAction(snap({ state: 'preparing' })), 'wait')
  })

  test('speechNotice: thứ tự ưu tiên và null khi bình thường', () => {
    assert.equal(speechNotice(snap({})), null)
    assert.equal(speechNotice(snap({ support: 'checking' })), null)
    assert.equal(speechNotice(snap({ support: 'unsupported', hasText: false })), NOTICE_UNSUPPORTED)
    assert.equal(speechNotice(snap({ hasText: false })), NOTICE_NO_TEXT)
    assert.equal(speechNotice(snap({ support: 'no-voice' })), NOTICE_NO_VOICE)
    assert.equal(speechNotice(snap({ state: 'error' })), NOTICE_ERROR)
    assert.equal(NOTICE_NO_VOICE, 'Thiết bị chưa có giọng đọc tiếng Anh. Bé hãy thử lại trên thiết bị khác nhé!')
  })
})


// Thời hạn mặc định (khớp speechController.ts): chờ tín hiệu đầu 8 s; kết thúc = 10 s + độ dài × 150 ms / 0,9.
const START_MS = 8000
const endMs = (chars: number) => 10_000 + (chars * 150) / 0.9

describe('watchdog: speak() không phát tín hiệu nào', () => {
  test('speak() bị nuốt (không onstart/onend/onerror, synth.speaking = false) → đúng hạn: hủy phiên + error + lời nhắn; không treo vô hạn', () => {
    const { f, c, snap, clock } = setup({ swallow: true })
    c.setContent(0, PAGE)
    c.play()
    assert.equal(snap().state, 'speaking')
    clock.advance(START_MS - 1)
    assert.equal(snap().state, 'speaking', 'chưa hết hạn: giọng khởi động chậm vẫn được chờ')
    clock.advance(2)
    assert.equal(snap().state, 'error')
    assert.equal(f.count('cancel'), 1, 'hủy phiên')
    assert.equal(speechNotice(snap()), NOTICE_ERROR)
    assert.equal(clock.pending(), 0, 'không còn đồng hồ nào')
    assert.equal(f.count('speak'), 1, 'không tự đọc lại')
  })

  test('lỗi do watchdog thì thử lại được (Nghe) và callback muộn của utterance cũ vô hại', () => {
    const { f, c, snap, clock } = setup({ swallow: true })
    c.setContent(0, PAGE)
    c.play()
    const old = f.spoken[0]
    clock.advance(START_MS + 1)
    assert.equal(snap().state, 'error')
    f.lateEnd(old)
    f.lateError(old, 'canceled')
    assert.equal(snap().state, 'error', 'callback cũ không đổi trạng thái')
    c.play()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.count('speak'), 2)
    f.lateEnd(old)
    assert.equal(f.count('speak'), 2, 'callback cũ không kéo phiên mới sang câu kế')
  })

  test('trình duyệt vẫn báo đang đọc (speaking) nhưng không có onstart: không báo lỗi oan lúc hết hạn đầu, mà canh tiếp theo thời hạn kết thúc rồi mới báo lỗi', () => {
    const { f, c, snap, clock } = setup() // hàng đợi giả có utterance ⇒ synth.speaking = true
    c.setContent(0, PAGE)
    c.play()
    clock.advance(START_MS + 1)
    assert.equal(snap().state, 'speaking')
    // Đồng hồ kết thúc được canh lại từ lúc hết hạn đầu (t = 8000), không phải từ lúc speak().
    clock.advance(endMs('Câu một.'.length) - 2)
    assert.equal(snap().state, 'speaking')
    clock.advance(10)
    assert.equal(snap().state, 'error')
    assert.equal(f.count('cancel'), 1)
  })

  test('onstart hủy đồng hồ "chờ bắt đầu" và chuyển sang đồng hồ "chờ kết thúc"', () => {
    const { f, c, snap, clock } = setup({ swallow: false })
    c.setContent(0, PAGE)
    c.play()
    f.start()
    clock.advance(START_MS + 1000) // quá hạn chờ bắt đầu (8 s) nhưng chưa tới hạn kết thúc (~11,3 s)
    assert.equal(snap().state, 'speaking')
    f.end() // kết thúc bình thường → sang câu kế
    assert.equal(f.spokenText.at(-1), 'Câu hai.')
    assert.equal(snap().state, 'speaking')
    clock.advance(endMs(200)) // đồng hồ của câu 1 đã bị hủy: không thể làm hỏng câu 2 trước hạn của riêng nó
    assert.equal(snap().state, 'error', 'câu 2 không có tín hiệu nào → tới hạn của chính nó thì mới lỗi')
  })

  test('đoạn đã onstart nhưng không bao giờ kết thúc (Chrome ngừng giữa chừng) → hết hạn kết thúc thì lỗi, không treo', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, 'Một câu.')
    c.play()
    f.start()
    clock.advance(endMs('Một câu.'.length) - 1)
    assert.equal(snap().state, 'speaking')
    clock.advance(2)
    assert.equal(snap().state, 'error')
    assert.equal(f.count('cancel'), 1)
  })

  test('onend/onerror/đọc xong hủy đồng hồ: không còn đồng hồ nào chạy và không lỗi muộn', () => {
    const a = setup()
    a.c.setContent(0, 'Một câu.')
    a.c.play()
    a.f.start()
    a.f.end()
    assert.equal(a.snap().state, 'ended')
    assert.equal(a.clock.pending(), 0)
    a.clock.advance(1_000_000)
    assert.equal(a.snap().state, 'ended')

    const b = setup()
    b.c.setContent(0, 'Một câu.')
    b.c.play()
    b.f.fail('synthesis-failed')
    assert.equal(b.snap().state, 'error')
    assert.equal(b.clock.pending(), 0)
    b.clock.advance(1_000_000)
    assert.equal(b.snap().state, 'error')
  })

  test('tạm dừng hủy đồng hồ (thời gian tạm dừng không bị tính); tiếp tục canh lại', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, 'Một câu.')
    c.play()
    f.start()
    c.pause()
    assert.equal(clock.pending(), 0)
    clock.advance(1_000_000)
    assert.equal(snap().state, 'paused', 'tạm dừng lâu không bị coi là treo')
    c.resume()
    assert.equal(snap().state, 'speaking')
    assert.equal(clock.pending() > 0, true, 'đã canh lại sau khi tiếp tục')
    clock.advance(endMs('Một câu.'.length) + 1000)
    assert.equal(snap().state, 'error', 'tiếp tục mà không có tín hiệu nào → lỗi đúng hạn')
  })

  test('đổi trang / dừng / rời Reader hủy đồng hồ: không có lỗi muộn, không đồng hồ sót', () => {
    const a = setup({ swallow: true })
    a.c.setContent(0, PAGE)
    a.c.play()
    a.c.setContent(1, 'Trang khác.')
    assert.equal(a.clock.pending(), 0)
    a.clock.advance(1_000_000)
    assert.equal(a.snap().state, 'idle')

    const b = setup({ swallow: true })
    b.c.setContent(0, PAGE)
    b.c.play()
    b.c.stop()
    assert.equal(b.clock.pending(), 0)

    const d = setup({ swallow: true })
    d.c.setContent(0, PAGE)
    d.c.play()
    d.detach()
    assert.equal(d.clock.pending(), 0)
    d.clock.advance(1_000_000)
    assert.equal(d.snap().state, 'idle')
  })

  test('đồng hồ của phiên cũ không tác động phiên mới (nghe lại giữa chừng): phiên mới có hạn riêng', () => {
    const { f, c, snap, clock } = setup({ swallow: true })
    c.setContent(0, PAGE)
    c.play()
    clock.advance(5000)
    c.replay() // phiên mới bắt đầu ở t = 5000
    assert.equal(f.count('speak'), 2)
    clock.advance(START_MS - 5000 + 1000) // t = 9000: quá hạn của phiên CŨ (8000) nhưng chưa tới hạn của phiên mới (13000)
    assert.equal(snap().state, 'speaking')
    clock.advance(START_MS - 4000 + 10) // t = 13010
    assert.equal(snap().state, 'error')
  })

  test('mỗi đoạn một đồng hồ: đoạn trước kết thúc đúng hạn thì không bị đồng hồ của nó làm lỗi sau này', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.start()
    clock.advance(1000)
    f.end()
    f.start()
    clock.advance(1000)
    f.end()
    f.start()
    clock.advance(1000)
    f.end()
    assert.equal(snap().state, 'ended')
    assert.equal(clock.pending(), 0)
  })
})

describe('mất giọng Anh giữa phiên', () => {
  test('giọng biến mất trước câu kế → kết thúc phiên (idle + no-voice), KHÔNG giả vờ đang đọc, không speak câu kế, báo thiếu giọng', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.setVoices([OTHER]) // danh sách giọng đổi: không còn giọng Anh
    f.end() // câu 1 xong → định đọc câu 2
    assert.equal(snap().state, 'idle')
    assert.equal(snap().support, 'no-voice')
    assert.equal(f.count('speak'), 1)
    assert.equal(speechNotice(snap()), NOTICE_NO_VOICE)
    assert.equal(f.count('cancel') >= 1, true, 'dọn hàng đợi')
  })

  test('giọng chỉ vắng thoáng qua (voiceschanged rồi quay lại) → đọc tiếp bình thường', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.setVoices([OTHER])
    f.setVoices([GOOD])
    f.end()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.spokenText.at(-1), 'Câu hai.')
  })

  test('danh sách giọng hồi phục mà không có sự kiện: kiểm tra lại đúng lúc phát câu kế → đọc tiếp', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.setVoices([OTHER])
    f.setVoicesSilently([GOOD])
    f.end()
    assert.equal(snap().state, 'speaking')
    assert.equal(snap().support, 'ready')
    assert.equal(f.spokenText.at(-1), 'Câu hai.')
  })

  test('đang đọc mà giọng biến mất: nút vẫn điều khiển được (Tạm dừng/Tiếp tục không bị coi là "bị chặn")', () => {
    const { f, c, snap } = setup()
    c.setContent(0, PAGE)
    c.play()
    f.setVoices([OTHER])
    assert.equal(snap().state, 'speaking')
    assert.equal(listenAction(snap()), 'pause')
    c.pause()
    assert.equal(snap().state, 'paused')
  })

  test('tạm dừng (không pause thật) rồi mất giọng → Tiếp tục không phát, về idle + no-voice', () => {
    const { f, c, snap, clock } = setup({ nativePause: false })
    c.setContent(0, PAGE)
    c.play()
    c.pause()
    clock.advance(300)
    f.setVoices([OTHER])
    c.resume()
    assert.equal(snap().state, 'idle')
    assert.equal(snap().support, 'no-voice')
    assert.equal(f.count('speak'), 1)
  })
})

describe('SpeechSynthesisUtterance / speak() ném lỗi', () => {
  test('tạo utterance ném lỗi khi bấm Nghe → state error có kiểm soát, KHÔNG ném ngoại lệ, không speak, không treo; thử lại được', () => {
    const { f, c, snap, flags, clock } = setup()
    c.setContent(0, PAGE)
    flags.ctorThrows = true
    assert.doesNotThrow(() => c.play())
    assert.equal(snap().state, 'error')
    assert.equal(speechNotice(snap()), NOTICE_ERROR)
    assert.equal(f.count('speak'), 0)
    assert.equal(clock.pending(), 0)
    flags.ctorThrows = false
    c.play()
    assert.equal(snap().state, 'speaking')
    assert.equal(f.count('speak'), 1)
  })

  test('tạo utterance ném lỗi ở câu thứ hai (trong callback onend) → error, ngoại lệ không thoát ra callback', () => {
    const { f, c, snap, flags } = setup()
    c.setContent(0, PAGE)
    c.play()
    flags.ctorThrows = true
    assert.doesNotThrow(() => f.end())
    assert.equal(snap().state, 'error')
    assert.equal(f.count('speak'), 1)
  })

  test('đặt thuộc tính utterance ném lỗi (setter) → error, không ném', () => {
    const f = fakeSynth()
    const clock = fakeClock()
    const c = createSpeechController(
      {
        synth: f.synth,
        createUtterance: () =>
          Object.defineProperty({ lang: '', voice: null, rate: 1, pitch: 1, volume: 1, onstart: null, onend: null, onerror: null }, 'rate', {
            set() {
              throw new Error('setter')
            },
          }) as unknown as UtteranceLike,
        setTimer: clock.setTimer,
        clearTimer: clock.clearTimer,
      },
      {},
    )
    c.attach()
    c.setContent(0, PAGE)
    assert.doesNotThrow(() => c.play())
    assert.equal(c.getSnapshot().state, 'error')
    assert.equal(f.count('speak'), 0)
  })

  test('speak() ném lỗi → error, hủy dọn hàng đợi, không đồng hồ sót', () => {
    const { f, c, snap, clock } = setup()
    c.setContent(0, PAGE)
    f.synth.speak = () => {
      throw new Error('boom')
    }
    assert.doesNotThrow(() => c.play())
    assert.equal(snap().state, 'error')
    assert.equal(clock.pending(), 0)
  })
})
