import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { StoryBlock } from '../../../types/story.ts'
import { buildPreloadPlan } from './preloadPlan.ts'
import {
  problemOfKinds,
  StoryImagePreloader,
  type FetchResponseLike,
  type ImageUrlInfo,
  type PreloadDeps,
  type PreloadFailureKind,
  type PreloadOptions,
} from './storyImagePreloader.ts'

/**
 * G3.3 — mất mạng: phát hiện nhanh, tạm dừng thay vì thử lại hàng loạt, phục hồi chỉ tải ảnh còn thiếu, phân biệt các nhóm lỗi,
 * không rò rỉ khi dispose. Dùng đồng hồ giả (setTimeout) và các phụ thuộc giả; không chạm mạng thật.
 */

// ───────────── tiện ích ─────────────

const flush = async (rounds = 14) => {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}
const advance = async (ms: number) => {
  mock.timers.tick(ms)
  await flush()
}
const named = (name: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(name), { name }, extra)
const image = (id: string, imageUrl: string, sortOrder = 0): StoryBlock => ({ id, type: 'image', imageUrl, alt: '', sortOrder })
/** `n` trang, mỗi trang một ảnh duy nhất img0…img(n-1). */
const pagesOf = (n: number) => Array.from({ length: n }, (_, i) => [`img${i}`])
const planOf = (pages: string[][]) => buildPreloadPlan(pages.map((refs, p) => ({ blocks: refs.map((r, i) => image(`b${p}-${i}`, `sb:${r}`, i)) })))
const pathOf = (url: string) => new URL(url).pathname.slice(1)

const okResponse = (): FetchResponseLike => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) },
  blob: async () => new Blob([new Uint8Array(10)], { type: 'image/png' }),
})
const statusResponse = (status: number): FetchResponseLike => ({ ok: false, status, headers: { get: () => null }, blob: async () => new Blob([]) })
const failOnAbort = (signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))

interface World {
  /** Mạng thật có hoạt động không (cả fetch, đường dự phòng Image() lẫn Edge Function). */
  down: boolean
  /** Nơi mạng hỏng: 'storage' = fetch/decode hỏng; 'api' = xin URL ký hỏng. */
  downAt: 'storage' | 'api'
  /** Giá trị navigator.onLine. */
  online: boolean
  /** Ghi đè xử lý fetch từng ảnh (ví dụ treo) khi mạng không hỏng. */
  fetchImpl?: (url: string, signal: AbortSignal) => Promise<FetchResponseLike>
  issueError?: () => Error
  /** Ảnh nào là cục bộ/tĩnh (không chắc chắn cần mạng): đi chế độ 'direct' (chỉ decode) và requiresNetwork = false. */
  local?: (ref: string) => boolean
  /** Decode luôn hỏng (ảnh cục bộ/tĩnh không tải được, ví dụ offline). */
  decodeDown?: boolean
  /** Ghi đè decode (ví dụ treo) khi decodeDown không bật. */
  decodeImpl?: (url: string, signal: AbortSignal) => Promise<{ width: number; height: number }>
}

