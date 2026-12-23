import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { StoryBlock } from '../../../types/story.ts'
import { buildPreloadPlan } from './preloadPlan.ts'
import {
  StoryImagePreloader,
  type FetchResponseLike,
  type ImageUrlInfo,
  type PreloadDeps,
  type PreloadOptions,
} from './storyImagePreloader.ts'

/**
 * G3.4 — độ bền URL ký: làm mới URL cho đúng ảnh đi đường dự phòng, không vòng lặp với 404/bị từ chối, gộp yêu cầu xin URL, ưu tiên đường dự phòng
 * có thời hạn, phân loại 403 theo bằng chứng, và dispose khi đang làm mới không rò rỉ. Đồng hồ giả (setTimeout + deps.now); không chạm mạng thật.
 */

const flush = async (rounds = 14) => {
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
const planOf = (pages: string[][]) => buildPreloadPlan(pages.map((refs, p) => ({ blocks: refs.map((r, i) => image(`b${p}-${i}`, `sb:${r}`, i)) })))
const okResponse = (): FetchResponseLike => ({
  ok: true,
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? 'image/png' : null) },
  blob: async () => new Blob([new Uint8Array(10)], { type: 'image/png' }),
})
const statusResponse = (status: number): FetchResponseLike => ({ ok: false, status, headers: { get: () => null }, blob: async () => new Blob([]) })

interface HarnessOptions {
  fetchImpl?: (url: string, signal: AbortSignal, call: number) => Promise<FetchResponseLike>
  decodeImpl?: (url: string, signal: AbortSignal, call: number) => Promise<{ width: number; height: number }>
  /** Chạy ngay khi một lượt xin URL bắt đầu (số thứ tự từ 1): dùng để "trôi thời gian" giữa các ảnh. */
  onIssue?: (call: number, refs: readonly string[]) => void | Promise<void>
  issueError?: (call: number) => Error | null
  ttlMs?: number
  /** Có truyền thì dep isOnline/onNetworkChange được cung cấp (mô phỏng tín hiệu trình duyệt). */
  online?: boolean
}

function harness(options: HarnessOptions = {}) {
  const clock = { t: 1_000_000 }
  const calls = { issue: [] as string[][], fetch: [] as string[], decode: [] as string[], created: [] as string[], revoked: [] as string[], signals: [] as AbortSignal[] }
  let version = 0
  let blobId = 0
  const deps: PreloadDeps = {
    async issueUrls(refs) {
      calls.issue.push([...refs])
      await options.onIssue?.(calls.issue.length, refs)
      const error = options.issueError?.(calls.issue.length)
      if (error) throw error
      return new Map<string, ImageUrlInfo | null>(
        refs.map((ref) => [ref, { url: `https://sb.test/${ref.slice(3)}?v=${++version}`, mode: 'fetch' as const, width: 64, height: 48, expiresAt: clock.t + (options.ttlMs ?? 300_000) }]),
      )
    },
    fetchImage(url, signal) {
      calls.fetch.push(url)
      calls.signals.push(signal)
      return options.fetchImpl ? options.fetchImpl(url, signal, calls.fetch.length) : Promise.resolve(okResponse())
    },
    decodeImage(url, signal) {
      calls.decode.push(url)
      return options.decodeImpl ? options.decodeImpl(url, signal, calls.decode.length) : Promise.resolve({ width: 64, height: 48 })
    },
    createObjectURL() {
      const url = `blob:fake/${++blobId}`
      calls.created.push(url)
      return url
    },
    revokeObjectURL: (url) => void calls.revoked.push(url),
    now: () => clock.t,
    random: () => 0.5,
  }
  const net = { online: options.online ?? true }
  const handlers = new Set<(online: boolean) => void>()
  if (options.online !== undefined) {
    deps.isOnline = () => net.online
    deps.onNetworkChange = (listener) => {
      handlers.add(listener)
      return () => void handlers.delete(listener)
    }
  }
  const signal = (online: boolean) => {
    net.online = online
    for (const listener of [...handlers]) listener(online)
  }
  const make = (pages: string[][], opts: PreloadOptions = {}) => new StoryImagePreloader(planOf(pages), deps, { backoffMs: [500, 1500, 4000], ...opts })
  return { clock, calls, make, signal }
}

const corsBlocked = () => Promise.reject(new TypeError('Failed to fetch')) // fetch bị chặn CORS; <img>/Image() vẫn tải được
const refPath = (url: string) => new URL(url).pathname.slice(1)

beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
afterEach(() => mock.timers.reset())

/** Preload xong một truyện bị chặn CORS: mọi ảnh ở đường dự phòng "image" (URL ký giữ trong <img>). */
async function readyViaImageRoute(pages: string[][], options: HarnessOptions = {}) {
  const h = harness({ fetchImpl: corsBlocked, ...options })
  const p = h.make(pages, { concurrency: 1 })
  p.start()
  await flush(30)
  assert.equal(p.getSnapshot().phase, 'ready')
  return { h, p }
}

// ───────────── làm mới URL của ảnh đường dự phòng ─────────────

describe('refreshImage: xin URL mới cho đúng ảnh đi đường dự phòng', () => {
  it('ảnh mount lại với URL cũ bị từ chối: xin URL mới cho ĐÚNG ảnh đó (một lượt, một đường dẫn), cập nhật get(), không tải ảnh khác', async () => {
    const { h, p } = await readyViaImageRoute([['a'], ['b']])
    const old = p.get('sb:a')
    const bBefore = p.get('sb:b')
    assert.equal(old?.route, 'image')
    assert.ok(old?.expiresAt, 'URL ký đi kèm thời điểm hết hạn')
    const issuesBefore = h.calls.issue.length
    const fetchBefore = h.calls.fetch.length
    const decodeBefore = h.calls.decode.length

    const pending = p.refreshImage('sb:a', old!.url)
    await advance(100) // cửa sổ gộp yêu cầu (100 ms)
    const next = await pending

    assert.ok(next)
    assert.notEqual(next.url, old?.url, 'URL mới')
    assert.equal(h.calls.issue.length, issuesBefore + 1)
    assert.deepEqual(h.calls.issue.at(-1), ['sb:a'], 'chỉ xin cho ảnh bị lỗi')
    assert.equal(p.get('sb:a')?.url, next.url, 'get() trả về URL mới')
    assert.equal(p.get('sb:b'), bBefore, 'ảnh khác không bị đụng (cùng đối tượng, cùng URL)')
    assert.equal(h.calls.fetch.length, fetchBefore, 'đang trong thời gian ưu tiên đường dự phòng: không fetch thừa')
    assert.equal(h.calls.decode.length, decodeBefore, 'không tải trước (tránh tải hai lần: <img> sẽ tải)')
  })

  it('hết thời gian ưu tiên mà fetch VẪN bị chặn: làm mới thăm dò fetch đúng một lần rồi giữ URL ký mới (không tải trước)', async () => {
    const { h, p } = await readyViaImageRoute([['a']])
    const old = p.get('sb:a')!
    const fetchBefore = h.calls.fetch.length
    const decodeBefore = h.calls.decode.length
    h.clock.t += 25_000 // quá thời hạn ưu tiên (20 s)
    const refreshed = p.refreshImage('sb:a', old.url)
    await advance(100)
    const next = await refreshed
    assert.equal(next?.route, 'image', 'fetch vẫn bị chặn → giữ URL ký')
    assert.equal(h.calls.fetch.length, fetchBefore + 1, 'đã thăm dò lại fetch đúng một lần')
    assert.equal(h.calls.decode.length, decodeBefore, 'không tải trước bằng Image() (tránh tải hai lần)')
  })

  it('fetch dùng được lúc làm mới: ảnh chuyển sang blob, tải đúng MỘT lần, và blob được thu hồi khi dispose', async () => {
    let blocked = true
    const { h, p } = await readyViaImageRoute([['a']], { fetchImpl: () => (blocked ? corsBlocked() : Promise.resolve(okResponse())) })
    const old = p.get('sb:a')!
    blocked = false
    h.clock.t += 25_000
    const fetchBefore = h.calls.fetch.length
    const refreshed = p.refreshImage('sb:a', old.url)
    await advance(100)
    const next = await refreshed
    assert.equal(next?.route, 'blob')
    assert.equal(h.calls.fetch.length, fetchBefore + 1, 'tải đúng một lần')
    assert.equal(h.calls.created.length, 1)
    assert.equal(p.get('sb:a')?.route, 'blob')
    p.dispose()
    assert.deepEqual(h.calls.revoked, h.calls.created, 'blob do làm mới tạo ra được thu hồi khi dispose')
  })

  it('ảnh đã có blob: URL hợp lệ KHÔNG bị xin URL mới hay tải lại', async () => {
    const h = harness()
    const p = h.make([['a']])
    p.start()
    await flush()
    const loaded = p.get('sb:a')!
    assert.equal(loaded.route, 'blob')
    const before = { issue: h.calls.issue.length, fetch: h.calls.fetch.length, created: h.calls.created.length }
    assert.equal(await p.refreshImage('sb:a', loaded.url), undefined)
    await advance(100)
    assert.deepEqual({ issue: h.calls.issue.length, fetch: h.calls.fetch.length, created: h.calls.created.length }, before)
    assert.equal(p.get('sb:a')?.url, loaded.url, 'blob giữ nguyên')
  })

  it('URL đã được nơi khác làm mới (khối ảnh trùng ở trang khác): trả về bản hiện tại, không xin thêm', async () => {
    const { h, p } = await readyViaImageRoute([['a']])
    const old = p.get('sb:a')!
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    const next = await first
    const issues = h.calls.issue.length
    const again = await p.refreshImage('sb:a', old.url) // khối thứ hai vẫn giữ URL cũ
    assert.equal(again?.url, next?.url)
    assert.equal(h.calls.issue.length, issues, 'không xin thêm')
  })

  it('ảnh không có trong kết quả / chưa bắt đầu / đã dispose → undefined, không gọi gì', async () => {
    const h = harness({ fetchImpl: corsBlocked })
    const p = h.make([['a']])
    assert.equal(await p.refreshImage('sb:a', 'https://sb.test/a'), undefined)
    p.start()
    await flush(30)
    assert.equal(await p.refreshImage('sb:khong-co', 'x'), undefined)
    const old = p.get('sb:a')!
    p.dispose()
    const calls = h.calls.issue.length
    assert.equal(await p.refreshImage('sb:a', old.url), undefined)
    assert.equal(h.calls.issue.length, calls)
  })
})

