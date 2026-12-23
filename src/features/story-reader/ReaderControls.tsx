import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ProgressBar } from '@/components/ProgressBar'
import { ArrowLeftIcon, ArrowRightIcon, PauseIcon, PlayIcon, ReplayIcon, SpeakerIcon, WaitIcon } from './readerIcons'
import { lastStart, visiblePages } from './book/spread'
import { NOTICE_ERROR, NOTICE_NO_VOICE, listenAction, speechNotice } from './speech/speechController'
import type { UseSpeech } from './speech/useSpeech'

interface ReaderControlsProps {
  /** Chỉ số trang hiện tại, bắt đầu từ 0 (chế độ hai trang: trang TRÁI của spread). */
  pageIndex: number
  pageCount: number
  /** Hai trang cạnh nhau: bộ đếm hiện "Trang 3–4/12", tiến trình tính theo trang cuối đang xem; "Tiếp" chỉ khóa ở spread cuối. */
  spread?: boolean
  /** Phần tử đặt ở đầu thanh (nút quay lại). Chỉ hiện ở màn hình thấp, nơi thanh trên bị ẩn (reader.css). */
  leading?: ReactNode
  onPrev: () => void
  onNext: () => void
  /** Đọc to chữ của trang hiện tại (Web Speech API). */
  speech: UseSpeech
}

/** Thời gian hiện lời nhắn (ms). */
const NOTE_MS = 5000

/**
 * Nút "Nghe lại". Khi bị gỡ (đổi sang trang khác/dừng) đúng lúc đang giữ focus, chuyển focus về nút chính để người dùng bàn phím
 * không bị rơi về <body>.
 */
function ReplayButton({ onClick }: { onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const self = ref.current
    const main = self?.parentElement?.querySelector<HTMLElement>('[data-speech-primary]') ?? null
    return () => {
      if (self !== null && document.activeElement === self) main?.focus()
    }
  }, [])
  return (
    <button
      ref={ref}
      type="button"
      onClick={onClick}
      aria-label="Nghe lại trang này"
      title="Nghe lại trang này từ đầu"
      data-speech-action="replay"
      className="rd-btn rd-btn--replay"
    >
      <ReplayIcon />
    </button>
  )
}

const LISTEN_LABEL = {
  play: { icon: <SpeakerIcon />, text: 'Nghe', aria: 'Nghe trang này' },
  pause: { icon: <PauseIcon />, text: 'Tạm dừng', aria: 'Tạm dừng đọc' },
  resume: { icon: <PlayIcon />, text: 'Tiếp tục', aria: 'Tiếp tục nghe' },
  // Chữ hiển thị phải nằm trong tên truy cập (WCAG 2.5.3 Label in Name).
  wait: { icon: <WaitIcon />, text: 'Chờ chút', aria: 'Chờ chút, đang chuẩn bị giọng đọc' },
} as const

/**
 * Thanh điều khiển dưới trang truyện: tiến trình, trang trước/sau, nghe đọc trang hiện tại (Nghe / Tạm dừng / Tiếp tục / Nghe lại).
 * Giọng đọc không bao giờ tự phát và không tự lật trang; thiếu giọng Anh/không hỗ trợ thì nút Nghe hiện lời nhắn thân thiện; trang không có chữ thì nút Nghe bị khóa.
 */
