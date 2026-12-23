import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { Script } from 'node:vm'
import {
  PAGE_FLIP_EDITS,
  PATCH_MARKER,
  PageFlipPatchError,
  SUPPORTED_PAGE_FLIP_VERSION,
  assertPageFlipVersion,
  isPageFlipEntry,
  pageFlipLifecyclePlugin,
  patchPageFlip,
} from './pageFlipPatch.ts'

const pkgDir = new URL('../../node_modules/page-flip/', import.meta.url)
const upstream = (file: string): string => readFileSync(new URL(`dist/js/${file}`, pkgDir), 'utf8')
const installedVersion = (): string => JSON.parse(readFileSync(new URL('package.json', pkgDir), 'utf8')).version
const edit = (name: string) => {
  const found = PAGE_FLIP_EDITS.find((e) => e.name === name)
  assert.ok(found, `thiếu edit ${name}`)
  return found
}

describe('phiên bản và nhận diện tệp', () => {
  test('page-flip đang cài đúng phiên bản đã kiểm chứng', () => {
    assert.equal(installedVersion(), SUPPORTED_PAGE_FLIP_VERSION)
    assert.doesNotThrow(() => assertPageFlipVersion(installedVersion()))
  })

  test('phiên bản khác hoặc không đọc được → lỗi rõ ràng', () => {
    assert.throws(() => assertPageFlipVersion('2.0.8'), PageFlipPatchError)
    assert.throws(() => assertPageFlipVersion('2.0.6'), /2\.0\.7/)
    assert.throws(() => assertPageFlipVersion(undefined), /không đọc được/)
    assert.throws(() => pageFlipLifecyclePlugin({ version: '3.0.0' }), PageFlipPatchError)
  })

  test('chỉ nhận đúng tệp thư viện thật (đường dẫn Windows/POSIX, có query), bỏ qua mô-đun ảo và gói khác', () => {
    assert.equal(isPageFlipEntry('C:\\app\\node_modules\\page-flip\\dist\\js\\page-flip.browser.js'), true)
    assert.equal(isPageFlipEntry('/app/node_modules/page-flip/dist/js/page-flip.browser.js?v=123'), true)
    assert.equal(isPageFlipEntry('/app/node_modules/page-flip/dist/js/page-flip.module.js'), true)
    assert.equal(isPageFlipEntry('\0/app/node_modules/page-flip/dist/js/page-flip.browser.js?commonjs-es-import'), false)
    assert.equal(isPageFlipEntry('/app/node_modules/react-pageflip/build/index.es.js'), false)
    assert.equal(isPageFlipEntry('/app/node_modules/other/node_modules/page-flip-x/dist/js/page-flip.browser.js'), false)
    assert.equal(isPageFlipEntry('/app/src/page-flip.browser.js'), false)
  })
})

