import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import type { Plugin } from 'vite'

/**
 * Phục vụ tài nguyên của PDF.js (phông chuẩn, CMap, wasm, ICC) CÙNG NGUỒN tại "/pdfjs/…", lấy thẳng từ node_modules/pdfjs-dist (đúng phiên bản đã cài,
 * không chép vào kho mã). Dev: middleware; build: phát thành tệp trong dist/pdfjs/ (Cloudflare Pages phục vụ tệp tĩnh trước quy tắc SPA "/* → /index.html").
 * Chỉ các thư mục trong danh sách trắng; từ chối mọi đường dẫn thoát ra ngoài (".."), tệp LICENSE không được phát.
 */

export const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'] as const

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.icc': 'application/vnd.iccprofile',
}
export const contentTypeOf = (file: string): string => CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'

const isServable = (name: string) => !name.toUpperCase().startsWith('LICENSE')

/** Mọi tệp tài nguyên phục vụ được, dạng "thư_mục/tên" (dấu gạch chéo xuôi). */
export function listPdfjsAssets(pdfjsRoot: string): string[] {
  const out: string[] = []
  for (const dir of PDFJS_ASSET_DIRS) {
    const full = join(pdfjsRoot, dir)
    if (!existsSync(full)) continue
    for (const name of readdirSync(full).sort()) {
      if (isServable(name) && statSync(join(full, name)).isFile()) out.push(`${dir}/${name}`)
    }
  }
  return out
}

/** Đổi đường dẫn yêu cầu (sau "/pdfjs/") thành tệp thật, hoặc null nếu không hợp lệ/không nằm trong danh sách trắng. */
export function resolvePdfjsAsset(pdfjsRoot: string, requestPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(requestPath.split('?')[0].split('#')[0])
  } catch {
    return null
  }
  const parts = decoded.split('/').filter((p) => p !== '')
  if (parts.length !== 2 || parts.some((p) => p === '.' || p === '..' || p.includes('\\') || p.includes('\0'))) return null
  const [dir, name] = parts
  if (!(PDFJS_ASSET_DIRS as readonly string[]).includes(dir) || !isServable(name)) return null
  const file = resolve(pdfjsRoot, dir, name)
  if (!file.startsWith(resolve(pdfjsRoot, dir) + sep)) return null
  return existsSync(file) && statSync(file).isFile() ? file : null
}

export function pdfjsAssetsPlugin(options: { pdfjsRoot: string }): Plugin {
  const { pdfjsRoot } = options
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = resolvePdfjsAsset(pdfjsRoot, req.url ?? '')
        if (!file) return next()
        res.setHeader('Content-Type', contentTypeOf(file))
        res.setHeader('Cache-Control', 'public, max-age=3600')
        createReadStream(file).pipe(res)
      })
    },
    generateBundle() {
      for (const asset of listPdfjsAssets(pdfjsRoot)) {
        this.emitFile({ type: 'asset', fileName: `pdfjs/${asset}`, source: readFileSync(join(pdfjsRoot, asset)) })
      }
    },
  }
}
