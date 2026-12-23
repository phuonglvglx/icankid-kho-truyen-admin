import type { PdfjsAssetUrls } from './pdfjsSource.ts'

/**
 * Địa chỉ tài nguyên của PDF.js, phục vụ CÙNG NGUỒN với ứng dụng (không dùng CDN): phông chuẩn không nhúng (Foxit/Liberation), CMap của phông CID,
 * bộ giải mã wasm cho ảnh JPEG 2000 / JBIG2 / màu ICC. Thiếu các tài nguyên này, chữ dùng phông không nhúng hay ảnh quét JPX/JBIG2 có thể bị
 * vẽ sai hoặc mất NGAY TRONG ẢNH TRANG. Tệp thật được cấp bởi plugin `pdfjsAssets` của vite.config.ts (dev: middleware, build: chép vào dist/pdfjs/).
 * Các URL phải kết thúc bằng "/" (yêu cầu của PDF.js).
 */
export function pdfjsAssetUrls(base?: string): Required<PdfjsAssetUrls> {
  const env = (import.meta as { env?: { BASE_URL?: string } }).env
  const raw = base ?? env?.BASE_URL ?? '/'
  const root = raw.endsWith('/') ? raw : `${raw}/`
  return {
    cMapUrl: `${root}pdfjs/cmaps/`,
    standardFontDataUrl: `${root}pdfjs/standard_fonts/`,
    wasmUrl: `${root}pdfjs/wasm/`,
    iccUrl: `${root}pdfjs/iccs/`,
  }
}
