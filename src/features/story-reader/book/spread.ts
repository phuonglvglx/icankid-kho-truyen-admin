/**
 * Chế độ hiển thị của sách: MỘT trang (điện thoại) hoặc HAI trang cạnh nhau như sách đang mở (máy tính bảng, máy tính). Hàm thuần, kiểm thử được bằng node:test.
 *
 * Chế độ hai trang dùng đúng cơ chế sẵn có của page-flip (khung rộng gấp đôi một trang, `usePortrait` tắt, `showCover` tắt): các spread là [0,1], [2,3], …;
 * trang lẻ cuối nằm MỘT MÌNH bên trái, bên phải để trống (không có trang giả, không lặp ảnh). `getCurrentPageIndex()` của thư viện luôn là chỉ số CHẴN của trang
 * trái, nên ở chế độ này chỉ số trang hiện tại của Reader luôn được chuẩn hóa về số chẵn (spreadStart).
 */

/** Rộng tối thiểu (px) của khung nhìn để dựng hai trang: mỗi trang còn ≥ 350 px khi khung vừa chạm ngưỡng (iPad dọc 768 → 384 px/trang). */
export const SPREAD_MIN_WIDTH = 700
/** Cao tối thiểu (px): điện thoại nằm ngang (cao ≤ ~430 px) luôn một trang vì hai trang sẽ nhỏ hơn một trang đáng kể. */
export const SPREAD_MIN_HEIGHT = 480

/** Truy vấn media tương ứng (cùng ngưỡng với wantsSpread) để lắng nghe đổi kích thước/xoay màn hình. */
export const SPREAD_MEDIA_QUERY = `(min-width: ${SPREAD_MIN_WIDTH}px) and (min-height: ${SPREAD_MIN_HEIGHT}px)`

/** Khung nhìn (px) đủ lớn để dựng hai trang? Dựa trên KÍCH THƯỚC khung nhìn thật, không dựa vào tên thiết bị hay user-agent. */
export function wantsSpread(viewportWidth: number, viewportHeight: number): boolean {
  return viewportWidth >= SPREAD_MIN_WIDTH && viewportHeight >= SPREAD_MIN_HEIGHT
}

/** Số trang mỗi lần lật. */
export const stepFor = (spread: boolean): 1 | 2 => (spread ? 2 : 1)

/** Trang bắt đầu (bên trái) của spread chứa trang `index`; chế độ một trang giữ nguyên. */
export const spreadStart = (index: number, spread: boolean): number => (spread ? index - (index % 2) : index)

/** Chỉ số trang đầu của spread CUỐI (trang lẻ cuối nằm một mình ở bên trái). */
export const lastStart = (pageCount: number, spread: boolean): number => (spread ? Math.floor(Math.max(pageCount - 1, 0) / 2) * 2 : Math.max(pageCount - 1, 0))

/** Đưa `index` về trang bắt đầu hợp lệ trong [0, lastStart]. */
export function clampStart(index: number, pageCount: number, spread: boolean): number {
  const clamped = Math.min(Math.max(index, 0), lastStart(pageCount, spread))
  return spreadStart(clamped, spread)
}

/** Các chỉ số trang đang hiển thị cùng lúc khi trang bắt đầu là `start`: một trang, hoặc hai trang (chỉ trang trái nếu trang lẻ cuối). */
export function visiblePages(start: number, pageCount: number, spread: boolean): number[] {
  if (pageCount <= 0 || start < 0 || start >= pageCount) return []
  return spread && start + 1 < pageCount ? [start, start + 1] : [start]
}

/**
 * Trang nào được dựng nội dung thật: các trang đang hiển thị ± `radius`. Chế độ hai trang cần thêm trang phải của spread (start + 1) nên cửa sổ rộng ra một trang
 * ở phía sau: khi lật tới, mặt sau của tờ lật là start + 2 và trang lộ ra bên dưới là start + 3 — thiếu nội dung thật thì lúc lật bị nháy trắng.
 */
export function isLiveInSpread(index: number, start: number, spread: boolean, radius: number): boolean {
  return index >= start - radius && index <= start + (spread ? 1 : 0) + radius
}
