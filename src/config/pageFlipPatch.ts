/**
 * Bản vá vòng đời cho `page-flip` 2.0.7 (thư viện bên dưới `react-pageflip`), áp dụng lúc Vite đóng gói/tối ưu phụ thuộc (không sửa node_modules,
 * không thêm dependency). Mã nguồn của thư viện KHÔNG thể tự dọn dẹp:
 *
 *  1. `Render.start()` chạy `requestAnimationFrame(loop)` đệ quy, không lưu id và không có cách dừng → mỗi instance bị gỡ vẫn chạy mãi 60 lần/giây.
 *  2. `UI.destroy()` chỉ gỡ handler khi `useMouseEvents` bật; với `useMouseEvents=false` (BookViewer dùng cử chỉ riêng) listener `window.resize`
 *     (gắn vô điều kiện ở constructor/`setHandlers`) ở lại mãi, giữ cả cây DOM đã tách.
 *  3. `PageFlip.destroy()` không dừng vòng render.
 *  4. Timer 1 ms sau `loadFromHTML`/`loadFromImages` bắn `init` kể cả khi instance đã bị hủy.
 *
 * Bản vá chỉ thêm đường dừng/hủy và guard timer; thuật toán và hiệu ứng lật không đổi. Mỗi vị trí thay thế (anchor) phải khớp ĐÚNG MỘT lần trong
 * mã gốc, nếu không (thiếu, trùng, hoặc cấu trúc thay đổi do nâng version) thì ném lỗi để dev/build THẤT BẠI thay vì âm thầm bỏ qua.
 * Module thuần (không dùng node:*) để biên dịch được cùng cấu hình ứng dụng; vite.config.ts truyền version đọc từ package.json.
 */

/** Phiên bản `page-flip` mà bản vá được viết và kiểm chứng cho. Khác → dừng ngay lúc khởi động Vite. */
export const SUPPORTED_PAGE_FLIP_VERSION = '2.0.7'

/** Dấu hiệu "đã vá" đặt ở đầu mã: chạy vá lần hai trả về y nguyên (idempotent). */
export const PATCH_MARKER = '/*icankid:page-flip-lifecycle@1*/'

export class PageFlipPatchError extends Error {
  constructor(message: string) {
    super(`[page-flip lifecycle patch] ${message}`)
    this.name = 'PageFlipPatchError'
  }
}

export interface PatchEdit {
  /** Tên để báo lỗi. */
  name: string
  /** Đoạn mã gốc (đúng bằng từng ký tự) cần khớp đúng một lần. */
  find: string
  /** Đoạn thay thế. */
  replace: string
}

/** Đoạn dùng chung cho hai bộ nạp (canvas/HTML): không phát `init` nếu instance đã bị hủy. */
const INIT_TIMER_FIND_TAIL = 'this.render.start(),this.pages.show(this.setting.startPage),setTimeout(()=>{this.ui.update(),this.trigger("init"'
const INIT_TIMER_REPLACE_TAIL = 'this.render.start(),this.pages.show(this.setting.startPage),setTimeout(()=>{if(this.destroyed)return;this.ui.update(),this.trigger("init"'

export const PAGE_FLIP_EDITS: readonly PatchEdit[] = [
  {
    // Vòng render: lưu id, có cờ dừng, hủy callback đang chờ; không tự đăng ký lại sau khi đã dừng (kể cả khi dừng ngay trong lúc render).
    name: 'Render.start/stop',
    find: 'start(){this.update();const t=e=>{this.render(e),requestAnimationFrame(t)};requestAnimationFrame(t)}',
    replace:
      'start(){this.update(),this.stopped=!1;const t=e=>{this.stopped||(this.render(e),this.stopped||(this.rafId=requestAnimationFrame(t)))};this.rafId=requestAnimationFrame(t)}' +
      'stop(){this.stopped=!0,void 0!==this.rafId&&(cancelAnimationFrame(this.rafId),this.rafId=void 0)}',
  },
  {
    // UI.destroy: luôn gỡ handler (resize luôn được gắn). removeHandlers dùng đúng hàm của instance này nên không gỡ nhầm instance khác.
    name: 'UI.destroy',
    find: 'destroy(){this.app.getSettings().useMouseEvents&&this.removeHandlers(),this.distElement.remove(),this.wrapper.remove()}',
    replace: 'destroy(){this.removeHandlers(),this.distElement.remove(),this.wrapper.remove()}',
  },
  {
    // PageFlip.destroy: dừng vòng render trước, rồi giải phóng UI/DOM; gọi nhiều lần chỉ làm một lần.
    name: 'PageFlip.destroy',
    find: 'destroy(){this.ui.destroy(),this.block.remove()}',
    replace: 'destroy(){this.destroyed||(this.destroyed=!0,this.render&&this.render.stop(),this.ui&&this.ui.destroy(),this.block.remove())}',
  },
  {
    name: 'loadFromHTML init timer',
    find: `this.ui.getDistElement(),t),this.pages.load(),${INIT_TIMER_FIND_TAIL}`,
    replace: `this.ui.getDistElement(),t),this.pages.load(),${INIT_TIMER_REPLACE_TAIL}`,
  },
  {
    name: 'loadFromImages init timer',
    find: `this.render,t),this.pages.load(),${INIT_TIMER_FIND_TAIL}`,
    replace: `this.render,t),this.pages.load(),${INIT_TIMER_REPLACE_TAIL}`,
  },
]

