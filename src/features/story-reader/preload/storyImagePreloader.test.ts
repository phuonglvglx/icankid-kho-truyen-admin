import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { StoryBlock } from '../../../types/story.ts'
import { buildPreloadPlan } from './preloadPlan.ts'
import {
  pickConcurrency,
  StoryImagePreloader,
  type FetchResponseLike,
  type ImageUrlInfo,
  type PreloadDeps,
  type PreloadOptions,
  type PreloadSnapshot,
} from './storyImagePreloader.ts'

// ───────────── tiện ích kiểm thử ─────────────

const flush = async (rounds = 12) => {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}
const advance = async (ms: number) => {
  mock.timers.tick(ms)
  await flush()
}

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const image = (id: string, imageUrl: string, sortOrder = 0): StoryBlock => ({ id, type: 'image', imageUrl, alt: '', sortOrder })
/** Mỗi phần tử là danh sách ảnh (path không có "sb:") của một trang. */
const planOf = (pages: string[][]) =>
  buildPreloadPlan(pages.map((refs, p) => ({ blocks: refs.map((r, i) => image(`b${p}-${i}`, `sb:${r}`, i)) })))
const refOfUrl = (url: string) => `sb:${new URL(url).pathname.slice(1)}`

const okResponse = (type = 'image/png', size = 10): FetchResponseLike => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? type : null) },
  blob: async () => new Blob([new Uint8Array(size)], { type }),
})
const statusResponse = (status: number): FetchResponseLike => ({
  ok: false,
  status,
  headers: { get: () => null },
  blob: async () => new Blob([]),
})
const named = (name: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(name), { name }, extra)

interface HarnessOptions {
  fetchImpl?: (url: string, signal: AbortSignal, call: number) => Promise<FetchResponseLike>
  decodeImpl?: (url: string, signal: AbortSignal, call: number) => Promise<{ width: number; height: number }>
  issueImpl?: (refs: readonly string[], call: number) => Promise<ReadonlyMap<string, ImageUrlInfo | null>>
  mode?: 'fetch' | 'direct'
  ttlMs?: number
}

function harness(options: HarnessOptions = {}) {
  const clock = { t: 1_000_000 }
  const calls = {
    issue: [] as string[][],
    fetch: [] as string[],
    decode: [] as string[],
    created: [] as string[],
    revoked: [] as string[],
    signals: [] as AbortSignal[],
  }
  let version = 0
  let blobId = 0
  const deps: PreloadDeps = {
    async issueUrls(refs) {
      calls.issue.push([...refs])
      if (options.issueImpl) return options.issueImpl(refs, calls.issue.length)
      const out = new Map<string, ImageUrlInfo | null>()
      for (const ref of refs) {
        const path = ref.startsWith('sb:') ? ref.slice(3) : ref
        out.set(ref, {
          url: `https://sb.test/${path}?v=${++version}`,
          mode: options.mode ?? 'fetch',
          width: 640,
          height: 480,
          expiresAt: clock.t + (options.ttlMs ?? 300_000),
        })
      }
      return out
    },
    fetchImage(url, signal) {
      calls.fetch.push(url)
      calls.signals.push(signal)
      return options.fetchImpl ? options.fetchImpl(url, signal, calls.fetch.length) : Promise.resolve(okResponse())
    },
    decodeImage(url, signal) {
      calls.decode.push(url)
      return options.decodeImpl ? options.decodeImpl(url, signal, calls.decode.length) : Promise.resolve({ width: 100, height: 80 })
    },
    createObjectURL() {
      const url = `blob:fake/${++blobId}`
      calls.created.push(url)
      return url
    },
    revokeObjectURL: (url) => void calls.revoked.push(url),
    now: () => clock.t,
    random: () => 0.5, // jitter = 0 → thời gian chờ chính xác
  }
  const make = (pages: string[][], opts: PreloadOptions = {}) => new StoryImagePreloader(planOf(pages), deps, { backoffMs: [500, 1500, 4000], ...opts })
  return { clock, calls, deps, make }
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

// ───────────── thử nghiệm ─────────────

describe('tải cơ bản', () => {
  it('tải mọi ảnh bằng fetch → blob: URL, giữ đúng một bản, báo sẵn sàng', async () => {
    const h = harness()
    const p = h.make([['a', 'b'], ['c']])
    p.start()
    await flush()
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'ready')
    assert.equal(snap.pagesDone, 2)
    assert.equal(snap.imagesDone, 3)
    assert.equal(h.calls.fetch.length, 3)
    assert.equal(h.calls.created.length, 3)
    const loaded = p.get('sb:a')
    assert.equal(loaded?.route, 'blob')
    assert.match(loaded?.url ?? '', /^blob:/)
    assert.equal(loaded?.width, 100) // kích thước thật sau decode, không phải số liệu của máy chủ
    assert.equal(h.calls.revoked.length, 0)
    p.dispose()
  })

  it('truyện chỉ có chữ: sẵn sàng ngay, không gọi phụ thuộc nào', async () => {
    const h = harness()
    const p = h.make([[], []])
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.getSnapshot().pagesDone, 2)
    p.start()
    await flush()
    assert.equal(h.calls.issue.length, 0)
    assert.equal(h.calls.fetch.length, 0)
  })

  it('ảnh mode "direct" (ảnh tĩnh/idb): decode thẳng, không fetch, không tạo blob', async () => {
    const h = harness({ mode: 'direct' })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 0)
    assert.equal(h.calls.created.length, 0)
    assert.equal(p.get('sb:a')?.route, 'direct')
    assert.equal(p.getSnapshot().phase, 'ready')
  })
})