describe('refreshImage: không vòng lặp với ảnh 404 hoặc bị từ chối', () => {
  it('URL vừa cấp mà <img> vẫn lỗi (còn hạn): KHÔNG xin thêm — lặp 20 lần vẫn đúng một lượt xin', async () => {
    const { h, p } = await readyViaImageRoute([['a']])
    const old = p.get('sb:a')!
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    const fresh = (await first)!
    const issues = h.calls.issue.length
    for (let i = 0; i < 20; i++) assert.equal(await p.refreshImage('sb:a', fresh.url), undefined)
    await advance(60_000 * 3)
    assert.equal(h.calls.issue.length, issues, 'không có lượt xin URL nào nữa dù <img> báo lỗi liên tục')
  })

  it('...cho tới khi URL đó hết hạn THẬT (đồng hồ): khi đó mới được làm mới lại (một đợt mới)', async () => {
    const { h, p } = await readyViaImageRoute([['a']], { ttlMs: 300_000 })
    const old = p.get('sb:a')!
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    const fresh = (await first)!
    assert.equal(await p.refreshImage('sb:a', fresh.url), undefined)
    h.clock.t += 301_000 // URL mới đã quá hạn theo đồng hồ
    const issues = h.calls.issue.length
    const again = p.refreshImage('sb:a', fresh.url)
    await advance(100)
    assert.ok(await again)
    assert.equal(h.calls.issue.length, issues + 1)
  })

  it('ảnh 404 ở kho (fetch): URL mới cũng 404 → đúng MỘT lượt xin, sau đó chặn; mount lại nhiều lần không xin thêm', async () => {
    let mode: 'cors' | '404' = 'cors'
    const { h, p } = await readyViaImageRoute([['a']], { fetchImpl: () => (mode === 'cors' ? corsBlocked() : Promise.resolve(statusResponse(404))) })
    const old = p.get('sb:a')!
    mode = '404'
    h.clock.t += 25_000 // hết thời gian ưu tiên đường dự phòng → làm mới đi đường fetch và thấy 404
    const issues = h.calls.issue.length
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.equal(await first, undefined, 'không có ảnh để hiện')
    assert.equal(h.calls.issue.length, issues + 1)
    for (let i = 0; i < 10; i++) {
      assert.equal(await p.refreshImage('sb:a', old.url), undefined)
      await advance(1000)
    }
    assert.equal(h.calls.issue.length, issues + 1, 'ảnh 404: không xin URL mới lặp lại')
    assert.equal(p.get('sb:a')?.url, old.url, 'giữ nguyên bản cũ (giao diện hiện khung "không tải được")')
  })

  it('lỗi quyền thật (403 cả với URL mới): đúng MỘT lượt xin, rồi chặn tới khi URL mới hết hạn', async () => {
    let mode: 'cors' | '403' = 'cors'
    const { h, p } = await readyViaImageRoute([['a']], { fetchImpl: () => (mode === 'cors' ? corsBlocked() : Promise.resolve(statusResponse(403))) })
    const old = p.get('sb:a')!
    mode = '403'
    h.clock.t += 25_000
    const issues = h.calls.issue.length
    const fetchBefore = h.calls.fetch.length
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.equal(await first, undefined)
    for (let i = 0; i < 10; i++) assert.equal(await p.refreshImage('sb:a', old.url), undefined)
    await advance(120_000)
    assert.equal(h.calls.issue.length, issues + 1, 'không tạo vòng lặp xin URL')
    assert.equal(h.calls.fetch.length, fetchBefore + 1, 'cũng không tải lặp lại')
  })

  it('lỗi tạm thời khi làm mới (xin URL hỏng): chờ 5 giây trước khi cho thử lại (chống dồn dập khi lật trang liên tục)', async () => {
    let failIssue = false
    const { h, p } = await readyViaImageRoute([['a']], { issueError: () => (failIssue ? new Error('network') : null) })
    const old = p.get('sb:a')!
    failIssue = true
    const first = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.equal(await first, undefined)
    const issues = h.calls.issue.length
    assert.equal(await p.refreshImage('sb:a', old.url), undefined, 'đang trong thời gian chờ')
    assert.equal(h.calls.issue.length, issues)
    failIssue = false
    h.clock.t += 5000
    const again = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.ok(await again)
  })
})

