// Chạy lần lượt các bộ kiểm thử trình duyệt; mỗi bộ tự khởi động và dừng máy chủ dev riêng (cổng 5181–5196; riêng book-lifecycle còn dựng một bản production tạm rồi chạy preview).
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const suites = ['local.e2e.mjs', 'supabase.e2e.mjs', 'pdf-core.e2e.mjs', 'pdf-fidelity.e2e.mjs', 'preload.e2e.mjs', 'book.e2e.mjs', 'book-aspect.e2e.mjs', 'book-flip-ratio.e2e.mjs', 'book-lifecycle.e2e.mjs', 'reader-layout.e2e.mjs', 'reader-a11y.e2e.mjs', 'reader-speech.e2e.mjs', 'reader-image-text.e2e.mjs', 'preload-network.e2e.mjs', 'preload-urls.e2e.mjs', 'admin-group-codes.e2e.mjs']
const failed = []
for (const suite of suites) {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL(suite, import.meta.url))], { stdio: 'inherit' })
  if (result.status !== 0) failed.push(suite)
}
console.log(failed.length === 0 ? `\nTất cả ${suites.length} bộ kiểm thử trình duyệt ĐẠT.` : `\nBộ kiểm thử LỖI: ${failed.join(', ')}`)
process.exit(failed.length === 0 ? 0 : 1)