function harness(initial: Partial<World> = {}) {
  const world: World = { down: false, downAt: 'storage', online: true, ...initial }
  const calls = { issue: [] as string[][], fetch: [] as string[], decode: [] as string[], created: [] as string[], revoked: [] as string[], signals: [] as AbortSignal[] }
  const handlers = new Set<(online: boolean) => void>()
  const clock = { t: 1_000_000 }
  let blobId = 0
  let version = 0
  const deps: PreloadDeps = {
    async issueUrls(refs) {
      calls.issue.push([...refs])
      if (world.issueError) throw world.issueError()
      if (world.down && world.downAt === 'api') throw named('StorageError', { cause: new TypeError('Failed to fetch') })
      return new Map<string, ImageUrlInfo | null>(
        refs.map((ref) => [
          ref,
          { url: `https://sb.test/${ref.slice(3)}?v=${++version}`, mode: world.local?.(ref) ? ('direct' as const) : ('fetch' as const), width: 64, height: 48, expiresAt: clock.t + 300_000 },
        ]),
      )
    },
    fetchImage(url, signal) {
      calls.fetch.push(url)
      calls.signals.push(signal)
      if (world.down && world.downAt === 'storage') return Promise.reject(new TypeError('Failed to fetch'))
      return world.fetchImpl ? world.fetchImpl(url, signal) : Promise.resolve(okResponse())
    },
    decodeImage(url, signal) {
      calls.decode.push(url)
      if (world.decodeDown) return Promise.reject(new Error('image error'))
      if (world.decodeImpl) return world.decodeImpl(url, signal)
      if (world.down && world.downAt === 'storage') return Promise.reject(new Error('network'))
      return Promise.resolve({ width: 64, height: 48 })
    },
    createObjectURL() {
      const url = `blob:fake/${++blobId}`
      calls.created.push(url)
      return url
    },
    revokeObjectURL: (url) => void calls.revoked.push(url),
    now: () => clock.t,
    random: () => 0.5,
    isOnline: () => world.online,
    requiresNetwork: (ref) => !(world.local?.(ref) ?? false), // mặc định (không có `local`): mọi ảnh cần mạng
    onNetworkChange(listener) {
      handlers.add(listener)
      return () => void handlers.delete(listener)
    },
  }
  const make = (pages: string[][], opts: PreloadOptions = {}) => new StoryImagePreloader(planOf(pages), deps, { backoffMs: [500, 1500, 4000], ...opts })
  /** Thay đổi tín hiệu của trình duyệt (navigator.onLine + sự kiện online/offline). */
  const signal = (online: boolean) => {
    world.online = online
    for (const listener of [...handlers]) listener(online)
  }
  const allDeps = () => calls.issue.length + calls.fetch.length + calls.decode.length
  const fetchesOf = (ref: string) => calls.fetch.filter((u) => pathOf(u) === ref).length
  return { world, calls, handlers, make, signal, allDeps, fetchesOf }
}

/** Ghi lại mọi phase đã đi qua (qua subscribe, đúng như giao diện). */
function watch(p: StoryImagePreloader) {
  const phases: string[] = [p.getSnapshot().phase]
  const unsubscribe = p.subscribe(() => {
    const phase = p.getSnapshot().phase
    if (phases.at(-1) !== phase) phases.push(phase)
  })
  return { phases, unsubscribe }
}

/** Cho đồng hồ giả chạy tới khi preload không còn ở trạng thái loading (tối đa 120 s giả lập). */
const settleAll = async (p: StoryImagePreloader) => {
  for (let i = 0; i < 120 && p.getSnapshot().phase === 'loading'; i++) await advance(1000)
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

// ───────────── 100 ảnh cùng mất mạng ─────────────

describe('100 ảnh cùng gặp lỗi mạng: phát hiện nhanh, không thử lại riêng lẻ', () => {
  for (const downAt of ['storage', 'api'] as const) {
    it(`mạng hỏng ở ${downAt === 'storage' ? 'kho ảnh' : 'Edge Function xin URL'}: tạm dừng sau vài yêu cầu, không ảnh nào bị tính là lỗi, không tiếp tục thử`, async () => {
      const h = harness({ down: true, downAt })
      const p = h.make(pagesOf(100)) // concurrency 4 (mặc định), offlineAfterFailures 3
      const { phases } = watch(p)
      await flush()
      const snap = p.getSnapshot()
      assert.equal(snap.phase, 'offline')
      assert.equal(snap.problem, 'offline')
      assert.equal(snap.imagesTotal, 100)
      assert.equal(snap.imagesDone, 0)
      assert.equal(snap.imagesFailed, 0, 'ảnh chưa tải được chỉ "chờ", không bị đánh dấu lỗi')
      assert.equal(snap.pagesDone, 0)
      const callsAtDetection = h.allDeps()
      assert.ok(h.calls.fetch.length <= 8, `chỉ vài yêu cầu fetch trước khi dừng (đã có ${h.calls.fetch.length}, không phải 100×4)`)
      assert.ok(h.calls.issue.length <= 4, `chỉ vài lượt xin URL (đã có ${h.calls.issue.length})`)
      await advance(10 * 60_000) // mười phút: không còn gì chạy (không backoff, không vòng thử lại)
      assert.equal(h.allDeps(), callsAtDetection, 'sau khi tạm dừng không được có thêm yêu cầu nào')
      assert.deepEqual(phases, ['loading', 'offline'])
    })
  }

  it('so sánh: số yêu cầu để phát hiện là hằng số nhỏ, không tăng theo số ảnh (20 ảnh so với 150 ảnh)', async () => {
    const counts: number[] = []
    for (const n of [20, 150]) {
      const h = harness({ down: true })
      const p = h.make(pagesOf(n))
      watch(p)
      await flush()
      assert.equal(p.getSnapshot().phase, 'offline')
      counts.push(h.allDeps())
    }
    assert.equal(counts[0], counts[1], `số yêu cầu phải bằng nhau: ${counts}`)
  })

  it('không đủ bằng chứng thì KHÔNG tạm dừng: chỉ 2 ảnh khác nhau hỏng mạng → vẫn thử lại riêng rồi báo lỗi loại "mạng" (hành vi G1)', async () => {
    const h = harness({ down: true })
    const p = h.make(pagesOf(2))
    watch(p)
    await flush()
    assert.notEqual(p.getSnapshot().phase, 'offline')
    await advance(500)
    await advance(1500)
    await advance(4000)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'offline', 'lỗi mạng sau khi hết lượt thử vẫn được báo là vấn đề mạng')
    assert.equal(p.failureKinds().get('sb:img0'), 'network')
  })
})