describe('refreshImage: gộp yêu cầu, không xin URL trùng lặp', () => {
  it('nhiều ảnh lỗi cùng lúc (một trang mount) → MỘT lượt xin URL cho cả nhóm; mỗi ảnh nhận đúng URL của mình', async () => {
    const { h, p } = await readyViaImageRoute([['a', 'b', 'c']])
    const olds = ['a', 'b', 'c'].map((r) => p.get(`sb:${r}`)!)
    const issuesBefore = h.calls.issue.length
    const results = ['a', 'b', 'c'].map((r, i) => p.refreshImage(`sb:${r}`, olds[i].url))
    await advance(100)
    const next = await Promise.all(results)
    assert.equal(h.calls.issue.length, issuesBefore + 1, 'đúng MỘT lượt xin cho ba ảnh')
    assert.deepEqual(h.calls.issue.at(-1), ['sb:a', 'sb:b', 'sb:c'])
    next.forEach((n, i) => {
      assert.ok(n)
      assert.equal(refPath(n.url), ['a', 'b', 'c'][i], 'mỗi ảnh nhận đúng URL của mình')
      assert.notEqual(n.url, olds[i].url)
    })
  })

  it('cùng một ảnh lỗi ở hai khối (ảnh trùng) → dùng chung một lượt, không xin hai lần', async () => {
    const { h, p } = await readyViaImageRoute([['a']])
    const old = p.get('sb:a')!
    const issuesBefore = h.calls.issue.length
    const one = p.refreshImage('sb:a', old.url)
    const two = p.refreshImage('sb:a', old.url)
    await advance(100)
    const [x, y] = await Promise.all([one, two])
    assert.equal(x?.url, y?.url)
    assert.equal(h.calls.issue.length, issuesBefore + 1)
  })
})

// ───────────── dispose / mất mạng khi đang làm mới ─────────────