for (const file of ['page-flip.browser.js', 'page-flip.module.js']) {
  describe(`vá mã gốc ${file}`, () => {
    const original = upstream(file)
    const patched = patchPageFlip(original)

    test('mỗi anchor khớp đúng một lần trong mã gốc và mỗi đoạn thay thế xuất hiện đúng một lần sau khi vá', () => {
      for (const e of PAGE_FLIP_EDITS) {
        assert.equal(original.split(e.find).length - 1, 1, `anchor ${e.name}`)
        assert.equal(patched.split(e.replace).length - 1, 1, `thay thế ${e.name}`)
      }
    })

    test('có dấu "đã vá", vẫn là JavaScript hợp lệ, và có đủ stop/guard/destroy', () => {
      assert.ok(patched.startsWith(PATCH_MARKER))
      // Bản UMD biên dịch được như script; bản ESM (`export`) không chạy được bằng vm.Script nên chỉ kiểm tra bản UMD (bản dùng thật theo package.json).
      if (file.endsWith('browser.js')) assert.doesNotThrow(() => new Script(patched, { filename: file }))
      assert.match(patched, /stop\(\)\{this\.stopped=!0/)
      assert.match(patched, /cancelAnimationFrame\(this\.rafId\)/)
      assert.equal(patched.split('setTimeout(()=>{if(this.destroyed)return;this.ui.update()').length - 1, 2, 'cả hai bộ nạp đều có guard timer init')
      assert.ok(!patched.includes('useMouseEvents&&this.removeHandlers(),this.distElement'), 'UI.destroy không còn điều kiện useMouseEvents')
    })

    test('phần còn lại của thư viện không đổi: bỏ các đoạn thay thế thì còn đúng mã gốc', () => {
      let restored = patched.slice(PATCH_MARKER.length)
      for (const e of PAGE_FLIP_EDITS) restored = restored.replace(e.replace, () => e.find)
      assert.equal(restored, original)
    })

    test('idempotent: vá lần hai trả về y nguyên', () => {
      assert.equal(patchPageFlip(patched), patched)
    })
  })
}

describe('báo lỗi to khi cấu trúc thư viện không như mong đợi', () => {
  const original = upstream('page-flip.browser.js')

  for (const e of PAGE_FLIP_EDITS) {
    test(`thiếu anchor "${e.name}" → lỗi nêu đúng tên`, () => {
      const broken = original.replace(e.find, () => 'x')
      assert.throws(
        () => patchPageFlip(broken),
        (err: unknown) => err instanceof PageFlipPatchError && err.message.includes(e.name) && err.message.includes('0 lần'),
      )
    })

    test(`anchor "${e.name}" xuất hiện hai lần → lỗi nêu đúng tên`, () => {
      const doubled = `${original}\n${e.find}`
      assert.throws(
        () => patchPageFlip(doubled),
        (err: unknown) => err instanceof PageFlipPatchError && err.message.includes(e.name) && err.message.includes('2 lần'),
      )
    })
  }

  test('mã đã đánh dấu "đã vá" nhưng thiếu một đoạn → lỗi, không trả về mã dở dang', () => {
    const patched = patchPageFlip(original)
    const partial = patched.replace(edit('PageFlip.destroy').replace, () => edit('PageFlip.destroy').find)
    assert.throws(() => patchPageFlip(partial), /PageFlip\.destroy/)
  })

  test('mã hoàn toàn khác (ví dụ tệp rỗng) → lỗi, không âm thầm bỏ qua', () => {
    assert.throws(() => patchPageFlip(''), PageFlipPatchError)
    assert.throws(() => patchPageFlip('export default {}'), PageFlipPatchError)
  })
})

describe('plugin Vite', () => {
  test('vá đúng tệp page-flip, bỏ qua mọi tệp khác', () => {
    const plugin = pageFlipLifecyclePlugin({ version: installedVersion() })
    assert.equal(plugin.enforce, 'pre')
    assert.equal(plugin.transform('whatever', '/app/src/main.tsx'), null)
    assert.equal(plugin.transform('whatever', '\0/app/node_modules/page-flip/dist/js/page-flip.browser.js?x'), null)
    const out = plugin.transform(upstream('page-flip.browser.js'), '/app/node_modules/page-flip/dist/js/page-flip.browser.js')
    assert.ok(out && out.code.startsWith(PATCH_MARKER) && out.map === null)
  })

  test('tệp page-flip mà bản vá không khớp → ném lỗi (build/dev thất bại)', () => {
    const plugin = pageFlipLifecyclePlugin({ version: installedVersion() })
    assert.throws(() => plugin.transform('class A {}', '/app/node_modules/page-flip/dist/js/page-flip.browser.js'), PageFlipPatchError)
  })
})

/**
 * Chạy THẬT các đoạn thay thế (không chỉ so chuỗi) với rAF giả: chứng minh stop() dừng hẳn vòng, idempotent, và destroy() chỉ làm một lần.
 */
describe('hành vi của các đoạn thay thế', () => {
  function fakeFrames() {
    let nextId = 1
    const pending = new Map<number, (t: number) => void>()
    return {
      requestAnimationFrame: (cb: (t: number) => void) => {
        const id = nextId++
        pending.set(id, cb)
        return id
      },
      cancelAnimationFrame: (id: number) => void pending.delete(id),
      pending: () => pending.size,
      /** Chạy một nhịp: mọi callback đang chờ (callback mới đăng ký trong nhịp này thuộc nhịp sau). */
      tick: () => {
        const batch = [...pending.entries()]
        pending.clear()
        for (const [, cb] of batch) cb(0)
      },
    }
  }

  function makeRender(frames: ReturnType<typeof fakeFrames>, onRender?: () => void) {
    const body = `class Render { constructor(h){ this.h=h; this.renders=0; this.updates=0 } update(){ this.updates++ } render(){ this.renders++; this.h && this.h() } ${edit('Render.start/stop').replace} }; return Render`
    const factory = new Function('requestAnimationFrame', 'cancelAnimationFrame', body) as (raf: unknown, caf: unknown) => new (h?: () => void) => {
      start(): void
      stop(): void
      renders: number
      updates: number
    }
    return new (factory(frames.requestAnimationFrame, frames.cancelAnimationFrame))(onRender)
  }

  test('start: chạy mỗi nhịp một lần, luôn đúng một callback đang chờ', () => {
    const frames = fakeFrames()
    const render = makeRender(frames)
    render.start()
    assert.equal(frames.pending(), 1)
    frames.tick()
    frames.tick()
    assert.equal(render.renders, 2)
    assert.equal(frames.pending(), 1)
    assert.equal(render.updates, 1)
  })

  test('stop: hủy callback đang chờ, không còn nhịp nào; gọi nhiều lần không lỗi', () => {
    const frames = fakeFrames()
    const render = makeRender(frames)
    render.start()
    frames.tick()
    render.stop()
    assert.equal(frames.pending(), 0)
    frames.tick()
    assert.equal(render.renders, 1)
    assert.doesNotThrow(() => {
      render.stop()
      render.stop()
    })
    assert.equal(frames.pending(), 0)
  })

  test('stop trước nhịp đầu và stop ngay trong lúc render đều không để lại callback', () => {
    const frames = fakeFrames()
    const early = makeRender(frames)
    early.start()
    early.stop()
    assert.equal(frames.pending(), 0)

    // render() gọi stop() của chính nó (mô phỏng sự kiện bắn từ trong vòng render dẫn tới hủy).
    let render: ReturnType<typeof makeRender>
    render = makeRender(frames, () => render.stop())
    render.start()
    frames.tick()
    assert.equal(frames.pending(), 0, 'không tự đăng ký lại sau khi đã dừng giữa chừng')
    assert.equal(render.renders, 1)
  })

  test('start lại sau stop thì chạy lại bình thường (không kẹt cờ dừng)', () => {
    const frames = fakeFrames()
    const render = makeRender(frames)
    render.start()
    render.stop()
    render.start()
    assert.equal(frames.pending(), 1)
    frames.tick()
    assert.equal(render.renders, 1)
  })

  test('PageFlip.destroy: dừng render trước, rồi UI, rồi DOM; chỉ làm một lần dù gọi nhiều lần; không lỗi nếu chưa nạp', () => {
    type Flip = { destroy(): void; render?: { stop(): void }; ui?: { destroy(): void } }
    const calls: string[] = []
    const make = new Function('calls', `class PageFlip { constructor(){ this.block={ remove(){ calls.push('block.remove') } } } ${edit('PageFlip.destroy').replace} }; return PageFlip`) as (c: string[]) => new () => Flip
    const PageFlip = make(calls)
    const flip = new PageFlip()
    flip.render = { stop: () => void calls.push('render.stop') }
    flip.ui = { destroy: () => void calls.push('ui.destroy') }
    flip.destroy()
    flip.destroy()
    assert.deepEqual(calls, ['render.stop', 'ui.destroy', 'block.remove'])

    calls.length = 0
    assert.doesNotThrow(() => new PageFlip().destroy())
    assert.deepEqual(calls, ['block.remove'])
  })

  test('UI.destroy: gỡ handler kể cả khi useMouseEvents=false, rồi gỡ DOM', () => {
    const calls: string[] = []
    const make = new Function('calls', `class UI { constructor(mouse){ this.app={ getSettings(){ return { useMouseEvents: mouse } } }; this.distElement={ remove(){ calls.push('dist') } }; this.wrapper={ remove(){ calls.push('wrapper') } } } removeHandlers(){ calls.push('removeHandlers') } ${edit('UI.destroy').replace} }; return UI`) as (c: string[]) => new (mouse: boolean) => { destroy(): void }
    const UI = make(calls)
    new UI(false).destroy()
    assert.deepEqual(calls, ['removeHandlers', 'dist', 'wrapper'])
    calls.length = 0
    new UI(true).destroy()
    assert.deepEqual(calls, ['removeHandlers', 'dist', 'wrapper'], 'hành vi với useMouseEvents=true không đổi')
  })

  test('timer init: không phát init sau destroy, vẫn phát bình thường khi còn sống', () => {
    for (const name of ['loadFromHTML init timer', 'loadFromImages init timer']) {
      assert.ok(edit(name).replace.includes('setTimeout(()=>{if(this.destroyed)return;this.ui.update(),this.trigger("init"'), name)
    }
    // Thân callback đã vá: `if(this.destroyed)return;this.ui.update(),this.trigger("init",…)`.
    const events: string[] = []
    const callback = new Function('if(this.destroyed)return;this.ui.update(),this.trigger("init",this,{})')
    const ctx = (destroyed: boolean) => ({ destroyed, ui: { update: () => void events.push('update') }, trigger: (name: string) => void events.push(name) })
    callback.call(ctx(true))
    assert.deepEqual(events, [])
    callback.call(ctx(false))
    assert.deepEqual(events, ['update', 'init'])
  })
})
