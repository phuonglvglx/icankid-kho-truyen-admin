import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { frameKey, nextLibCommand, planFrame, type LibCommandInput } from './bookFlow.ts'

const cmd = (over: Partial<LibCommandInput>) => nextLibCommand({ from: 3, target: 4, pageCount: 8, libState: 'read', reducedMotion: false, ...over })

describe('nextLibCommand — chế độ hai trang (step = 2)', () => {
  const two = (over: Partial<LibCommandInput>) => cmd({ from: 2, target: 4, pageCount: 8, step: 2, ...over })
  it('lật cả spread: ±2 là flipNext/flipPrev', () => {
    assert.equal(two({ target: 4 }), 'flipNext')
    assert.equal(two({ target: 0 }), 'flipPrev')
    assert.equal(two({ target: 4, libState: 'flipping' }), 'flipNext')
  })
  it('±1 không còn là một lần lật (chỉ số trang trái luôn chẵn): đã nghỉ thì turnToPage, đang lật thì chờ', () => {
    assert.equal(two({ target: 3 }), 'turnToPage')
    assert.equal(two({ target: 3, libState: 'flipping' }), 'wait')
  })
  it('trang lẻ cuối (7 trang): spread cuối là trang 6 đứng một mình, lật tới/lui bằng ±2; không vượt quá', () => {
    assert.equal(two({ from: 4, target: 6, pageCount: 7 }), 'flipNext')
    assert.equal(two({ from: 6, target: 4, pageCount: 7 }), 'flipPrev')
    assert.equal(two({ from: 6, target: 8, pageCount: 7 }), 'none')
  })
})

describe('nextLibCommand', () => {
  it('lật từng trang bằng flipNext/flipPrev', () => {
    assert.equal(cmd({ target: 4 }), 'flipNext')
    assert.equal(cmd({ target: 2 }), 'flipPrev')
  })
  it('lật từng trang vẫn được khi thư viện đang lật (xếp hàng, bấm nhanh không mất lượt)', () => {
    assert.equal(cmd({ target: 4, libState: 'flipping' }), 'flipNext')
    assert.equal(cmd({ target: 2, libState: 'flipping' }), 'flipPrev')
    assert.equal(cmd({ target: 4, libState: 'fold_corner' }), 'flipNext')
  })
  it('nhảy xa: turnToPage khi đã nghỉ; đang lật thì CHỜ (không bao giờ turnToPage giữa hiệu ứng)', () => {
    assert.equal(cmd({ from: 0, target: 5 }), 'turnToPage')
    assert.equal(cmd({ from: 0, target: 5, libState: 'flipping' }), 'wait')
    assert.equal(cmd({ from: 5, target: 0, libState: 'user_fold' }), 'wait')
  })
  it('giảm chuyển động: luôn tức thì khi đã nghỉ, kể cả ±1; chưa nghỉ thì chờ', () => {
    assert.equal(cmd({ target: 4, reducedMotion: true }), 'turnToPage')
    assert.equal(cmd({ target: 4, reducedMotion: true, libState: 'flipping' }), 'wait')
  })
  it('không có việc gì: trùng trang hiện tại, hoặc trang đích ngoài giới hạn / không nguyên', () => {
    assert.equal(cmd({ target: 3 }), 'none')
    assert.equal(cmd({ from: 7, target: 8 }), 'none')
    assert.equal(cmd({ from: 0, target: -1 }), 'none')
    assert.equal(cmd({ target: 3.5 }), 'none')
    assert.equal(cmd({ target: Number.NaN }), 'none')
  })
  it('không bao giờ lật vượt trang cuối/đầu dù ra lệnh liên tục', () => {
    for (let from = 0; from < 8; from++) {
      for (let target = -2; target < 11; target++) {
        const c = cmd({ from, target })
        if (c === 'flipNext') assert.ok(from + 1 <= 7, `flipNext từ ${from}`)
        if (c === 'flipPrev') assert.ok(from - 1 >= 0, `flipPrev từ ${from}`)
        if (target < 0 || target > 7) assert.equal(c, 'none')
      }
    }
  })
})

describe('planFrame (chế độ pre)', () => {
  const base = { activeRatio: 9 / 16, wantRatio: 16 / 9, canSwitch: true, restPage: 2 as number | null }
  it('trang đích cùng khung (≤ 3%) → không đổi, không giữ lệnh', () => {
    const p = planFrame({ ...base, wantRatio: (9 / 16) * 1.02 })
    assert.deepEqual(p, { mismatch: false, hold: false, build: null })
  })
  it('trang đích khác khung + khung cũ đang nghỉ → giữ lệnh và dựng khung mới TẠI trang đang hiển thị', () => {
    const p = planFrame(base)
    assert.deepEqual(p, { mismatch: true, hold: true, build: { ratio: 16 / 9, startPage: 2 } })
  })
  it('khung cũ chưa nghỉ (đang lật) → giữ lệnh nhưng chưa dựng', () => {
    const p = planFrame({ ...base, restPage: null })
    assert.deepEqual(p, { mismatch: true, hold: true, build: null })
  })
  it('không dựng được một trong hai khung → KHÔNG giữ lệnh (không thể treo điều hướng)', () => {
    assert.deepEqual(planFrame({ ...base, canSwitch: false }), { mismatch: false, hold: false, build: null })
  })
  it('sau hoán đổi (đang hiển thị = tỷ lệ đích) không còn kế hoạch nào → không vòng lặp remount', () => {
    const swapped = planFrame({ ...base, activeRatio: base.wantRatio })
    assert.deepEqual(swapped, { mismatch: false, hold: false, build: null })
  })
  it('đi và về giữa hai tỷ lệ luôn hội tụ về không-kế-hoạch', () => {
    let active = 9 / 16
    for (const want of [16 / 9, 9 / 16, 16 / 9, 16 / 9, 9 / 16]) {
      const p = planFrame({ activeRatio: active, wantRatio: want, canSwitch: true, restPage: 0 })
      if (p.build) active = p.build.ratio
      assert.equal(planFrame({ activeRatio: active, wantRatio: want, canSwitch: true, restPage: 0 }).hold, false)
    }
  })
})

describe('frameKey', () => {
  it('đổi theo tỷ lệ, cỡ, thế hệ và trang bắt đầu', () => {
    const k = frameKey(16 / 9, 640, 360, 1, 's2')
    assert.notEqual(k, frameKey(9 / 16, 640, 360, 1, 's2'))
    assert.notEqual(k, frameKey(16 / 9, 641, 360, 1, 's2'))
    assert.notEqual(k, frameKey(16 / 9, 640, 360, 2, 's2'))
    assert.notEqual(k, frameKey(16 / 9, 640, 360, 1, 's3'))
    assert.equal(k, frameKey(16 / 9, 640, 360, 1, 's2'))
    assert.notEqual(k, frameKey(16 / 9, 640, 360, 1, 's2', true)) // đổi chế độ hai trang cũng dựng lại
    assert.equal(frameKey(16 / 9, 640, 360, 1, 's2', true), frameKey(16 / 9, 640, 360, 1, 's2', true))
  })
})