describe('dispose khi đang làm mới URL: không rò rỉ blob, hẹn giờ hay yêu cầu', () => {
  it('dispose trong cửa sổ gộp yêu cầu (chưa xin URL): trả lời undefined, không có lượt xin nào, hẹn giờ không còn tác dụng', async () => {
    const { h, p } = await readyViaImageRoute([['a']])
    const old = p.get('sb:a')!
    const issues = h.calls.issue.length
    const pending = p.refreshImage('sb:a', old.url)
    p.dispose()
    assert.equal(await pending, undefined)
    await advance(10 * 60_000)
    assert.equal(h.calls.issue.length, issues, 'không được xin URL sau dispose')
  })

  it('dispose trong lúc đang xin URL (lượt xin treo): bị hủy, undefined, không còn gì chạy', async () => {
    const gate = deferred()
    let hang = false
    const { h, p } = await readyViaImageRoute([['a']], { onIssue: () => (hang ? gate.promise : undefined) })
    const old = p.get('sb:a')!
    hang = true
    const pending = p.refreshImage('sb:a', old.url)
    await advance(100)
    p.dispose()
    assert.equal(await pending, undefined)
    gate.resolve()
    await advance(10 * 60_000)
    assert.equal(h.calls.fetch.length, 1, 'không có fetch nào do làm mới sau dispose (chỉ lần preload đầu)')
  })

  it('dispose trong lúc đang tải ảnh làm mới và blob vừa tạo xong: blob: URL vẫn được thu hồi', async () => {
    let blocked = true
    const decodeGate = deferred<{ width: number; height: number }>()
    let gateDecode = false
    const { h, p } = await readyViaImageRoute([['a']], {
      fetchImpl: () => (blocked ? corsBlocked() : Promise.resolve(okResponse())),
      decodeImpl: () => (gateDecode ? decodeGate.promise : Promise.resolve({ width: 64, height: 48 })),
    })
    const old = p.get('sb:a')!
    blocked = false
    gateDecode = true
    h.clock.t += 25_000
    const pending = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.equal(h.calls.created.length, 1, 'blob đã được tạo, đang chờ decode')
    p.dispose()
    decodeGate.resolve({ width: 64, height: 48 })
    assert.equal(await pending, undefined)
    await flush()
    assert.deepEqual(h.calls.revoked, h.calls.created, 'không rò blob')
    assert.equal(p.get('sb:a'), undefined, 'kết quả của đời cũ bị bỏ')
  })

  it('đang mất mạng (tạm dừng): không xin URL (sẽ hỏng), trả undefined; có mạng lại thì làm mới được', async () => {
    const h = harness({ fetchImpl: corsBlocked, online: true })
    const p = h.make([['a', 'b']], { concurrency: 1 })
    p.start()
    await flush(30)
    assert.equal(p.getSnapshot().phase, 'ready')
    const old = p.get('sb:a')!
    h.signal(false) // trình duyệt báo mất mạng sau khi đã tải xong: engine tạm dừng
    const issues = h.calls.issue.length
    assert.equal(await p.refreshImage('sb:a', old.url), undefined)
    await advance(100)
    assert.equal(h.calls.issue.length, issues, 'không được xin URL khi đang offline')
    h.signal(true)
    const again = p.refreshImage('sb:a', old.url)
    await advance(100)
    assert.ok(await again, 'có mạng lại thì làm mới được')
  })
})

// ───────────── ưu tiên đường dự phòng có thời hạn ─────────────

describe('ưu tiên đường dự phòng (nghi chặn CORS) có thời hạn, không còn vĩnh viễn', () => {
  it('trong thời hạn: các ảnh sau đi thẳng đường dự phòng, KHÔNG fetch thừa (không phá fallback CORS)', async () => {
    const h = harness({ fetchImpl: corsBlocked })
    const p = h.make([['a', 'b', 'c', 'd']], { concurrency: 1 })
    p.start()
    await flush(30)
    assert.equal(h.calls.fetch.length, 1, 'chỉ một lần fetch để phát hiện')
    assert.equal(h.calls.decode.length, 4)
    assert.equal(p.getSnapshot().phase, 'ready')
    for (const r of ['a', 'b', 'c', 'd']) assert.equal(p.get(`sb:${r}`)?.route, 'image')
  })

  it('fetch lỗi THOÁNG QUA rồi hết: sau thời hạn ảnh kế thăm dò lại fetch; chạy được thì các ảnh sau dùng blob ngay', async () => {
    let n = 0
    const h = harness({
      fetchImpl: () => (++n === 1 ? corsBlocked() : Promise.resolve(okResponse())),
      onIssue: (call) => {
        if (call === 2) h.clock.t += 25_000 // trước ảnh thứ hai: đã quá 20 s
      },
    })
    const p = h.make([['a', 'b', 'c', 'd']], { concurrency: 1, urlLookahead: 1 })
    p.start()
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.get('sb:a')?.route, 'image', 'ảnh đầu đi đường dự phòng vì fetch lỗi')
    for (const r of ['b', 'c', 'd']) assert.equal(p.get(`sb:${r}`)?.route, 'blob', `${r}: fetch chạy lại được nên dùng đường chính`)
    assert.equal(h.calls.fetch.length, 4, 'a (lỗi) + b, c, d')
  })

  it('mỗi lần thăm dò mà fetch vẫn bị chặn: thời hạn gấp đôi (20 s → 40 s) — số lần fetch thừa tăng rất chậm', async () => {
    const jumps: Record<number, number> = { 2: 21_000, 3: 30_000, 4: 15_000 } // ms trôi trước mỗi ảnh
    const h = harness({
      fetchImpl: corsBlocked,
      onIssue: (call) => {
        if (jumps[call]) h.clock.t += jumps[call]
      },
    })
    const p = h.make([['a', 'b', 'c', 'd']], { concurrency: 1, urlLookahead: 1 })
    p.start()
    await flush(40)
    assert.equal(p.getSnapshot().phase, 'ready')
    // a: fetch (lỗi) → giữ 20 s. b (+21 s): hết hạn → thăm dò fetch (lỗi) → giữ 40 s. c (+30 s): còn hạn → không fetch.
    // d (+15 s, tổng 45 s > 40 s): thăm dò fetch (lỗi).
    assert.equal(h.calls.fetch.length, 3, 'chỉ a, b, d có fetch; c đi thẳng đường dự phòng')
    for (const r of ['a', 'b', 'c', 'd']) assert.equal(p.get(`sb:${r}`)?.route, 'image')
  })

  it('fetch lỗi MẠNG thật (đường dự phòng cũng hỏng): không bật ưu tiên (không có bằng chứng CORS)', async () => {
    const h = harness({ fetchImpl: corsBlocked, decodeImpl: () => Promise.reject(new Error('net')) })
    const p = h.make([['a', 'b']], { concurrency: 1, maxRetries: 0 })
    p.start()
    await flush(30)
    assert.equal(h.calls.fetch.length, 2, 'mỗi ảnh vẫn tự thử fetch (không có ưu tiên đường dự phòng)')
  })

  it('dispose rồi start lại: trạng thái ưu tiên được xóa (không "nhớ" CORS của lần trước)', async () => {
    const h = harness({ fetchImpl: corsBlocked })
    const p = h.make([['a', 'b']], { concurrency: 1 })
    const un = p.subscribe(() => undefined)
    await flush(30)
    assert.equal(h.calls.fetch.length, 1)
    un()
    const un2 = p.subscribe(() => undefined)
    await flush(30)
    assert.equal(h.calls.fetch.length, 2, 'lần chạy mới phát hiện lại bằng một lần fetch')
    un2()
  })
})

