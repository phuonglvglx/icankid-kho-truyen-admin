// PDF mẫu cho kiểm thử trình duyệt, sinh bằng bộ dựng của lõi PDF (src/features/pdf/testing/pdfFixtures.ts).
import { buildPdf } from '../../src/features/pdf/testing/pdfFixtures.ts'

const text = (y, t, x = 50) => ({ x, y, text: t })
const image = (over = {}) => ({ x: 100, y: 220, width: 300, height: 250, pixelWidth: 600, pixelHeight: 500, ...over })

export const fixtures = {
  /** 3 trang có chữ, 2 hình nhúng (trang 1 và 3). */
  story: () =>
    buildPdf([
      { texts: [text(100, 'Tho con di tim ban trong khu rung xanh.'), text(116, 'Tho gap gau nau o ben suoi.'), text(560, 'Het trang mot.')], images: [image({ color: [220, 80, 60] })] },
      { texts: [text(100, 'Gau moi tho an mat ong ngot.'), text(116, 'Hai ban cung vui ve.')] },
      { texts: [text(100, 'Chieu ve, tho chao gau.')], images: [image({ color: [60, 120, 220], y: 150 })] },
    ]),
  /** Toàn trang quét: chỉ có hình tô màu, không có lớp chữ. */
  scan: () => buildPdf([{ rect: { x: 0, y: 0, width: 600, height: 800, color: [0.3, 0.6, 0.3] } }, { rect: { x: 0, y: 0, width: 600, height: 800, color: [0.8, 0.5, 0.1] } }]),
  /** Trang chữ, trang quét, trang trắng. */
  mixed: () =>
    buildPdf([
      { texts: [text(100, 'Trang mot co chu ro rang de doc.')] },
      { rect: { x: 40, y: 40, width: 520, height: 700, color: [0.9, 0.2, 0.2] } },
      {},
    ]),
  tooManyPages: () => buildPdf(Array.from({ length: 61 }, (_, i) => ({ texts: [text(100, `Trang so ${i + 1} co chu.`)] }))),
  sixtyPages: () => buildPdf(Array.from({ length: 60 }, (_, i) => ({ texts: [text(100, `Trang so ${i + 1} co chu.`)] }))),
  /** Có chữ ký %PDF- nhưng cấu trúc hỏng. */
  corrupt: () => new TextEncoder().encode('%PDF-1.4\nrác không phải cấu trúc PDF\n%%EOF'),
  /** Đuôi .pdf nhưng nội dung là văn bản thường. */
  notPdf: () => new TextEncoder().encode('đây chỉ là văn bản, không phải PDF'),
  /** Quá 20 MB (có chữ ký PDF ở đầu). */
  oversize: () => {
    const bytes = new Uint8Array(21 * 1024 * 1024)
    bytes.set(new TextEncoder().encode('%PDF-1.4\n'))
    return bytes
  },
}

export const asFile = (name, bytes, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(bytes) })
