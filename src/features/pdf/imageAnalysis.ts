/** Phân tích điểm ảnh thuần túy (RGBA, 4 byte/điểm). Dùng cho nhận diện trang trắng và ảnh lặp lại. */

/**
 * Gần như trắng hoàn toàn: ≥ 99,5% điểm lấy mẫu có mọi kênh ≥ 245 (hoặc trong suốt). `maxNonBlankRatio` hạ được ngưỡng (trang có vài chữ nhỏ
 * chỉ chiếm một phần rất nhỏ điểm ảnh; dùng ngưỡng chặt hơn để không coi nhầm trang đó là trắng).
 */
export function isMostlyBlank(rgba: ArrayLike<number>, maxSamples = 20000, maxNonBlankRatio = 0.005): boolean {
  const pixels = Math.floor(rgba.length / 4)
  if (pixels === 0) return true
  const step = Math.max(1, Math.floor(pixels / maxSamples))
  let samples = 0
  let nonBlank = 0
  for (let p = 0; p < pixels; p += step) {
    const i = p * 4
    samples++
    const transparent = rgba[i + 3] < 16
    if (!transparent && (rgba[i] < 245 || rgba[i + 1] < 245 || rgba[i + 2] < 245)) nonBlank++
  }
  return nonBlank / samples < maxNonBlankRatio
}

/**
 * Dấu vân tay thô của ảnh: lưới 8×8 ô, mỗi ô lấy trung bình ba kênh R, G, B (lượng tử hóa 16 mức) = 192 chữ số hex, kèm tỷ lệ
 * khung hình. Hai bản của CÙNG một ảnh ở độ phân giải khác nhau chỉ lệch vài đơn vị do làm tròn; ảnh khác nhau lệch nhiều
 * (có cả màu, nên hai ảnh cùng bố cục sáng-tối nhưng khác màu vẫn phân biệt được). Không dùng cho bảo mật.
 */
export function fingerprintPixels(rgba: ArrayLike<number>, width: number, height: number): string {
  const grid = 8
  const cells = grid * grid
  const sums = new Float64Array(cells * 3)
  const counts = new Uint32Array(cells)
  const stepX = Math.max(1, Math.floor(width / 64))
  const stepY = Math.max(1, Math.floor(height / 64))
  for (let y = 0; y < height; y += stepY) {
    for (let x = 0; x < width; x += stepX) {
      const i = (y * width + x) * 4
      const cell = Math.min(grid - 1, Math.floor((y / height) * grid)) * grid + Math.min(grid - 1, Math.floor((x / width) * grid))
      sums[cell * 3] += rgba[i]
      sums[cell * 3 + 1] += rgba[i + 1]
      sums[cell * 3 + 2] += rgba[i + 2]
      counts[cell]++
    }
  }
  let hex = ''
  for (let c = 0; c < cells; c++) {
    for (let k = 0; k < 3; k++) hex += Math.min(15, Math.floor((counts[c] ? sums[c * 3 + k] / counts[c] : 0) / 16)).toString(16)
  }
  return `${(width / height).toFixed(2)}:${hex}`
}

/**
 * Khoảng cách giữa hai dấu vân tay: tỷ lệ khung hình khác quá 3% → vô cùng; ngược lại tổng chênh lệch các chữ số (0–2880).
 * Cùng một ảnh ở độ phân giải khác nhau chỉ lệch vài đơn vị do làm tròn; ảnh khác nhau lệch hàng chục đến hàng trăm.
 */
export function fingerprintDistance(a: string, b: string): number {
  if (a === b) return 0
  const [ratioA, cellsA] = a.split(':')
  const [ratioB, cellsB] = b.split(':')
  if (!cellsA || !cellsB || cellsA.length !== cellsB.length) return Number.POSITIVE_INFINITY
  const ra = Number(ratioA)
  const rb = Number(ratioB)
  if (!(ra > 0) || !(rb > 0) || Math.abs(ra - rb) / Math.max(ra, rb) > 0.03) return Number.POSITIVE_INFINITY
  let total = 0
  for (let i = 0; i < cellsA.length; i++) total += Math.abs(parseInt(cellsA[i], 16) - parseInt(cellsB[i], 16))
  return total
}

/** Hai ảnh được coi là cùng một ảnh nếu khoảng cách ≤ ngưỡng này (trung bình ≤ 0,125 mức mỗi chữ số trong 192 chữ số). Cố ý chặt: loại nhầm ảnh thật tệ hơn bỏ sót logo. */
export const SAME_IMAGE_DISTANCE = 24