// ───────────── C2: một đợt xác nhận chỉ tính một lần ─────────────

describe('thời hạn ưu tiên đường dự phòng: nhiều ảnh chạy song song không nhân đôi nhiều lần', () => {
  /** Quan sát khoảng ưu tiên còn hiệu lực hay không bằng cách làm mới một ảnh: trong khoảng thì KHÔNG fetch; hết khoảng thì thăm dò fetch. */
  async function probe(p: StoryImagePreloader, h: ReturnType<typeof harness>, ref: string): Promise<boolean> {
    const before = h.calls.fetch.length
    const pending = p.refreshImage(ref, p.get(ref)!.url)
    await advance(100)
    await pending
    return h.calls.fetch.length > before
  }

  for (const concurrency of [4, 8]) {
    it(`concurrency ${concurrency}: các ảnh xác nhận CÙNG đợt đầu chỉ tạo MỘT khoảng 20 s (không phải 40/80/160…)`, async () => {
      const h = harness({ fetchImpl: corsBlocked })
      const p = h.make([['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']], { concurrency })
      p.start()
      await flush(40)
      assert.equal(p.getSnapshot().phase, 'ready')
      assert.equal(h.calls.fetch.length, concurrency, `đợt đầu: mỗi ảnh chạy song song thử fetch một lần (${concurrency}); các ảnh sau đi thẳng đường dự phòng`)
      h.clock.t += 19_000
      assert.equal(await probe(p, h, 'sb:a'), false, 'còn trong khoảng 20 s: không thăm dò')
      h.clock.t += 2_000 // tổng 21 s
      assert.equal(await probe(p, h, 'sb:b'), true, 'hết 20 s: phải thăm dò lại fetch (code cũ giữ tới 160 s)')
    })
  }

  it('thăm dò đồng thời ở chu kỳ kế tiếp (4 ảnh cùng thăm dò, cùng thất bại) chỉ gia hạn MỘT lần: khoảng mới là 40 s', async () => {
    const h = harness({
      fetchImpl: corsBlocked,
      onIssue: (call) => {
        if (call === 5) h.clock.t += 25_000 // bốn ảnh của đợt hai bắt đầu sau khi khoảng 20 s đã hết hạn
      },
    })
    const p = h.make([['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']], { concurrency: 4, urlLookahead: 1 })
    p.start()
    await flush(60)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(h.calls.fetch.length, 8, 'đợt đầu 4 + đợt thăm dò 4 (cùng lúc)')
    h.clock.t += 39_000
    assert.equal(await probe(p, h, 'sb:a'), false, 'còn trong khoảng 40 s của đợt thăm dò (bốn ảnh xác nhận chỉ tính một lần)')
    h.clock.t += 2_000
    assert.equal(await probe(p, h, 'sb:b'), true, 'hết 40 s (code cũ: 40+80+160+300 → vẫn trong khoảng)')
  })

  it('chu kỳ thăm dò kế tiếp mà fetch VẪN bị chặn: thời hạn tăng đúng 20 → 40 → 80 → 160 → 300 s và dừng ở 5 phút', async () => {
    // Mỗi phần tử: số giây trôi TRƯỚC khi ảnh thứ n bắt đầu (cộng dồn từ lần xác nhận gần nhất) → có thăm dò (fetch) hay không.
    const steps: Array<[number, boolean]> = [
      [0, true], //        a: đợt đầu → khoảng 20 s
      [21, true], //       b: hết 20 s → thăm dò, vẫn chặn → khoảng 40 s
      [30, false], //      c: 30 s < 40 s → không thăm dò
      [15, true], //       d: tổng 45 s ≥ 40 s → thăm dò → khoảng 80 s
      [50, false], //      e: 50 s < 80 s
      [31, true], //       f: tổng 81 s ≥ 80 s → thăm dò → khoảng 160 s
      [100, false], //     g: 100 s < 160 s
      [61, true], //       h: tổng 161 s ≥ 160 s → thăm dò → khoảng 300 s
      [299, false], //     i: 299 s < 300 s
      [2, true], //        j: tổng 301 s ≥ 300 s → thăm dò → khoảng vẫn 300 s (chạm trần 5 phút)
      [299, false], //     k: 299 s < 300 s (nếu không có trần thì khoảng đã là 600 s và l sẽ không thăm dò)
      [2, true], //        l: tổng 301 s → thăm dò
    ]
    const jumps = new Map(steps.map(([sec], i) => [i + 1, sec * 1000]))
    const h = harness({
      fetchImpl: corsBlocked,
      onIssue: (call) => {
        h.clock.t += jumps.get(call) ?? 0
      },
    })
    const refs = 'abcdefghijkl'.split('')
    const p = h.make([refs], { concurrency: 1, urlLookahead: 1 })
    p.start()
    await flush(120)
    assert.equal(p.getSnapshot().phase, 'ready')
    const fetched = new Set(h.calls.fetch.map(refPath))
    const expected = new Set(refs.filter((_, i) => steps[i][1]))
    assert.deepEqual([...fetched].sort(), [...expected].sort(), 'ảnh nào thăm dò fetch (đúng chu kỳ 20/40/80/160/300/300 s) và ảnh nào đi thẳng đường dự phòng')
    for (const ref of refs) assert.equal(p.get(`sb:${ref}`)?.route, 'image')
  })

  it('lỗi fetch THOÁNG QUA (một ảnh lỗi trong khi các ảnh song song khác fetch chạy được): KHÔNG bật ưu tiên; các ảnh sau và làm mới dùng đường chính', async () => {
    const gate = deferred<void>()
    let n = 0
    const h = harness({
      fetchImpl: () => {
        n++
        if (n === 1) return gate.promise.then(() => Promise.reject(new TypeError('Failed to fetch'))) // lỗi sau khi các ảnh khác đã xong
        return Promise.resolve(okResponse())
      },
    })
    const p = h.make([['a', 'b', 'c', 'd']], { concurrency: 4 })
    p.start()
    await flush(20)
    assert.equal(p.get('sb:b')?.route, 'blob')
    assert.equal(p.get('sb:c')?.route, 'blob')
    gate.resolve()
    await flush(20)
    assert.equal(p.getSnapshot().phase, 'ready')
    assert.equal(p.get('sb:a')?.route, 'image', 'ảnh lỗi fetch thoáng qua vẫn tải được qua đường dự phòng')
    // Không có khoảng ưu tiên: làm mới ảnh a dùng fetch (blob) ngay, không bị ép đi đường dự phòng.
    const fetchBefore = h.calls.fetch.length
    const refreshed = p.refreshImage('sb:a', p.get('sb:a')!.url)
    await advance(100)
    assert.equal((await refreshed)?.route, 'blob', 'lỗi thoáng qua không ép các ảnh khác dùng đường dự phòng')
    assert.equal(h.calls.fetch.length, fetchBefore + 1)
  })

  it('lỗi fetch ĐƠN LẺ không có ảnh nào khác chạy được: bật ưu tiên đúng 20 s rồi tự hết (không kéo dài)', async () => {
    let n = 0
    const h = harness({ fetchImpl: () => (++n === 1 ? corsBlocked() : Promise.resolve(okResponse())) })
    const p = h.make([['a', 'b']], { concurrency: 1, urlLookahead: 1 })
    p.start()
    await flush(30)
    assert.equal(p.get('sb:a')?.route, 'image')
    assert.equal(p.get('sb:b')?.route, 'image', 'b bắt đầu trong khoảng 20 s: đi đường dự phòng')
    h.clock.t += 19_000
    assert.equal(await probe(p, h, 'sb:a'), false)
    h.clock.t += 2_000
    assert.equal(await probe(p, h, 'sb:b'), true, 'sau 20 s thăm dò lại; fetch chạy được → bỏ ưu tiên')
  })
})