function countOccurrences(haystack: string, needle: string): number {
  let count = 0
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count++
  return count
}

/**
 * Áp bản vá lên mã nguồn `page-flip` gốc. Đã vá rồi (có PATCH_MARKER) → kiểm tra đủ mọi đoạn thay thế rồi trả về y nguyên.
 * @throws PageFlipPatchError khi một anchor không khớp đúng một lần, hoặc mã đã vá dở dang.
 */
export function patchPageFlip(code: string): string {
  if (code.includes(PATCH_MARKER)) {
    for (const edit of PAGE_FLIP_EDITS) {
      const found = countOccurrences(code, edit.replace)
      if (found !== 1) throw new PageFlipPatchError(`mã đã đánh dấu "đã vá" nhưng đoạn "${edit.name}" có ${found} lần (cần đúng 1)`)
    }
    return code
  }

  let out = code
  for (const edit of PAGE_FLIP_EDITS) {
    const found = countOccurrences(out, edit.find)
    if (found !== 1) {
      throw new PageFlipPatchError(
        `anchor "${edit.name}" khớp ${found} lần (cần đúng 1). Cấu trúc page-flip có thể đã đổi (nâng version?): xem lại bản vá trước khi tiếp tục.`,
      )
    }
    out = out.replace(edit.find, () => edit.replace)
  }
  return PATCH_MARKER + out
}

/** @throws PageFlipPatchError nếu version không đúng bản đã kiểm chứng. */
export function assertPageFlipVersion(version: string | undefined): void {
  if (version !== SUPPORTED_PAGE_FLIP_VERSION) {
    throw new PageFlipPatchError(`bản vá chỉ dành cho page-flip ${SUPPORTED_PAGE_FLIP_VERSION}, đang cài ${version ?? '(không đọc được)'}. Kiểm tra lại bản vá rồi cập nhật SUPPORTED_PAGE_FLIP_VERSION.`)
  }
}

/** Đúng tệp thư viện thật (bản trình duyệt/ESM trong node_modules); bỏ qua mô-đun ảo (`\0…`) do các plugin khác sinh ra. */
export function isPageFlipEntry(id: string): boolean {
  if (id.startsWith('\0')) return false
  const path = id.split('?')[0].replaceAll('\\', '/')
  return /\/node_modules\/page-flip\/dist\/js\/page-flip\.(browser|module)\.js$/.test(path)
}

export interface PageFlipLifecyclePlugin {
  name: string
  enforce: 'pre'
  transform(code: string, id: string): { code: string; map: null } | null
}

/**
 * Plugin dùng chung cho build (`plugins`) và tối ưu phụ thuộc lúc dev (`optimizeDeps.rolldownOptions.plugins`).
 * `enforce: 'pre'`: chạy trước plugin CommonJS để thấy đúng mã UMD gốc.
 */
export function pageFlipLifecyclePlugin({ version }: { version: string | undefined }): PageFlipLifecyclePlugin {
  assertPageFlipVersion(version)
  return {
    name: 'icankid:page-flip-lifecycle',
    enforce: 'pre',
    transform(code, id) {
      if (!isPageFlipEntry(id)) return null
      return { code: patchPageFlip(code), map: null }
    },
  }
}
