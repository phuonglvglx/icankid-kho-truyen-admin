/**
 * Bộ dựng PDF nhỏ cho kiểm thử (KHÔNG dùng trong ứng dụng). Sinh PDF hợp lệ tối thiểu: chữ Helvetica (chỉ ASCII),
 * ảnh RGB không nén, hình tô màu (nội dung vẽ không có chữ). Tọa độ nhận vào theo gốc TRÊN-TRÁI như phần còn lại của mã.
 */

export interface FixtureText {
  x: number
  /** Đường cơ sở, tính từ MÉP TRÊN trang. */
  y: number
  text: string
  size?: number
}

export interface FixtureImage {
  x: number
  /** Mép TRÊN của ảnh, tính từ mép trên trang. */
  y: number
  width: number
  height: number
  /** Kích thước điểm ảnh; dữ liệu là một dải màu. */
  pixelWidth?: number
  pixelHeight?: number
  color?: [number, number, number]
}

export interface FixturePage {
  width?: number
  height?: number
  texts?: FixtureText[]
  images?: FixtureImage[]
  /** Tô một hình chữ nhật (nội dung vẽ nhưng KHÔNG có chữ). */
  rect?: { x: number; y: number; width: number; height: number; color?: [number, number, number] }
}

const enc = new TextEncoder()
const escapeText = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
const num = (n: number) => Number(n.toFixed(3)).toString()

export function buildPdf(pages: FixturePage[]): Uint8Array {
  const parts: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (data: Uint8Array | string) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data
    parts.push(bytes)
    length += bytes.length
  }
  const object = (id: number, body: Uint8Array | string) => {
    offsets[id] = length
    push(`${id} 0 obj\n`)
    push(body)
    push('\nendobj\n')
  }
  const stream = (dict: string, data: Uint8Array): Uint8Array => {
    const head = enc.encode(`<< ${dict} /Length ${data.length} >>\nstream\n`)
    const tail = enc.encode('\nendstream')
    const out = new Uint8Array(head.length + data.length + tail.length)
    out.set(head, 0)
    out.set(data, head.length)
    out.set(tail, head.length + data.length)
    return out
  }

  // đánh số: 1 catalog, 2 pages, 3 font, rồi mỗi trang: page, content, ảnh…
  const ids: Array<{ page: number; content: number; images: number[] }> = []
  let next = 4
  for (const p of pages) {
    const page = next++
    const content = next++
    const images = (p.images ?? []).map(() => next++)
    ids.push({ page, content, images })
  }
  const total = next

  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, `<< /Type /Pages /Kids [${ids.map((i) => `${i.page} 0 R`).join(' ')}] /Count ${pages.length} >>`)
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')

  pages.forEach((p, index) => {
    const { page, content, images } = ids[index]
    const w = p.width ?? 600
    const h = p.height ?? 800
    const ops: string[] = []
    if (p.rect) {
      const [r, g, b] = p.rect.color ?? [0.2, 0.4, 0.8]
      ops.push(`q ${num(r)} ${num(g)} ${num(b)} rg ${num(p.rect.x)} ${num(h - p.rect.y - p.rect.height)} ${num(p.rect.width)} ${num(p.rect.height)} re f Q`)
    }
    ;(p.images ?? []).forEach((img, i) => {
      ops.push(`q ${num(img.width)} 0 0 ${num(img.height)} ${num(img.x)} ${num(h - img.y - img.height)} cm /Im${i + 1} Do Q`)
    })
    for (const t of p.texts ?? []) {
      ops.push(`BT /F1 ${num(t.size ?? 12)} Tf ${num(t.x)} ${num(h - t.y)} Td (${escapeText(t.text)}) Tj ET`)
    }
    const xobjects = images.length ? ` /XObject << ${images.map((id, i) => `/Im${i + 1} ${id} 0 R`).join(' ')} >>` : ''
    object(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${content} 0 R /Resources << /Font << /F1 3 0 R >>${xobjects} >> >>`)
    object(content, stream('', enc.encode(ops.join('\n'))))
    ;(p.images ?? []).forEach((img, i) => {
      const pw = img.pixelWidth ?? 64
      const ph = img.pixelHeight ?? 64
      const [r, g, b] = img.color ?? [200, 60, 60]
      const data = new Uint8Array(pw * ph * 3)
      for (let y = 0; y < ph; y++) {
        for (let x = 0; x < pw; x++) {
          const o = (y * pw + x) * 3
          data[o] = Math.round((r * (x + 1)) / pw)
          data[o + 1] = Math.round((g * (y + 1)) / ph)
          data[o + 2] = b
        }
      }
      object(images[i], stream(`/Type /XObject /Subtype /Image /Width ${pw} /Height ${ph} /ColorSpace /DeviceRGB /BitsPerComponent 8`, data))
    })
  })

  const xrefAt = length
  push(`xref\n0 ${total}\n0000000000 65535 f \n`)
  for (let id = 1; id < total; id++) push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