// ───────────── navigator.onLine ─────────────

describe('navigator.onLine là tín hiệu tham khảo', () => {
  it('offline TRƯỚC khi bắt đầu: không khởi chạy tác vụ nào (không xin URL, không fetch, không decode), phase "offline" ngay', async () => {
    const h = harness({ online: false })
    const p = h.make(pagesOf(50))
    const { phases } = watch(p)
    await flush()
    assert.equal(h.allDeps(), 0, 'không được có phụ thuộc nào bị gọi')
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.equal(p.getSnapshot().problem, 'offline')
    assert.equal(p.getSnapshot().imagesFailed, 0)
    await advance(120_000)
    assert.equal(h.allDeps(), 0)
    assert.deepEqual(phases, ['loading', 'offline'], 'chưa subscribe thì là loading; ngay khi bắt đầu chuyển sang offline, không qua trạng thái nào khác')
  })

  it('có sự kiện "online" → tự phục hồi và tải đủ', async () => {
    const h = harness({ online: false })
    const p = h.make(pagesOf(10))
    const { phases } = watch(p)
    await flush()
    h.signal(true)
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(h.calls.created.length, 10)
    assert.deepEqual(phases, ['loading', 'offline', 'loading', 'ready'])
  })

  it('navigator nói offline SAI (mạng vẫn chạy): "thử lại" ghi đè và tải được (bằng chứng ngược lại), không kẹt ở offline', async () => {
    const h = harness({ online: false })
    const p = h.make(pagesOf(6))
    watch(p)
    await flush()
    assert.equal(p.getSnapshot().phase, 'offline')
    p.retryFailed()
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('navigator vẫn nói offline và mạng THẬT hỏng: "thử lại" chỉ thử vài yêu cầu rồi tạm dừng lại (không vòng lặp)', async () => {
    const h = harness({ online: false, down: true })
    const p = h.make(pagesOf(100))
    watch(p)
    await flush()
    for (let i = 0; i < 5; i++) {
      p.retryFailed()
      await flush()
      assert.equal(p.getSnapshot().phase, 'offline')
    }
    assert.ok(h.calls.fetch.length <= 5 * 4, `mỗi lần thử lại chỉ tốn tối đa ${4} yêu cầu (tổng ${h.calls.fetch.length})`)
  })

  it('"online" KHÔNG phải bằng chứng có mạng: online=true nhưng lỗi mạng ở nhiều ảnh vẫn tạm dừng và báo mất mạng', async () => {
    const h = harness({ online: true, down: true })
    const p = h.make(pagesOf(30))
    watch(p)
    await flush()
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.equal(h.world.online, true)
  })

  it('navigator báo offline nhưng một yêu cầu đang chạy vẫn THÀNH CÔNG → bằng chứng ngược lại: không hiện mất mạng, tải tiếp', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const h = harness({ fetchImpl: () => gate.then(okResponse) })
    const p = h.make(pagesOf(12), { concurrency: 4 })
    const { phases } = watch(p)
    await flush()
    assert.equal(h.calls.fetch.length, 4, 'bốn ảnh đang chạy')
    h.signal(false) // trình duyệt báo offline (sai)
    await advance(1000) // trong thời gian chờ tác vụ đang chạy tự kết thúc
    assert.ok(!phases.includes('offline'), 'chưa được báo mất mạng khi còn tác vụ đang chạy')
    h.world.fetchImpl = undefined
    release() // bốn ảnh đang chạy thành công
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready', 'có ảnh thành công thì phục hồi và tải nốt các ảnh còn lại')
    assert.ok(!phases.includes('offline'), `không được từng báo mất mạng: ${phases}`)
  })
})

// ───────────── C1: ảnh cục bộ/tĩnh khi trình duyệt báo offline ─────────────

describe('navigator báo offline: chỉ tạm dừng khi còn ảnh CHẮC CHẮN cần mạng (ảnh cục bộ/tĩnh vẫn được thử)', () => {
  const allLocal = () => true

  it('toàn ảnh cục bộ/tĩnh + offline lúc bắt đầu: KHÔNG tạm dừng, vẫn preload và sẵn sàng (không giả định tải được: nó thật sự được thử)', async () => {
    const h = harness({ online: false, local: allLocal })
    const p = h.make(pagesOf(6))
    const { phases } = watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(h.calls.decode.length, 6, 'cả sáu ảnh đã được thử tải')
    assert.equal(h.calls.fetch.length, 0, 'ảnh cục bộ không đi qua fetch')
    assert.ok(!phases.includes('offline'), `không được từng báo mất mạng: ${phases}`)
  })

  it('có ảnh Supabase (cần mạng) lẫn ảnh cục bộ + offline lúc bắt đầu: tạm dừng, không gọi gì (hành vi offline giữ nguyên)', async () => {
    const h = harness({ online: false, local: (ref) => ref === 'sb:img0' || ref === 'sb:img1' })
    const p = h.make(pagesOf(6))
    const { phases } = watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.equal(h.allDeps(), 0, 'còn ảnh cần mạng thì không khởi chạy tác vụ nào')
    assert.deepEqual(phases, ['loading', 'offline'])
    h.signal(true)
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready', 'có mạng lại thì tải đủ cả hai loại')
  })

  it('toàn ảnh Supabase (mặc định) + offline lúc bắt đầu: tạm dừng như cũ', async () => {
    const h = harness({ online: false })
    const p = h.make(pagesOf(6))
    watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.equal(h.allDeps(), 0)
  })

  it('toàn ảnh cục bộ + sự kiện "offline" GIỮA lúc tải: KHÔNG tạm dừng, tải nốt và sẵn sàng', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const h = harness({ local: allLocal, decodeImpl: () => gate.then(() => ({ width: 64, height: 48 })) })
    const p = h.make(pagesOf(8), { concurrency: 4 })
    const { phases } = watch(p)
    await flush()
    assert.equal(h.calls.decode.length, 4, 'bốn ảnh đang chạy')
    h.signal(false)
    await advance(5000) // quá thời gian chờ của tạm dừng: nếu đã tạm dừng thì các tác vụ đã bị hủy
    assert.ok(h.calls.decode.length === 4, 'không khởi chạy thêm khi chưa có ảnh nào xong, cũng không hủy')
    release()
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(!phases.includes('offline'), `không được từng báo mất mạng: ${phases}`)
  })

  it('ảnh Supabase đang tải + sự kiện "offline": vẫn tạm dừng (hành vi cũ), kể cả khi có cả ảnh cục bộ', async () => {
    const h = harness({ local: (ref) => ref === 'sb:img0', fetchImpl: (_u, signal) => failOnAbort(signal) })
    const p = h.make(pagesOf(6), { concurrency: 3 })
    watch(p)
    await flush()
    h.signal(false)
    await advance(3000)
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.ok(h.calls.signals.every((s) => s.aborted), 'tác vụ cần mạng bị hủy')
  })

  it('ảnh tĩnh KHÔNG tải được khi trình duyệt báo offline: tính là lỗi MẠNG → tạm dừng sau vài yêu cầu, báo "mất mạng", không báo "hình lỗi"', async () => {
    const h = harness({ online: false, local: allLocal, decodeDown: true })
    const p = h.make(pagesOf(30), { concurrency: 4 })
    const { phases } = watch(p)
    await flush(30)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'offline')
    assert.equal(snap.problem, 'offline')
    assert.equal(snap.imagesFailed, 0, 'không tính là hình lỗi')
    assert.ok(h.calls.decode.length <= 4, `chỉ vài lần thử (đã ${h.calls.decode.length})`)
    const calls = h.allDeps()
    await advance(10 * 60_000)
    assert.equal(h.allDeps(), calls, 'sau khi dừng không còn yêu cầu nào')
    assert.deepEqual(phases, ['loading', 'offline'])
    // có mạng lại → tải được
    h.world.decodeDown = false
    h.signal(true)
    await flush(60)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('ảnh cục bộ hỏng khi trình duyệt báo ONLINE: là ảnh hỏng (nhóm "missing"), không nhầm thành mất mạng', async () => {
    const h = harness({ online: true, local: allLocal, decodeDown: true })
    const p = h.make(pagesOf(6), { concurrency: 4, maxRetries: 0 })
    const { phases } = watch(p)
    await flush(30)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'missing')
    assert.ok(!phases.includes('offline'))
    assert.ok([...p.failureKinds().values()].every((k) => k === 'decode'))
  })

  it('"Thử lại" ở màn mất mạng khi có ảnh cần mạng: vẫn ghi đè cờ offline như cũ', async () => {
    const h = harness({ online: false, local: (ref) => ref === 'sb:img0' })
    const p = h.make(pagesOf(4))
    watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'offline')
    p.retryFailed()
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
  })
})