describe('ảnh trùng', () => {
  it('ảnh xuất hiện ở nhiều trang chỉ tải một lần và hoàn tất mọi trang liên quan', async () => {
    const h = harness()
    const p = h.make([['a'], ['a', 'b'], ['a']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 2) // a và b
    assert.equal(h.calls.created.length, 2)
    assert.equal(p.getSnapshot().pagesDone, 3)
    assert.equal(p.getSnapshot().imagesTotal, 2)
  })
})

describe('tiến độ theo trang', () => {
  it('trang không ảnh tính xong ngay; trang nhiều ảnh chỉ xong khi đủ ảnh', async () => {
    const gates = { a: deferred<FetchResponseLike>(), b: deferred<FetchResponseLike>() }
    const h = harness({ fetchImpl: (url) => gates[refOfUrl(url).slice(3) as 'a' | 'b'].promise })
    const p = h.make([['a'], [], ['a', 'b']])
    const seen: PreloadSnapshot[] = []
    p.subscribe(() => seen.push(p.getSnapshot()))
    await flush()
    assert.equal(p.getSnapshot().pagesDone, 1) // chỉ trang giữa (không ảnh)
    assert.equal(p.getSnapshot().phase, 'loading')
    gates.a.resolve(okResponse())
    await flush()
    assert.equal(p.getSnapshot().pagesDone, 2) // trang 1 xong; trang 3 còn chờ b
    gates.b.resolve(okResponse())
    await flush()
    assert.equal(p.getSnapshot().pagesDone, 3)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(seen.every((s, i) => i === 0 || s.pagesDone >= seen[i - 1].pagesDone), 'tiến độ không bao giờ lùi')
  })
})

describe('giới hạn đồng thời', () => {
  it('không bao giờ vượt quá số ảnh đồng thời cho phép', async () => {
    const pending: Array<ReturnType<typeof deferred<FetchResponseLike>>> = []
    let inFlight = 0
    let maxInFlight = 0
    const h = harness({
      fetchImpl: () => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        const d = deferred<FetchResponseLike>()
        pending.push(d)
        return d.promise.finally(() => inFlight--)
      },
    })
    const p = h.make([['a', 'b', 'c', 'd', 'e', 'f']], { concurrency: 2 })
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 2)
    for (let i = 0; i < 6; i++) {
      pending[i].resolve(okResponse())
      await flush()
      if (i < 5) assert.equal(pending.length, Math.min(i + 3, 6), 'mỗi ảnh xong mới mở ảnh kế tiếp')
    }
    assert.equal(maxInFlight, 2)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('xin URL theo lô, không gọi riêng từng ảnh', async () => {
    const h = harness()
    const refs = Array.from({ length: 20 }, (_, i) => `img${i}`)
    const p = h.make([refs], { concurrency: 4, urlLookahead: 8 })
    p.start()
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(h.calls.issue.length <= 4, `số lượt xin URL = ${h.calls.issue.length}`)
    assert.ok(h.calls.issue.every((batch) => batch.length <= 8))
    assert.equal(h.calls.issue.flat().length, 20)
  })
})

describe('retry và backoff', () => {
  it('lỗi 503 hai lần rồi thành công: chờ 500 ms rồi 1500 ms giữa các lần thử', async () => {
    let n = 0
    const h = harness({ fetchImpl: async () => (++n <= 2 ? statusResponse(503) : okResponse()) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 1)
    await advance(499)
    assert.equal(h.calls.fetch.length, 1, 'chưa tới 500 ms')
    await advance(1)
    assert.equal(h.calls.fetch.length, 2)
    await advance(1499)
    assert.equal(h.calls.fetch.length, 2, 'chưa tới 1500 ms')
    await advance(1)
    assert.equal(h.calls.fetch.length, 3)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.get('sb:a')?.route, 'blob')
  })

  it('hết lượt thử (1 lần đầu + 3 lần lại): báo lỗi đúng loại, không cho sẵn sàng', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(503) })
    const p = h.make([['a'], []])
    p.start()
    await flush()
    await advance(500)
    await advance(1500)
    await advance(4000)
    assert.equal(h.calls.fetch.length, 4)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.imagesFailed, 1)
    assert.equal(snap.pagesFailed, 1)
    assert.equal(snap.pagesTotal - snap.pagesDone, 1)
    assert.equal(p.failureKinds().get('sb:a'), 'http')
    assert.equal(p.get('sb:a'), undefined)
    assert.equal(h.calls.created.length, 0)
  })

  it('không thử lại khi máy chủ không cấp URL (ảnh không được phép) hoặc 404', async () => {
    const h = harness({
      issueImpl: async (refs) =>
        new Map(refs.map((r) => [r, r === 'sb:gone' ? null : { url: `https://sb.test/${r.slice(3)}`, mode: 'fetch' as const }])),
      fetchImpl: async () => statusResponse(404),
    })
    const p = h.make([['gone', 'missing']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 1) // chỉ 'missing' được fetch, đúng một lần
    assert.equal(p.failureKinds().get('sb:gone'), 'not_available')
    assert.equal(p.failureKinds().get('sb:missing'), 'not_found')
    assert.equal(p.getSnapshot().phase, 'failed')
  })

  it('sai loại nội dung bị thử lại rồi báo lỗi; ảnh quá lớn không thử lại', async () => {
    const h = harness({ fetchImpl: async (url) => (url.includes('/big') ? okResponse('image/png', 5000) : okResponse('text/html')) })
    const p = h.make([['html', 'big']], { maxRetries: 0, maxImageBytes: 1000 })
    p.start()
    await flush()
    assert.equal(p.failureKinds().get('sb:html'), 'bad_content')
    assert.equal(p.failureKinds().get('sb:big'), 'too_large')
    assert.equal(h.calls.created.length, 0)
  })

  it('decode hỏng: thu hồi blob: URL vừa tạo, thử lại rồi thành công', async () => {
    const h = harness({ decodeImpl: async (_url, _s, call) => (call === 1 ? Promise.reject(new Error('corrupt')) : { width: 10, height: 10 }) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.created.length, 1)
    assert.deepEqual(h.calls.revoked, ['blob:fake/1'])
    await advance(500)
    assert.equal(h.calls.created.length, 2)
    assert.equal(p.get('sb:a')?.url, 'blob:fake/2')
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('lỗi giới hạn tốc độ: chờ theo gợi ý của máy chủ (retryAfterSeconds)', async () => {
    const h = harness({
      issueImpl: async (refs, call) => {
        if (call === 1) throw named('RateLimitedError', { retryAfterSeconds: 3 })
        return new Map(refs.map((r) => [r, { url: `https://sb.test/${r.slice(3)}`, mode: 'fetch' as const }]))
      },
    })
    const p = h.make([['a']])
    p.start()
    await flush()
    await advance(2999)
    assert.equal(h.calls.issue.length, 1)
    await advance(1)
    assert.equal(h.calls.issue.length, 2)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('phiên của bé hết hiệu lực: không thử lại', async () => {
    const h = harness({ issueImpl: async () => Promise.reject(named('ChildSessionError')) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.issue.length, 1)
    assert.equal(p.failureKinds().get('sb:a'), 'session')
  })
})

describe('timeout', () => {
  it('fetch treo (kể cả khi không tôn trọng signal) bị hủy sau thời hạn rồi thử lại; hết lượt → "timeout"', async () => {
    const h = harness({ fetchImpl: () => new Promise<FetchResponseLike>(() => undefined) })
    const p = h.make([['a']], { attemptTimeoutMs: 1000, maxRetries: 1, backoffMs: [100] })
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 1)
    await advance(999)
    assert.equal(h.calls.signals[0].aborted, false)
    await advance(1)
    assert.equal(h.calls.signals[0].aborted, true, 'lần thử bị hủy khi quá hạn')
    await advance(100) // backoff
    assert.equal(h.calls.fetch.length, 2)
    await advance(1000)
    assert.equal(p.getSnapshot().phase, 'failed')
    assert.equal(p.failureKinds().get('sb:a'), 'timeout')
  })

  it('xin URL treo cũng hết hạn chờ', async () => {
    const h = harness({ issueImpl: () => new Promise(() => undefined) })
    const p = h.make([['a']], { attemptTimeoutMs: 500, maxRetries: 0 })
    p.start()
    await flush()
    await advance(500)
    assert.equal(p.failureKinds().get('sb:a'), 'timeout')
  })
})

describe('hủy tác vụ (dispose)', () => {
  it('hủy mọi yêu cầu đang chạy, thu hồi blob: URL đã tạo, không tải thêm, xóa kết quả', async () => {
    const gate = deferred<FetchResponseLike>()
    const h = harness({ fetchImpl: (url) => (url.includes('/slow') ? gate.promise : Promise.resolve(okResponse())) })
    const p = h.make([['fast', 'slow', 'later']], { concurrency: 2 })
    p.start()
    await flush()
    assert.ok(p.getSnapshot().imagesDone >= 1) // fast đã xong; slow đang chờ
    const fetchesBefore = h.calls.fetch.length
    p.dispose()
    assert.ok(h.calls.signals.some((s) => s.aborted), 'có yêu cầu bị hủy')
    assert.ok(h.calls.revoked.includes('blob:fake/1'), 'blob: URL của ảnh đã xong bị thu hồi')
    // yêu cầu treo hoàn tất muộn không được để lại gì
    gate.resolve(okResponse())
    await flush()
    await advance(60_000)
    assert.equal(h.calls.fetch.length, fetchesBefore, 'không tải thêm sau khi hủy')
    assert.equal(h.calls.created.length, h.calls.revoked.length, 'mọi blob: URL đã tạo đều được thu hồi')
    assert.equal(p.get('sb:fast'), undefined)
    assert.equal(p.getSnapshot().phase, 'loading')
  })

  it('hủy đúng lúc đang decode: blob: URL vừa tạo vẫn được thu hồi', async () => {
    const decodeGate = deferred<{ width: number; height: number }>()
    const h = harness({ decodeImpl: () => decodeGate.promise })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.created.length, 1)
    p.dispose()
    await flush()
    decodeGate.resolve({ width: 1, height: 1 })
    await flush()
    assert.deepEqual(h.calls.revoked, h.calls.created)
  })

  it('hủy đang chờ backoff: không có lần thử nào xảy ra sau đó', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(500) })
    const p = h.make([['a']])
    p.start()
    await flush()
    p.dispose()
    await advance(10_000)
    assert.equal(h.calls.fetch.length, 1)
  })

  it('có thể start() lại sau dispose() (StrictMode) và tải đầy đủ', async () => {
    const h = harness()
    const p = h.make([['a', 'b']])
    p.start()
    p.dispose()
    p.start()
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.get('sb:a')?.route, 'blob')
    assert.equal(p.get('sb:b')?.route, 'blob')
  })

  it('subscribe/unsubscribe: người đăng ký đầu tiên bắt đầu tải, người cuối cùng hủy dọn sạch', async () => {
    const h = harness()
    const p = h.make([['a']])
    const unsubA = p.subscribe(() => undefined)
    const unsubB = p.subscribe(() => undefined)
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
    unsubA()
    assert.equal(p.getSnapshot().phase, 'ready', 'vẫn còn một người đăng ký')
    unsubB()
    assert.equal(p.get('sb:a'), undefined)
    assert.deepEqual(h.calls.revoked, h.calls.created)
    // mô phỏng StrictMode: đăng ký → hủy → đăng ký lại
    const again = p.subscribe(() => undefined)
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
    again()
  })
})