// ───────────── phân loại 403 theo bằng chứng ─────────────

describe('403 từ kho ảnh: hết hạn (thử một URL mới) khác với bị từ chối thật (dừng)', () => {
  it('URL hết hạn lúc đang dùng: đúng MỘT lượt xin URL mới rồi tải được', async () => {
    let n = 0
    const h = harness({ fetchImpl: async () => (++n === 1 ? statusResponse(403) : okResponse()) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.issue.length, 2)
    assert.equal(h.calls.fetch.length, 2)
    assert.equal(p.getSnapshot().phase, 'ready')
  })

  it('URL mới cấp vẫn 403: dừng, kind "rejected", nhóm "denied"; không xin thêm kể cả sau nhiều phút', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(403) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(p.getSnapshot().problem, 'denied')
    assert.equal(p.failureKinds().get('sb:a'), 'rejected')
    await advance(10 * 60_000)
    assert.equal(h.calls.issue.length, 2)
    assert.equal(h.calls.fetch.length, 2)
  })

  it('503 → 403 → 403: bộ đếm "bị từ chối" giữ qua các lần thử; dừng ở lần 403 thứ hai (3 lần fetch)', async () => {
    let n = 0
    const h = harness({ fetchImpl: async () => (++n === 1 ? statusResponse(503) : statusResponse(403)) })
    const p = h.make([['a']])
    p.start()
    await flush()
    await advance(500)
    assert.equal(h.calls.fetch.length, 3)
    assert.equal(p.failureKinds().get('sb:a'), 'rejected')
  })

  it('10 ảnh cùng bị từ chối: tổng 20 lần fetch (2/ảnh), không còn 40; số lượt xin URL bị chặn trên', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(403) })
    const p = h.make([['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']], { concurrency: 4 })
    p.start()
    await flush(60)
    assert.equal(p.getSnapshot().phase, 'failed')
    assert.equal(h.calls.fetch.length, 20)
    assert.ok(h.calls.issue.length <= 12, `số lượt xin URL: ${h.calls.issue.length}`)
    assert.ok([...p.failureKinds().values()].every((k) => k === 'rejected'))
  })

  it('404 KHÔNG bị coi là bị từ chối: không xin URL mới, kind "not_found"', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(404) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.issue.length, 1)
    assert.equal(h.calls.fetch.length, 1)
    assert.equal(p.failureKinds().get('sb:a'), 'not_found')
  })

  it('"Thử lại" sau khi bị từ chối: cho một đợt mới (đếm lại), vẫn chỉ tốn tối đa 2 lần fetch nếu còn bị từ chối', async () => {
    const h = harness({ fetchImpl: async () => statusResponse(403) })
    const p = h.make([['a']])
    p.start()
    await flush()
    assert.equal(h.calls.fetch.length, 2)
    p.retryFailed()
    await flush()
    assert.equal(h.calls.fetch.length, 4, 'đợt mới: URL mới + một URL nữa')
  })
})

// ───────────── an toàn: không lưu, không log URL ký ─────────────

describe('URL ký không bị lưu hay ghi log', () => {
  it('mã nguồn preload và StoryBlock không dùng localStorage/sessionStorage/IndexedDB/Cache API/console', () => {
    const dir = new URL('./', import.meta.url)
    const files = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f))
    files.push('../StoryBlock.tsx')
    assert.ok(files.length >= 6)
    for (const file of files) {
      const text = readFileSync(new URL(file, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
      assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|caches\.|\bconsole\./, `${file} không được lưu/ghi log URL ký`)
    }
  })
})