export function ReaderControls({ pageIndex, pageCount, spread = false, leading, onPrev, onNext, speech }: ReaderControlsProps) {
  const { snapshot, play, pause, resume, replay } = speech
  const noTextReasonId = useId()
  // Lời nhắn gắn với trang đã hiện nó: sang trang khác thì không còn hiện (không cần effect để xóa).
  const [note, setNote] = useState<{ text: string; page: number } | null>(null)
  const showNote = (text: string) => setNote({ text, page: pageIndex })
  const visibleNote = note !== null && note.page === pageIndex ? note.text : null

  useEffect(() => {
    if (note === null) return
    const timer = setTimeout(() => setNote(null), NOTE_MS)
    return () => clearTimeout(timer)
  }, [note])

  // Lỗi phát, hoặc bấm Nghe lúc giọng chưa nạp rồi hết hạn mà vẫn không có giọng Anh: báo cho bé (điều chỉnh state ngay lúc render khi
  // trạng thái đổi, không dùng effect).
  const [previousState, setPreviousState] = useState(snapshot.state)
  if (previousState !== snapshot.state) {
    setPreviousState(snapshot.state)
    if (snapshot.state === 'error') showNote(NOTICE_ERROR)
    // Đang chờ/đang đọc/tạm dừng mà phiên kết thúc vì không có (hoặc mất) giọng Anh: báo cho bé.
    else if ((previousState === 'preparing' || previousState === 'speaking' || previousState === 'paused') && snapshot.state === 'idle' && snapshot.support === 'no-voice') showNote(NOTICE_NO_VOICE)
  }

  const action = listenAction(snapshot)
  // Hai trường hợp không bắt đầu đọc được:
  //  - Thiết bị không hỗ trợ / thiếu giọng Anh: nút vẫn bấm được để hiện lời nhắn giải thích (blockedNote).
  //  - Trang KHÔNG có chữ để đọc: nút Nghe bị KHÓA (aria-disabled: giữ focus bàn phím, không nhận chuột/chạm; xem reader.css) và KHÔNG hiện lời nhắn khi bấm;
  //    lý do được gắn bằng aria-describedby vào một dòng visually-hidden để người dùng cảm ứng/trình đọc màn hình cũng biết (tooltip `title` không đủ).
  // Chỉ chặn khi bấm sẽ BẮT ĐẦU đọc: đang đọc/tạm dừng thì Tạm dừng/Tiếp tục luôn dùng được (kể cả khi giọng vừa biến mất giữa phiên).
  const noText = action === 'play' && !snapshot.hasText
  const blockedNote = action === 'play' && !noText && (snapshot.support === 'unsupported' || snapshot.support === 'no-voice') ? speechNotice(snapshot) : null
  const label = LISTEN_LABEL[action]
  const showReplay = snapshot.state === 'speaking' || snapshot.state === 'paused' || snapshot.state === 'ended'

  const handleListen = () => {
    if (action === 'wait' || noText) return
    if (blockedNote !== null) {
      showNote(blockedNote)
      return
    }
    setNote(null)
    if (action === 'pause') pause()
    else if (action === 'resume') resume()
    else play()
  }

  const stateText =
    snapshot.state === 'speaking'
      ? 'Đang đọc trang này'
      : snapshot.state === 'paused'
        ? 'Đã tạm dừng đọc'
        : snapshot.state === 'ended'
          ? 'Đã đọc xong trang này'
          : ''

  // Các trang đang xem: một, hoặc hai (trang lẻ cuối đứng một mình). Tiến trình tính theo trang CUỐI đang xem.
  const shownPages = visiblePages(pageIndex, pageCount, spread)
  const current = (shownPages[shownPages.length - 1] ?? pageIndex) + 1
  const countText = shownPages.length > 1 ? `Trang ${shownPages[0] + 1}–${current}/${pageCount}` : `Trang ${current}/${pageCount}`
  const atStart = pageIndex <= 0
  const atEnd = pageIndex >= lastStart(pageCount, spread)

  return (
    <div data-testid="reader-controls" className="rd-panel">
      {/*
        Trước/Tiếp dùng aria-disabled (KHÔNG dùng thuộc tính disabled) ở hai đầu truyện: nút `disabled` mất focus nên focus rơi về <body>
        khi bấm tới trang đầu/cuối bằng bàn phím. aria-disabled giữ focus, trình đọc màn hình vẫn đọc là "không khả dụng", còn kiểu mờ + không
        nhận chuột/chạm lấy từ aria-disabled trong reader.css; onClick tự bỏ qua ở hai đầu.
      */}
      {/* Thanh điều khiển nằm trong luồng ngay dưới sách (không sticky) nên không che sách. Màn hình thấp: một hàng Trước | tiến trình | Nghe | Tiếp. */}
      <div className="rd-progress">
        <span className="rd-count">{countText}</span>
        <ProgressBar value={current} max={pageCount} label="Tiến trình đọc truyện" variant="reader" />
      </div>

      <div className="rd-controls">
        {leading}
        <button
          type="button"
          onClick={() => {
            if (!atStart) onPrev()
          }}
          aria-disabled={atStart ? true : undefined}
          data-reader-action="prev"
          aria-label="Trang trước"
          className="rd-btn rd-btn--prev"
        >
          <ArrowLeftIcon />
          <span className="rd-btn__label">Trước</span>
        </button>

        <div role="group" aria-label="Nghe đọc truyện" className="rd-listen" data-has-replay={showReplay ? '' : undefined}>
          <button
            data-speech-primary=""
            type="button"
            onClick={handleListen}
            aria-label={label.aria}
            title={label.aria}
            aria-describedby={noText ? noTextReasonId : undefined}
            aria-busy={action === 'wait' ? true : undefined}
            aria-disabled={action === 'wait' || noText ? true : undefined}
            data-speech-blocked={noText ? 'no-text' : undefined}
            data-speech-action={action}
            data-speech-state={snapshot.state}
            className={`rd-btn rd-btn--listen${blockedNote !== null ? ' is-blocked' : ''}`}
          >
            {label.icon}
            <span className="rd-btn__label">{label.text}</span>
          </button>
          {showReplay && <ReplayButton onClick={replay} />}
          {noText && (
            <span id={noTextReasonId} className="sr-only" data-testid="speech-disabled-reason">
              Nút Nghe không dùng được vì trang này chưa có chữ để đọc.
            </span>
          )}
        </div>
        {/* Báo trạng thái cho trình đọc màn hình (nhãn nút đổi nhưng focus đứng yên). Dùng <span> để không lẫn với "Trang X trên N" (p.sr-only) của StoryReader. */}
        <span className="sr-only" role="status" aria-live="polite" data-testid="speech-status">
          {stateText}
        </span>
        {visibleNote !== null && (
          <p role="status" data-testid="speech-note" className="rd-note">
            {visibleNote}
          </p>
        )}

        <button
          type="button"
          onClick={() => {
            if (!atEnd) onNext()
          }}
          aria-disabled={atEnd ? true : undefined}
          data-reader-action="next"
          aria-label="Trang tiếp theo"
          className="rd-btn rd-btn--next"
        >
          <span className="rd-btn__label">Tiếp</span>
          <ArrowRightIcon />
        </button>
      </div>
    </div>
  )
}
