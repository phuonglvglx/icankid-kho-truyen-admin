/** Mã lỗi khi xử lý PDF; `message` là tiếng Việt, hiển thị thẳng cho admin. */
export type PdfErrorCode =
  | 'not-pdf' // không phải PDF (sai loại hoặc không có chữ ký %PDF-)
  | 'too-large' // quá dung lượng
  | 'empty' // tệp rỗng hoặc 0 trang
  | 'too-many-pages' // quá số trang tối đa
  | 'encrypted' // có mật khẩu
  | 'invalid' // hỏng / không đọc được
  | 'cancelled' // admin hủy
  | 'timeout' // quá thời gian xử lý
  | 'engine' // không tải được thư viện PDF.js

export class PdfExtractionError extends Error {
  readonly code: PdfErrorCode
  constructor(code: PdfErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'PdfExtractionError'
    this.code = code
  }
}
