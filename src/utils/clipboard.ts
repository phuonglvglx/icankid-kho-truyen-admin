/** Môi trường sao chép (tiêm được để kiểm thử). */
export interface ClipboardEnv {
  clipboard?: { writeText(text: string): Promise<void> } | null
  /** Dự phòng khi Clipboard API không có/bị chặn (trang không an toàn, trình duyệt cũ): chọn văn bản trong ô tạm rồi execCommand('copy'). */
  legacyCopy?: (text: string) => boolean
}

function browserLegacyCopy(text: string): boolean {
  if (typeof document === 'undefined') return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
  }
}

/** Sao chép văn bản vào clipboard. Trả true nếu THỰC SỰ đã chép (Clipboard API, rồi đường dự phòng); false nếu cả hai đều thất bại. Không ném lỗi, không ghi log. */
export async function copyText(text: string, env: ClipboardEnv = { clipboard: typeof navigator === 'undefined' ? null : navigator.clipboard, legacyCopy: browserLegacyCopy }): Promise<boolean> {
  if (env.clipboard) {
    try {
      await env.clipboard.writeText(text)
      return true
    } catch {
      // bị chặn (quyền/ngữ cảnh không an toàn): thử đường dự phòng
    }
  }
  try {
    return env.legacyCopy ? env.legacyCopy(text) : false
  } catch {
    return false
  }
}
