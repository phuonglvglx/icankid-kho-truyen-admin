// Vite trả về URL của tệp worker đã đóng gói (cùng nguồn gốc). Khai báo riêng vì TypeScript không khớp được ký hiệu `?url` cho tệp .mjs của gói này.
declare module 'pdfjs-dist/build/pdf.worker.min.mjs?url' {
  const url: string
  export default url
}
