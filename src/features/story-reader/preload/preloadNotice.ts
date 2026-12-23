import type { PreloadProblem } from './storyImagePreloader.ts'

/**
 * Nội dung màn hình chờ khi preload gặp vấn đề: ngắn gọn, dễ hiểu với bé và phụ huynh. Hàm thuần.
 * KHÔNG bao giờ đưa vào đây thông tin kỹ thuật (mã lỗi HTTP, URL, token, tên máy chủ): chỉ dùng nhãn vấn đề + số trang/hình.
 */
export interface PreloadNotice {
  emoji: string
  title: string
  body: string
  /** Nhãn nút thử lại; null = không có nút thử lại (không có ích). */
  retryLabel: string | null
  /** Có nút "Nhập lại mã" (phiên hết hạn). */
  relogin: boolean
}

export interface PreloadNoticeInput {
  /** Số trang chưa tải xong. */
  remainingPages: number
  /** Số hình đã lỗi (sau khi hết lượt thử). */
  failedImages: number
}

const RETRY_IMAGES = 'Thử tải lại các hình lỗi'

export function preloadNotice(problem: PreloadProblem | null, { remainingPages, failedImages }: PreloadNoticeInput): PreloadNotice {
  switch (problem) {
    case 'offline':
      return {
        emoji: '📶',
        title: 'Chưa có mạng',
        body: 'Bé kiểm tra Wi-Fi hoặc 4G rồi bấm Thử lại nhé. Nếu mạng vừa có lại, truyện sẽ tự tải tiếp.',
        retryLabel: 'Thử lại',
        relogin: false,
      }
    case 'session':
      return {
        emoji: '🔑',
        title: 'Phiên đọc đã hết hạn',
        body: 'Bé nhập lại mã truy cập để vào đọc tiếp nhé.',
        retryLabel: null,
        relogin: true,
      }
    case 'server':
      return {
        emoji: '🙈',
        title: 'Chưa tải đủ hình cho truyện',
        body: `Máy chủ đang bận nên còn ${remainingPages} trang chưa tải xong. Bé chờ một chút rồi thử lại nhé!`,
        retryLabel: RETRY_IMAGES,
        relogin: false,
      }
    case 'denied':
      return {
        emoji: '🔒',
        title: 'Chưa mở được một số hình',
        body: 'Bé nhờ cô giáo hoặc bố mẹ giúp nhé. Bé cũng có thể thử lại sau.',
        retryLabel: 'Thử lại',
        relogin: false,
      }
    case 'missing':
    default:
      return {
        emoji: '🙈',
        title: 'Chưa tải đủ hình cho truyện',
        body: `Còn ${remainingPages} trang chưa tải xong (${failedImages} hình bị lỗi). Bé thử tải lại nhé!`,
        retryLabel: RETRY_IMAGES,
        relogin: false,
      }
  }
}
