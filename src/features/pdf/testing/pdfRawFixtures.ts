/**
 * Bộ dựng PDF THÔ cho kiểm thử (KHÔNG dùng trong ứng dụng): cho phép viết từng đối tượng PDF để tạo các trường hợp mà `pdfFixtures.ts` không
 * dựng được — chữ vector, mặt nạ ảnh (stencil), ảnh trong suốt (SMask), annotation, chữ in chồng, chữ ẩn/trắng. Tất cả được tạo TRONG BỘ NHỚ,
 * không có tệp PDF nào trong kho mã.
 *
 * Trang mẫu 600×800 pt. Hệ tọa độ PDF (gốc DƯỚI-TRÁI). Ảnh nền ("photo") đặt tại x 100–500, y 400–700 (tức hàng điểm ảnh 100–400 khi nhìn từ trên xuống).
 */

const enc = new TextEncoder()
const bytesOf = (s: string) => enc.encode(s)

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Đối tượng luồng: `/Length` được tính tự động. */
export function pdfStream(dict: string, data: Uint8Array | string): Uint8Array {
  const body = typeof data === 'string' ? bytesOf(data) : data
  return concat(bytesOf(`<< ${dict} /Length ${body.length} >>\nstream\n`), body, bytesOf('\nendstream'))
}

/** Ghép các đối tượng (mã số → nội dung) thành một tệp PDF hợp lệ; đối tượng 1 phải là Catalog. */
export function buildRawPdf(objects: Record<number, string | Uint8Array>): Uint8Array {
  const ids = Object.keys(objects).map(Number).sort((a, b) => a - b)
  const parts: Uint8Array[] = [bytesOf('%PDF-1.7\n')]
  let length = parts[0].length
  const offsets: Record<number, number> = {}
  for (const id of ids) {
    offsets[id] = length
    const body = objects[id]
    const chunk = concat(bytesOf(`${id} 0 obj\n`), typeof body === 'string' ? bytesOf(body) : body, bytesOf('\nendobj\n'))
    parts.push(chunk)
    length += chunk.length
  }
  const max = ids[ids.length - 1]
  let xref = `xref\n0 ${max + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= max; i++) {
    xref += offsets[i] !== undefined ? `${String(offsets[i]).padStart(10, '0')} 00000 n \n` : '0000000000 65535 f \n'
  }
  parts.push(bytesOf(`${xref}trailer\n<< /Size ${max + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`))
  return concat(...parts)
}

const solidRgb = (width: number, height: number, color: [number, number, number]): Uint8Array => {
  const data = new Uint8Array(width * height * 3)
  for (let i = 0; i < width * height; i++) data.set(color, i * 3)
  return data
}

/** Màu của ảnh nền ("tranh") trong các trang mẫu. */
export const PHOTO_COLOR: [number, number, number] = [20, 40, 200]
/** Màu chữ đỏ sẫm của lớp phủ trong suốt (c3b). */
export const OVERLAY_RED: [number, number, number] = [150, 0, 0]

export interface FidelityOptions {
  /** Thêm một annotation FreeText (nền đỏ, chữ đen) vào trang. */
  annotation?: boolean
  /** Thêm một ô biểu mẫu (widget Tx đã điền) có hình hiển thị giống annotation trên (nền đỏ, chữ đen). */
  widget?: boolean
}

/**
 * Một trang 600×800 với bộ tài nguyên dùng chung: ảnh nền xanh (`/Im1`), lớp phủ trong suốt trắng (`/OvW`) và đỏ sẫm (`/OvR`) cùng SMask
 * (`/Ov*`), mặt nạ ảnh 1 bit (`/Mk`), dải ảnh chữ ngang (`/Ban`) và phông Helvetica (`/F1`). `content` là luồng nội dung của trang.
 */
export function fidelityPdf(content: string, options: FidelityOptions = {}): Uint8Array {
  const photo = pdfStream('/Type /XObject /Subtype /Image /Width 100 /Height 100 /ColorSpace /DeviceRGB /BitsPerComponent 8', solidRgb(100, 100, PHOTO_COLOR))
  const alpha = new Uint8Array(64 * 64)
  for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) alpha[y * 64 + x] = 255
  const smask = pdfStream('/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 8', alpha)
  const overlay = (color: [number, number, number]) =>
    pdfStream('/Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 7 0 R', solidRgb(64, 64, color))
  const mask = pdfStream('/Type /XObject /Subtype /Image /Width 8 /Height 8 /ImageMask true /BitsPerComponent 1', new Uint8Array(8))
  const banner = pdfStream('/Type /XObject /Subtype /Image /Width 600 /Height 36 /ColorSpace /DeviceRGB /BitsPerComponent 8', solidRgb(600, 36, [60, 60, 60]))
  const appearance = pdfStream(
    '/Type /XObject /Subtype /Form /BBox [0 0 300 40] /Resources << /Font << /F1 4 0 R >> >>',
    '1 0 0 rg 0 0 300 40 re f 0 0 0 rg BT /F1 18 Tf 10 12 Td (ANNOTATION WORDS) Tj ET',
  )
  return buildRawPdf({
    1: `<< /Type /Catalog /Pages 2 0 R ${options.widget ? '/AcroForm << /Fields [14 0 R] /DA (/Helv 0 Tf 0 g) >>' : ''} >>`,
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 9 0 R /Resources << /Font << /F1 4 0 R >> /XObject << /Im1 5 0 R /OvW 6 0 R /OvR 12 0 R /Mk 8 0 R /Ban 13 0 R >> >> ${options.annotation ? '/Annots [10 0 R]' : options.widget ? '/Annots [14 0 R]' : ''} >>`,
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: photo,
    6: overlay([255, 255, 255]),
    7: smask,
    8: mask,
    9: pdfStream('', content),
    10: '<< /Type /Annot /Subtype /FreeText /Rect [100 300 400 340] /Contents (ANNOTATION WORDS) /DA (/Helv 18 Tf 0 g) /F 4 /AP << /N 11 0 R >> >>',
    11: appearance,
    12: overlay(OVERLAY_RED),
    13: banner,
    14: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (field1) /V (FORM VALUE) /Rect [100 300 400 340] /F 4 /DA (/Helv 18 Tf 0 g) /AP << /N 11 0 R >> >>',
  })
}

