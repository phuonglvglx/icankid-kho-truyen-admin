/**
 * Vòng đời hủy instance thư viện lật sách (thuần, không phụ thuộc React/DOM, kiểm thử được bằng node:test).
 *
 * `react-pageflip` không tự gọi `destroy()` của page-flip khi component bị gỡ, nên BookInstance phải tự gọi. Nhưng React StrictMode (dev) mô phỏng
 * "gỡ rồi gắn lại" ngay trong cùng một lần commit — hủy thư viện ở cleanup sẽ phá instance mà React sắp dùng tiếp. Vì vậy cleanup chỉ HOÃN việc hủy
 * bằng microtask: nếu trước đó effect đã gắn lại thì bỏ qua; nếu thật sự đã gỡ thì hủy đúng một lần.
 *
 * Mỗi instance có bộ điều khiển riêng (đóng kín quanh `dispose` của nó) nên callback của instance cũ không bao giờ chạm vào instance mới.
 */

export interface LifecycleGuard {
  /** Gọi ở thân effect (mỗi lần gắn, kể cả lần gắn lại của StrictMode). */
  mount(): void
  /** Gọi ở cleanup của effect: lên lịch hủy, chỉ thực hiện nếu đến lúc chạy mà vẫn chưa gắn lại. */
  unmount(): void
  /** Đã hủy chưa (chỉ để kiểm thử/quan sát). */
  readonly disposed: boolean
}

/**
 * @param dispose hủy thư viện; được gọi TỐI ĐA MỘT lần.
 * @param defer   cách hoãn (mặc định microtask); chỉ tiêm vào khi kiểm thử.
 */
export function createLifecycleGuard(dispose: () => void, defer: (task: () => void) => void = queueMicrotask): LifecycleGuard {
  let alive = false
  let disposed = false
  /** Tăng mỗi lần mount/unmount: tác vụ hoãn của lần cũ thấy epoch đã đổi thì bỏ qua. */
  let epoch = 0
  return {
    mount() {
      alive = true
      epoch++
    },
    unmount() {
      alive = false
      const mine = ++epoch
      defer(() => {
        if (alive || disposed || mine !== epoch) return
        disposed = true
        dispose()
      })
    },
    get disposed() {
      return disposed
    },
  }
}