// ───────────── mất mạng giữa chừng và phục hồi ─────────────

describe('mất mạng giữa lúc preload, rồi có mạng lại', () => {
  it('chỉ tải lại ảnh CHƯA xong: ảnh đã thành công không bị tải lại (kể cả khi mất mạng không kèm sự kiện nào)', async () => {
    const h = harness()
    const p = h.make(pagesOf(20), { concurrency: 2 })
    watch(p)
    // Cho mười ảnh đầu thành công rồi mất mạng.
    h.world.fetchImpl = async (url) => {
      if (Number(pathOf(url).replace('img', '')) >= 10) {
        h.world.down = true
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return okResponse()
    }
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'offline')
    const done = p.getSnapshot().imagesDone
    assert.ok(done >= 10 && done < 20, `đã xong ${done}`)
    assert.equal(p.getSnapshot().imagesFailed, 0)
    const before = new Map(Array.from({ length: 20 }, (_, i) => [`img${i}`, h.fetchesOf(`img${i}`)]))

    h.world.down = false
    h.world.fetchImpl = undefined
    h.signal(true) // mạng trở lại
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
    for (let i = 0; i < 10; i++) assert.equal(h.fetchesOf(`img${i}`), before.get(`img${i}`), `img${i} đã xong, không được tải lại`)
    assert.equal(h.calls.created.length - h.calls.revoked.length, 20, 'đủ 20 blob đang giữ')
  })

  it('sự kiện "offline" khi đang có tác vụ chạy: không khởi chạy tác vụ mới; hết thời gian chờ thì hủy tác vụ đang chạy; online → chạy lại', async () => {
    const h = harness({ fetchImpl: (_url, signal) => failOnAbort(signal) }) // treo tới khi bị hủy
    const p = h.make(pagesOf(30), { concurrency: 4 })
    watch(p)
    await flush()
    assert.equal(h.calls.fetch.length, 4)
    h.signal(false)
    await advance(2999)
    assert.equal(p.getSnapshot().phase, 'loading', 'còn đang chờ tác vụ đang chạy tự kết thúc')
    assert.equal(h.calls.fetch.length, 4, 'không khởi chạy thêm ảnh nào')
    assert.ok(h.calls.signals.every((s) => !s.aborted), 'chưa hủy sớm')
    await advance(1)
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.ok(h.calls.signals.every((s) => s.aborted), 'tác vụ đang chạy đã được hủy')
    assert.equal(p.getSnapshot().imagesFailed, 0, 'bị hủy do mất mạng không phải lỗi ảnh')
    await advance(120_000)
    assert.equal(h.calls.fetch.length, 4)

    h.world.fetchImpl = undefined
    h.signal(true)
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
    for (let i = 0; i < 4; i++) assert.ok(h.fetchesOf(`img${i}`) >= 1)
  })

  it('mạng chập chờn: offline rồi online ngay trong thời gian chờ → KHÔNG hủy tác vụ đang chạy', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const h = harness({ fetchImpl: () => gate.then(okResponse) })
    const p = h.make(pagesOf(8), { concurrency: 4 })
    const { phases } = watch(p)
    await flush()
    h.signal(false)
    await advance(500)
    h.signal(true)
    await advance(5000)
    assert.ok(h.calls.signals.every((s) => !s.aborted), 'không được hủy tác vụ nào')
    release()
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(!phases.includes('offline'))
    for (let i = 0; i < 8; i++) assert.equal(h.fetchesOf(`img${i}`), 1, `img${i} chỉ tải một lần`)
  })

  it('tác vụ đang chờ thử lại (backoff do 503) được ĐỖ khi mất mạng: không thử lại thêm, không tính lỗi, phục hồi thì thử tiếp', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(503) })
    const p = h.make(pagesOf(4), { concurrency: 4 })
    watch(p)
    await flush()
    assert.equal(h.calls.fetch.length, 4, 'bốn lần đầu bị 503, đang chờ 500 ms')
    h.signal(false)
    await flush()
    assert.equal(p.getSnapshot().phase, 'offline')
    await advance(60_000)
    assert.equal(h.calls.fetch.length, 4, 'đang tạm dừng: không có lần thử lại nào')
    assert.equal(p.getSnapshot().imagesFailed, 0)
    h.world.fetchImpl = undefined
    h.signal(true)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('lỗi tạm dừng nhiều lần (mạng chập chờn lặp lại) vẫn có giới hạn: mỗi lần phục hồi tốn tối đa vài yêu cầu', async () => {
    const h = harness({ down: true })
    const p = h.make(pagesOf(100))
    watch(p)
    await flush()
    const first = h.calls.fetch.length
    for (let i = 0; i < 6; i++) {
      h.signal(true)
      await flush()
      assert.equal(p.getSnapshot().phase, 'offline')
    }
    assert.ok(h.calls.fetch.length <= first + 6 * 5, `tổng ${h.calls.fetch.length} sau 6 lần phục hồi giả`)
  })
})