const CAPTION = 'BT /F1 14 Tf 50 750 Td (Caption of the picture.) Tj ET '
const PHOTO = 'q 400 0 0 300 100 400 cm /Im1 Do Q '
const WHITE_H = '1 1 1 rg 150 500 20 100 re f 210 500 20 100 re f 150 540 80 20 re f'

export interface FidelityCase {
  /** Luồng nội dung của trang. */
  content: string
  annotation?: boolean
  widget?: boolean
  /** Điểm kiểm tra (điểm ảnh khi nhìn trang 600×800 từ trên xuống, gốc trên-trái). */
  probe: [number, number]
  /** Màu MẮT THẤY tại điểm kiểm tra khi mở PDF gốc. */
  expected: [number, number, number]
  /** Mô tả ngắn. */
  label: string
}

/** Các trường hợp mất chữ đã tái hiện: c1–c5. Mỗi trường hợp có một điểm mà MẮT THẤY một màu khác với ảnh nền xanh. */
export const FIDELITY_CASES: Record<string, FidelityCase> = {
  c1_vector_white_on_photo: {
    content: CAPTION + PHOTO + WHITE_H,
    probe: [160, 250],
    expected: [255, 255, 255],
    label: 'chữ vector trắng trên ảnh',
  },
  c2_stencil_mask_on_photo: {
    content: `${CAPTION}${PHOTO}1 1 1 rg q 100 0 0 100 150 500 cm /Mk Do Q`,
    probe: [200, 250],
    expected: [255, 255, 255],
    label: 'chữ dạng mặt nạ ảnh (stencil) trắng trên ảnh',
  },
  c3_transparent_overlay_white: {
    content: `${CAPTION}${PHOTO}q 200 0 0 200 200 450 cm /OvW Do Q`,
    probe: [300, 250],
    expected: [255, 255, 255],
    label: 'lớp phủ PNG trong suốt, chữ trắng, đè lên ảnh',
  },
  c3b_transparent_overlay_red: {
    content: `${CAPTION}${PHOTO}q 200 0 0 200 200 450 cm /OvR Do Q`,
    probe: [300, 250],
    expected: OVERLAY_RED,
    label: 'lớp phủ trong suốt, chữ đỏ sẫm, đè lên ảnh',
  },
  c4_freetext_annotation: {
    content: CAPTION + PHOTO,
    annotation: true,
    probe: [380, 480],
    expected: [255, 0, 0],
    label: 'annotation FreeText hiển thị trên trang',
  },
  c6_form_field_widget: {
    content: CAPTION + PHOTO,
    widget: true,
    probe: [380, 480],
    expected: [255, 0, 0],
    label: 'ô biểu mẫu (widget) đã điền, hiển thị trên trang',
  },
  c5_few_characters_page: {
    content: `BT /F1 14 Tf 50 750 Td (Hi) Tj ET ${PHOTO}${WHITE_H}`,
    probe: [160, 250],
    expected: [255, 255, 255],
    label: 'trang chỉ có 2 ký tự (dưới ngưỡng 5) cùng nội dung hình như c1',
  },
}