describe('signed URL hết hạn', () => {
  it('HTTP 403 → xin URL mới cho đúng ảnh đó rồi tải lại, không chờ backoff', async () => {
    const seen: string[] = []
    const h = harness({
      fetchImpl: async (url) => {
        seen.push(url)
        return seen.length === 1 ? statusResponse(403) : okResponse()
      },
    })
    const p = h.make([['a']])
    p.start()
    await flush() // không cần advance: expired không chờ
    assert.equal(h.calls.issue.length, 2, 'xin URL lần hai')
    assert.deepEqual(h.calls.issue[1], ['sb:a'])
    assert.notEqual(seen[0], seen[1], 'dùng URL mới')
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('400 và 401 cũng được coi là URL không còn hợp lệ', async () => {
    for (const status of [400, 401]) {
      let n = 0
      const h = harness({ fetchImpl: async () => (++n === 1 ? statusResponse(status) : okResponse()) })
      const p = h.make([['a']])
      p.start()
      await flush()
      assert.equal(h.calls.issue.length, 2, `status ${status}`)
      assert.equal(p.getSnapshot().phase, 'ready')
    }
  })

  it('URL MỚI cấp mà vẫn bị từ chối (403): chỉ thử MỘT URL mới rồi dừng và báo "rejected" (G3.4: không phải mọi 403 đều là hết hạn)', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(403) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 2, 'URL cũ + đúng một URL mới')
    assert.equal(h.calls.issue.length, 2)
    assert.equal(p.failureKinds().get('sb:a'), 'rejected')
    await advance(60_000)
    assert.equal(h.calls.fetch.length, 2, 'sau khi dừng không được thử thêm')
  })

  it('URL sắp hết hạn trước khi tới lượt tải: xin lại trước khi dùng', async () => {
    const gate = deferred<FetchResponseLike>()
    const h = harness({ ttlMs: 20_000, fetchImpl: (url) => (url.includes('/first') ? gate.promise : Promise.resolve(okResponse())) })
    const p = h.make([['first', 'second']], { concurrency: 1 })
    p.start()
    await flush()
    assert.deepEqual(h.calls.issue, [['sb:first', 'sb:second']])
    h.clock.t += 15_000 // còn 5 s < 10 s an toàn
    gate.resolve(okResponse())
    await flush()
    assert.equal(h.calls.issue.length, 2)
    assert.ok(h.calls.issue[1].includes('sb:second'), 'xin lại URL cho ảnh chưa tải')
    assert.equal(p.getSnapshot().phase, 'ready')
  })
})