// ───────────── phân biệt các nhóm lỗi ─────────────

describe('lỗi không phải mạng không bị nhầm thành mất mạng', () => {
  it('phiên hết hạn (ChildSessionError khi xin URL): nhóm "session", không thử lại, không tạm dừng', async () => {
    const h = harness({ online: true })
    h.world.issueError = () => named('ChildSessionError')
    const p = h.make(pagesOf(20))
    const { phases } = watch(p)
    await flush()
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'session')
    assert.ok(!phases.includes('offline'))
    assert.ok([...p.failureKinds().values()].every((k) => k === 'session'))
    assert.equal(h.calls.fetch.length, 0)
    const issued = h.calls.issue.length
    await advance(60_000)
    assert.equal(h.calls.issue.length, issued, 'không tự thử lại khi phiên hỏng')
  })

  it('401/403 từ kho ảnh = URL hết hạn: xin URL mới, KHÔNG tính là mất mạng', async () => {
    let n = 0
    const h = harness({ fetchImpl: async () => (++n <= 3 ? statusResponse(403) : okResponse()) })
    const p = h.make(pagesOf(3))
    const { phases } = watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(!phases.includes('offline'))
    assert.ok(h.calls.issue.length >= 2, 'đã xin URL mới')
  })

  it('403 liên tục (cả URL mới cũng bị từ chối): thử đúng một URL mới rồi dừng, nhóm "denied" (không phải mạng, không phải máy chủ bận), không tạm dừng', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(403) })
    const p = h.make(pagesOf(8))
    const { phases } = watch(p)
    await flush(60)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'denied')
    assert.ok(!phases.includes('offline'))
    assert.ok([...p.failureKinds().values()].every((k) => k === 'rejected'))
    assert.equal(h.calls.fetch.length, 16, '8 ảnh × (URL cũ + một URL mới), không còn 4 lần/ảnh')
  })

  it('404 và "không được cấp URL": nhóm "missing", không thử lại, không tạm dừng', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(404) })
    const p = h.make(pagesOf(10))
    const { phases } = watch(p)
    await flush(40)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'missing')
    assert.ok(!phases.includes('offline'))
    assert.equal(h.calls.fetch.length, 10, 'mỗi ảnh đúng một lần (404 không thử lại)')
  })

  it('máy chủ trả 5xx cho cả 10 ảnh: có thử lại hợp lý (4 lần/ảnh, backoff), KHÔNG tạm dừng, cuối cùng nhóm "server"', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(503) })
    const p = h.make(pagesOf(10), { concurrency: 5 })
    const { phases } = watch(p)
    await flush()
    await settleAll(p)
    const snap = p.getSnapshot()
    assert.equal(snap.phase, 'failed')
    assert.equal(snap.problem, 'server')
    assert.ok(!phases.includes('offline'))
    assert.equal(h.calls.fetch.length, 40, '10 ảnh × (1 lần đầu + 3 lần lại)')
  })

  it('5xx thoáng qua: thử lại thành công, không bao giờ hiện mất mạng', async () => {
    let n = 0
    const h = harness({ fetchImpl: async () => (++n <= 6 ? statusResponse(503) : okResponse()) })
    const p = h.make(pagesOf(6), { concurrency: 3 })
    const { phases } = watch(p)
    await flush()
    await advance(500)
    await advance(1500)
    await advance(4000)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.ok(!phases.includes('offline'))
  })

  it('Edge Function trả lỗi máy chủ (StorageError KHÔNG có cause) → "server" và thử lại; có cause (lỗi kết nối) → mạng', async () => {
    const server = harness()
    server.world.issueError = () => named('StorageError') // như childApi khi status ≥ 500
    const a = server.make(pagesOf(10))
    const seenA = watch(a)
    await flush()
    await settleAll(a)
    assert.ok(!seenA.phases.includes('offline'), 'máy chủ bận không phải mất mạng')
    assert.equal(a.getSnapshot().phase, 'failed')
    assert.equal(a.getSnapshot().problem, 'server')

    const lost = harness()
    lost.world.issueError = () => named('StorageError', { cause: new TypeError('Failed to fetch') }) // như childApi khi fetch lỗi
    const b = lost.make(pagesOf(10))
    watch(b)
    await flush()
    assert.equal(b.getSnapshot().phase, 'offline')
  })

  it('problemOfKinds: ưu tiên session > offline > server > missing; rỗng → null', () => {
    const p = (...kinds: PreloadFailureKind[]) => problemOfKinds(kinds)
    assert.equal(p(), null)
    assert.equal(p('not_found', 'http', 'network', 'session'), 'session')
    assert.equal(p('not_found', 'http', 'timeout'), 'offline')
    assert.equal(p('network'), 'offline')
    assert.equal(p('not_found', 'expired'), 'server')
    assert.equal(p('http'), 'server')
    assert.equal(p('rejected'), 'denied')
    assert.equal(p('rejected', 'not_found'), 'denied', 'bị từ chối ưu tiên hơn ảnh thiếu')
    assert.equal(p('rejected', 'http'), 'server', 'máy chủ bận (thoáng qua) ưu tiên hơn bị từ chối')
    for (const kind of ['not_found', 'not_available', 'bad_content', 'too_large', 'decode'] as const) assert.equal(p(kind), 'missing', kind)
  })
})