/** Dựng PDF của một trường hợp c1–c5. */
export const buildFidelityCase = (name: keyof typeof FIDELITY_CASES): Uint8Array => {
  const c = FIDELITY_CASES[name]
  return fidelityPdf(c.content, { annotation: c.annotation, widget: c.widget })
}

const text = (x: number, y: number, s: string, prefix = '') => `BT ${prefix} /F1 14 Tf ${x} ${y} Td (${s}) Tj ET `

/** e1: cùng một dòng được in chồng (giả in đậm) lệch 0,3 pt; sau đó một dòng khác. */
export const overprintedTextPdf = (): Uint8Array =>
  fidelityPdf(text(50, 700, 'Hello brave little rabbit.') + text(50.3, 700, 'Hello brave little rabbit.') + text(50, 650, 'The rabbit hops home.'))

/** e1b: hai dòng GIỐNG HỆT nhau nhưng ở hai vị trí khác nhau (điệp khúc thật) — phải giữ cả hai. */
export const repeatedLinesPdf = (): Uint8Array => fidelityPdf(text(50, 700, 'La la la, sing along.') + text(50, 650, 'La la la, sing along.'))

/** e2: chữ ẩn (render mode 3, kiểu lớp OCR) và chữ trắng trên nền trắng. */
export const hiddenAndWhiteTextPdf = (): Uint8Array =>
  fidelityPdf(text(50, 700, 'Visible sentence on the page.') + text(50, 650, 'Hidden OCR words here.', '3 Tr') + '1 1 1 rg ' + text(50, 600, 'White words on white.'))

/** Chỉ có chữ trắng trên nền trắng: có lớp văn bản nhưng ảnh render gần như trắng. */
export const whiteOnWhitePdf = (): Uint8Array => fidelityPdf('1 1 1 rg ' + text(50, 700, 'White words on white page.'))

/** Trang không có chữ và không vẽ gì (trang trắng thật). */
export const blankPdf = (): Uint8Array => fidelityPdf('')

/** Cỡ chữ (pt) của các dòng thử độ rõ trong `richPagePdf`; dòng thứ i nằm ở y = RICH_PAGE_FIRST_LINE_Y − 40·i (gốc dưới-trái) trên trang A4. */
export const RICH_PAGE_TEXT_SIZES: readonly number[] = [5, 6, 7, 8, 10, 12, 16]
export const RICH_PAGE_FIRST_LINE_Y = 300

/**
 * Trang A4 (595×842) kiểu truyện tranh nặng: một tranh nhiễu ngẫu nhiên phủ toàn bề ngang ở phần trên (điểm ảnh gần 1:1 với ảnh trang 1600 px, khó
 * nén nên ảnh trang nặng khoảng vài MB) và các dòng chữ đen nhỏ dần (5–16 pt) trên nền trắng ở phần dưới. Dùng để đo dung lượng và độ rõ của chữ nhỏ
 * sau toàn bộ quy trình lưu.
 */
export function richPagePdf(): Uint8Array {
  const width = 1131
  const height = 992
  const noise = new Uint8Array(width * height * 3)
  let seed = 12345
  for (let i = 0; i < noise.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    noise[i] = (seed >> 16) & 0xff
  }
  let content = 'q 595 0 0 522 0 320 cm /Pic Do Q BT '
  RICH_PAGE_TEXT_SIZES.forEach((size, i) => {
    content += `/F1 ${size} Tf 1 0 0 1 50 ${RICH_PAGE_FIRST_LINE_Y - i * 40} Tm (The quick brown fox jumps over the lazy dog 0123456789 - ${size}pt) Tj `
  })
  content += 'ET'
  return buildRawPdf({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R /Resources << /Font << /F1 4 0 R >> /XObject << /Pic 5 0 R >> >> >>',
    4: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    5: pdfStream(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8`, noise),
    6: pdfStream('', content),
  })
}