describe('hai đường tải: fetch (chính) và Image() (dự phòng khi bị CORS chặn)', () => {
  it('fetch ném TypeError → thử đường dự phòng trước; thành công thì KHÔNG coi là ảnh hỏng', async () => {
    const h = harness({ fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')) })
    const p = h.make([['a']], { maxRetries: 0 })
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 1)
    assert.equal(h.calls.decode.length, 1, 'đường dự phòng đã được thử')
    assert.match(h.calls.decode[0], /^https:\/\/sb\.test\//) // decode thẳng từ URL ký
    const loaded = p.get('sb:a')
    assert.equal(loaded?.route, 'image')
    assert.match(loaded?.url ?? '', /^https:\/\/sb\.test\//)
    assert.equal(h.calls.created.length, 0, 'không tạo blob')
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('sau khi phát hiện fetch bị chặn, các ảnh sau đi thẳng đường dự phòng (không fetch thừa)', async () => {
    const h = harness({ fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')) })
    const p = h.make([['a', 'b', 'c']], { concurrency: 1 })
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 1)
    assert.equal(h.calls.decode.length, 3)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('fetch lỗi mạng và đường dự phòng cũng hỏng: mới tính là lỗi (không đánh dấu CORS), có thử lại với URL mới', async () => {
    const h = harness({
      fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')),
      decodeImpl: async () => Promise.reject(new Error('network')),
    })
    const p = h.make([['a']], { maxRetries: 1, backoffMs: [100] })
    p.start()
    await flush()
    assert.equal(h.calls.decode.length, 1, 'đã thử đường dự phòng ở lần đầu')
    assert.equal(p.getSnapshot().phase, 'loading')
    await advance(100)
    assert.equal(h.calls.issue.length, 2, 'thử lại với URL ký mới')
    assert.equal(h.calls.fetch.length, 2, 'không đánh dấu "bị chặn CORS" vì dự phòng chưa từng thành công')
    assert.equal(p.getSnapshot().phase, 'failed')
    assert.equal(p.failureKinds().get('sb:a'), 'network')
  })

  it('đường dự phòng hỏng lần đầu nhưng chạy được ở lần thử lại: thành công', async () => {
    const h = harness({
      fetchImpl: async () => Promise.reject(new TypeError('Failed to fetch')),
      decodeImpl: async (_u, _s, call) => (call === 1 ? Promise.reject(new Error('offline')) : { width: 5, height: 5 }),
    })
    const p = h.make([['a']])
    p.start()
    await flush()
    await advance(500)
    assert.equal(p.get('sb:a')?.route, 'image')
    assert.equal(p.getSnapshot().phase, 'ready')
  })
})

describe('thử lại ảnh lỗi (retryFailed)', () => {
  it('chỉ tải lại ảnh đã lỗi, đếm lại lượt thử và xin URL mới', async () => {
    let failB = true
    const h = harness({ fetchImpl: async (url) => (url.includes('/b') && failB ? statusResponse(500) : okResponse()) })
    const p = h.make([['a', 'b']], { maxRetries: 0 })
    p.start()
    await flush()
    assert.equal(p.getSnapshot().phase, 'failed')
    const fetchBefore = h.calls.fetch.length
    failB = false
    p.retryFailed()
    assert.equal(p.getSnapshot().phase, 'loading')
    await flush()
    assert.equal(h.calls.fetch.length, fetchBefore + 1, 'chỉ ảnh b được tải lại')
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.get('sb:a')?.route, 'blob')
    assert.equal(p.get('sb:b')?.route, 'blob')
    assert.equal(p.failureKinds().size, 0)
  })

  it('không làm gì khi không có ảnh lỗi', async () => {
    const h = harness()
    const p = h.make([['a']])
    p.start()
    await flush()
    const issued = h.calls.issue.length
    p.retryFailed()
    await flush()
    assert.equal(h.calls.issue.length, issued)
  })
})

describe('pickConcurrency', () => {
  it('mặc định 4; mạng yếu/tiết kiệm dữ liệu/máy ít nhân thì ít hơn', () => {
    assert.equal(pickConcurrency({}), 4)
    assert.equal(pickConcurrency({ effectiveType: '4g', hardwareConcurrency: 8 }), 4)
    assert.equal(pickConcurrency({ saveData: true }), 2)
    assert.equal(pickConcurrency({ effectiveType: '2g' }), 2)
    assert.equal(pickConcurrency({ effectiveType: 'slow-2g' }), 2)
    assert.equal(pickConcurrency({ effectiveType: '3g' }), 3)
    assert.equal(pickConcurrency({ hardwareConcurrency: 2 }), 3)
  })
})