// ───────────── retry khi có lỗi lẫn lộn ─────────────

describe('thử lại sau khi tạm dừng', () => {
  it('chỉ tải lại ảnh lỗi + ảnh còn chờ; ảnh đã xong và ảnh 404 vẫn đúng như cũ', async () => {
    const h = harness()
    h.world.fetchImpl = async (url) => (pathOf(url) === 'img0' ? statusResponse(404) : okResponse())
    const p = h.make(pagesOf(6), { concurrency: 2 })
    watch(p)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'failed')
    assert.equal(p.getSnapshot().problem, 'missing')
    const fetchesBefore = h.calls.fetch.length
    h.world.fetchImpl = undefined
    p.retryFailed()
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(h.calls.fetch.length, fetchesBefore + 1, 'chỉ ảnh lỗi (img0) được tải lại')
  })
})

// ───────────── dispose / unmount khi đang offline ─────────────

describe('dispose khi đang offline: không rò rỉ tác vụ, hẹn giờ, lắng nghe hay blob', () => {
  it('đang tạm dừng: gỡ lắng nghe sự kiện mạng, thu hồi mọi blob, sau đó online/thời gian trôi không làm gì', async () => {
    const h = harness({ fetchImpl: undefined })
    let n = 0
    h.world.fetchImpl = async () => {
      if (++n > 6) {
        h.world.down = true
        return Promise.reject(new TypeError('Failed to fetch'))
      }
      return okResponse()
    }
    const p = h.make(pagesOf(40), { concurrency: 2 })
    const { unsubscribe } = watch(p)
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.ok(h.calls.created.length >= 1, 'đã giữ vài blob')
    assert.equal(h.handlers.size, 1)

    unsubscribe() // unmount: người đăng ký cuối cùng
    assert.equal(h.handlers.size, 0, 'phải gỡ lắng nghe online/offline')
    assert.deepEqual([...h.calls.revoked].sort(), [...h.calls.created].sort(), 'mọi blob đã thu hồi')
    const calls = h.allDeps()
    h.world.down = false
    h.signal(true)
    await advance(10 * 60_000)
    assert.equal(h.allDeps(), calls, 'sau dispose không được có yêu cầu nào')
    assert.equal(p.getSnapshot().phase, 'loading', 'về trạng thái ban đầu (chưa bắt đầu)')
  })

  it('dispose trong thời gian chờ tác vụ đang chạy: các yêu cầu bị hủy, hẹn giờ không còn tác dụng, không có thêm yêu cầu', async () => {
    const h = harness({ fetchImpl: (_u, signal) => failOnAbort(signal) })
    const p = h.make(pagesOf(30), { concurrency: 4 })
    const { unsubscribe } = watch(p)
    await flush()
    h.signal(false)
    await advance(1000)
    unsubscribe()
    assert.ok(h.calls.signals.every((s) => s.aborted), 'các yêu cầu đang chạy đã bị hủy')
    const calls = h.allDeps()
    await advance(10 * 60_000)
    assert.equal(h.allDeps(), calls)
    assert.equal(h.handlers.size, 0)
    assert.deepEqual([...h.calls.revoked].sort(), [...h.calls.created].sort())
  })

  it('StrictMode: start → dispose → start khi đang offline vẫn đúng (không nhân đôi lắng nghe, không tải)', async () => {
    const h = harness({ online: false })
    const p = h.make(pagesOf(10))
    const first = p.subscribe(() => undefined)
    await flush()
    first()
    assert.equal(h.handlers.size, 0)
    const second = p.subscribe(() => undefined)
    await flush()
    assert.equal(h.handlers.size, 1, 'chỉ một lắng nghe')
    assert.equal(p.getSnapshot().phase, 'offline')
    assert.equal(h.allDeps(), 0)
    h.signal(true)
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    second()
    assert.equal(h.handlers.size, 0)
  })

  it('truyện không có ảnh nào: sẵn sàng ngay, kể cả khi trình duyệt đang offline', async () => {
    const h = harness({ online: false })
    const p = h.make([[], []])
    watch(p)
    await flush()
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(h.allDeps(), 0)
  })
})
