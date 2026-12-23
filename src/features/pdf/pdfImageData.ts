/**
 * Đổi đối tượng ảnh của PDF.js thành điểm ảnh RGBA. Hàm thuần (kiểm thử được không cần trình duyệt).
 * `kind` theo ImageKind của PDF.js: 1 = xám 1 bit/điểm (bit 1 = trắng), 2 = RGB 24 bit, 3 = RGBA 32 bit.
 */
export const IMAGE_KIND = { GRAYSCALE_1BPP: 1, RGB_24BPP: 2, RGBA_32BPP: 3 } as const

export interface PdfRawImage {
  width: number
  height: number
  data?: ArrayLike<number>
  kind?: number
}

export function toRgba(image: PdfRawImage): Uint8ClampedArray | null {
  const { width, height, data, kind } = image
  if (!data || !(width > 0) || !(height > 0)) return null
  const out = new Uint8ClampedArray(width * height * 4)
  if (kind === IMAGE_KIND.RGBA_32BPP) {
    if (data.length < width * height * 4) return null
    for (let i = 0; i < out.length; i++) out[i] = data[i]
    return out
  }
  if (kind === IMAGE_KIND.RGB_24BPP) {
    if (data.length < width * height * 3) return null
    for (let p = 0, s = 0, d = 0; p < width * height; p++, s += 3, d += 4) {
      out[d] = data[s]
      out[d + 1] = data[s + 1]
      out[d + 2] = data[s + 2]
      out[d + 3] = 255
    }
    return out
  }
  if (kind === IMAGE_KIND.GRAYSCALE_1BPP) {
    const rowBytes = (width + 7) >> 3
    if (data.length < rowBytes * height) return null
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1
        const d = (y * width + x) * 4
        out[d] = out[d + 1] = out[d + 2] = bit ? 255 : 0
        out[d + 3] = 255
      }
    }
    return out
  }
  return null
}
