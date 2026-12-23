import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import { pageFlipLifecyclePlugin } from './src/config/pageFlipPatch.ts'
import { pdfjsAssetsPlugin } from './src/config/pdfjsAssetsPlugin.ts'
import { findSecretLeaks } from './src/config/publicEnvGuard.ts'

// Bản vá vòng đời cho page-flip (xem src/config/pageFlipPatch.ts). Sai phiên bản → dừng ngay lúc nạp cấu hình (cả dev lẫn build).
const pageFlipVersion: string | undefined = JSON.parse(readFileSync(new URL('./node_modules/page-flip/package.json', import.meta.url), 'utf8')).version
const pageFlipLifecycle = pageFlipLifecyclePlugin({ version: pageFlipVersion })
// Tài nguyên PDF.js (phông chuẩn, CMap, wasm, ICC) phục vụ cùng nguồn tại /pdfjs/ (xem src/config/pdfjsAssetsPlugin.ts).
const pdfjsAssets = pdfjsAssetsPlugin({ pdfjsRoot: fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url)) })

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // Cổng an toàn: KHÔNG build nếu có thông tin bí mật nằm trong biến VITE_* (sẽ bị đóng gói vào trình duyệt).
  if (command === 'build') {
    const leaks = findSecretLeaks(loadEnv(mode, process.cwd(), 'VITE_'))
    if (leaks.length > 0) {
      throw new Error(`Dừng build vì có thể lộ bí mật ra frontend:\n- ${leaks.join('\n- ')}`)
    }
  }

  const rawBase = process.env.VITE_BASE_PATH?.trim() || '/'
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

  return {
    base,
    // Bản vá phải có ở CẢ HAI luồng: `plugins` (vite build) và `optimizeDeps.rolldownOptions.plugins` (dev: thư viện được đóng gói sẵn
    // trước khi trình duyệt tải, plugin thường không chạy ở đó).
    plugins: [pageFlipLifecycle, pdfjsAssets, react(), tailwindcss()],
    optimizeDeps: {
      rolldownOptions: { plugins: [pageFlipLifecycle] },
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
