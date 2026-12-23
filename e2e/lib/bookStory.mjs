// Tiện ích dùng chung của các bộ kiểm thử sách lật (book-aspect, book-flip-ratio): PNG thật tạo trong test, dựng truyện, đo hình học trang đang xem, cử chỉ vuốt.
import { deflateSync } from 'node:zlib'
import { eq, ok } from './harness.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
// ───────────────────────── PNG thật có kích thước tuỳ ý (viền đỏ 6 px, ruột xanh) ─────────────────────────
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
export function makePng(w, h, fill = [60, 120, 220]) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr.set([8, 2, 0, 0, 0], 8) // 8 bit, RGB
  const raw = Buffer.alloc((1 + 3 * w) * h)
  const border = 6
  for (let y = 0; y < h; y++) {
    const row = y * (1 + 3 * w)
    for (let x = 0; x < w; x++) {
      const edge = x < border || y < border || x >= w - border || y >= h - border
      raw.set(edge ? [220, 40, 40] : fill, row + 1 + 3 * x)
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** Dựng truyện từ danh sách trang. Mỗi trang: mảng block; ảnh mô tả bằng { img: [w, h], fill?: [r, g, b], alt? } (tự tạo PNG + đường dẫn riêng). */
export function buildStory(id, pageSpecs, { dbDims } = {}) {
  const images = {}
  let n = 0
  const pages = pageSpecs.map((blocks) =>
    blocks.map((b) => {
      if (typeof b === 'string') return { type: 'text', content: b }
      const path = `uploads/${id}-${n++}.png`
      const [w, h] = b.img
      images[path] = { type: 'image/png', body: makePng(w, h, b.fill), width: dbDims?.[0] ?? w, height: dbDims?.[1] ?? h }
      return { type: 'image', path, alt: b.alt ?? `Ảnh ${n}` }
    }),
  )
  return { id, title: `Truyện ${id}`, pages, images }
}
export const imgs = (count, w, h) => Array.from({ length: count }, () => [{ img: [w, h] }])

/** Đo hình học của TRANG ĐANG XEM (trang ảnh hoặc trang giấy). */
export const measure = (page) =>
  page.evaluate(() => {
    const frame = document.querySelector('.book-frame')
    const f = frame.getBoundingClientRect()
    const pageEl = document.querySelector('.book-page:not([aria-hidden])')
    const scroll = pageEl.querySelector('[data-book-scroll]')
    const img = pageEl.querySelector('img')
    const p = pageEl.getBoundingClientRect()
    const pcs = getComputedStyle(pageEl)
    const scs = getComputedStyle(scroll)
    const r = img?.getBoundingClientRect()
    const ics = img ? getComputedStyle(img) : null
    const inset = 3
    const corners = img
      ? [
          [f.left + inset, f.top + inset],
          [f.right - inset, f.top + inset],
          [f.left + inset, f.bottom - inset],
          [f.right - inset, f.bottom - inset],
        ].filter(([x, y]) => document.elementFromPoint(x, y) === img).length
      : 0
    // Phần diện tích thật sự được vẽ của ảnh (contain) so với hộp <img>: 1 = lấp đầy, nhỏ hơn = có dải trống.
    let fill = null
    if (img && img.naturalWidth > 0) {
      const scale = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight)
      fill = (img.naturalWidth * scale * img.naturalHeight * scale) / (r.width * r.height)
    }
    return {
      kind: pageEl.dataset.bookPageKind,
      vw: window.innerWidth,
      hOverflow: document.documentElement.scrollWidth > window.innerWidth,
      frame: { left: f.left, right: f.right, w: f.width, h: f.height },
      page: { w: p.width, h: p.height, border: pcs.borderTopWidth, radius: pcs.borderTopLeftRadius, bg: pcs.backgroundColor, shadow: pcs.boxShadow },
      scroll: { padding: scs.padding, overflow: scs.overflow, label: scroll.getAttribute('aria-label'), tabIndex: scroll.tabIndex },
      img: img ? { w: r.width, h: r.height, left: r.left - p.left, top: r.top - p.top, natW: img.naturalWidth, natH: img.naturalHeight, fit: ics.objectFit, radius: ics.borderTopLeftRadius, border: ics.borderTopWidth, src: img.currentSrc || img.src, complete: img.complete, fill } : null,
      corners,
    }
  })

/** Ảnh = trang: khung theo tỷ lệ ảnh, ảnh lấp đầy khung, không giấy/viền/bo/padding, contain. */
export async function expectImagePage(page, ratio, { maxBars = 0.02, label }) {
  const m = await measure(page)
  const where = `${label}`
  eq(m.kind, 'image', `${where}: loại trang`)
  ok(Math.abs(m.frame.w / m.frame.h / ratio - 1) < 0.02, `${where}: tỷ lệ khung ${(m.frame.w / m.frame.h).toFixed(3)} ≠ ${ratio.toFixed(3)}`)
  ok(m.frame.left >= -0.5 && m.frame.right <= m.vw + 0.5 && !m.hOverflow, `${where}: khung tràn ngang (${m.frame.left}…${m.frame.right} / ${m.vw})`)
  ok(Math.abs(m.page.w - m.frame.w) <= 1 && Math.abs(m.page.h - m.frame.h) <= 1, `${where}: trang ≠ khung (${m.page.w}x${m.page.h} vs ${m.frame.w}x${m.frame.h})`)
  eq(m.page.border, '0px', `${where}: viền trang`)
  eq(m.page.radius, '0px', `${where}: bo góc trang`)
  eq(m.page.bg, 'rgba(0, 0, 0, 0)', `${where}: nền giấy`)
  eq(m.scroll.padding, '0px', `${where}: padding vùng nội dung`)
  ok(m.img !== null && m.img.complete && m.img.natW > 0, `${where}: ảnh phải tải xong`)
  eq(m.img.fit, 'contain', `${where}: object-fit`)
  ok(Math.abs(m.img.w - m.page.w) <= 1 && Math.abs(m.img.h - m.page.h) <= 1 && Math.abs(m.img.left) <= 1 && Math.abs(m.img.top) <= 1, `${where}: ảnh không phủ kín trang (${JSON.stringify(m.img)})`)
  ok(m.img.fill >= 1 - maxBars, `${where}: dải trống ${(100 * (1 - m.img.fill)).toFixed(1)}% > ${100 * maxBars}%`)
  eq(m.corners, 4, `${where}: bốn góc khung phải là chính ảnh (không có giấy/viền che)`)
  ok(m.img.src.startsWith('blob:'), `${where}: ảnh phải là ảnh đã preload (blob:)`)
  eq(m.scroll.tabIndex, 0, `${where}: vùng trang phải focus được bằng bàn phím`)
  ok(/^Nội dung trang \d+ trên \d+$/.test(m.scroll.label ?? ''), `${where}: aria-label vùng trang: ${m.scroll.label}`)
  return m
}

export const mouseSwipe = async (page, dx) => {
  const b = await page.locator('.book-frame').boundingBox()
  const x0 = b.x + b.width / 2 + (dx < 0 ? 60 : -60)
  const y0 = b.y + b.height / 2
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  for (let i = 1; i <= 6; i++) {
    await page.mouse.move(x0 + (dx * i) / 6, y0)
    await sleep(8)
  }
  await page.mouse.up()
}
export const touchPoint = (cdp, type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) })
export async function touchSwipe(cdp, page, dx) {
  const b = await page.locator('.book-frame').boundingBox()
  const x0 = b.x + b.width / 2 + (dx < 0 ? 40 : -40)
  const y0 = b.y + b.height / 2
  await touchPoint(cdp, 'touchStart', [[x0, y0]])
  for (let i = 1; i <= 8; i++) {
    await touchPoint(cdp, 'touchMove', [[x0 + (dx * i) / 8, y0]])
    await sleep(10)
  }
  await touchPoint(cdp, 'touchEnd', [])
}
