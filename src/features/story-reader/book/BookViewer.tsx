import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import HTMLFlipBook from 'react-pageflip'
import { FRAME_SWITCH_TIMEOUT_MS, frameKey, nextLibCommand, planFrame } from './bookFlow'
import { createLifecycleGuard, type LifecycleGuard } from './bookLifecycle'
import { createSwipeTracker } from './bookGestures'
import { BOOK_RATIO, fitBook, flippingTimeFor, isSameSize, LIVE_PAGE_RADIUS, minStageHeight, type BookSize } from './bookSize'
import type { PageKind } from './pageLayout'
import { clampStart, isLiveInSpread, spreadStart, stepFor } from './spread'
import { usePinchZoomed } from './usePinchZoom'
import { useReducedMotion } from './useReducedMotion'

/**
 * Sách lật 3D (bọc thư viện react-pageflip/page-flip): MỘT trang (điện thoại) hoặc HAI trang cạnh nhau như sách đang mở (`spread`, xem spread.ts).
 *
 * Chế độ hai trang: khung rộng gấp đôi một trang và `usePortrait` tắt nên thư viện dựng spread [0,1], [2,3], …; trang lẻ cuối đứng một mình bên trái. Chỉ số trang
 * của cha luôn là trang TRÁI của spread (số chẵn), mỗi lần lật đổi 2. Khung của spread theo tỷ lệ của trang trái. Đổi chế độ (khóa instance có cờ spread) = dựng lại
 * có kiểm soát tại đúng spread đang xem.
 *
 * - Component "controlled": `pageIndex` do cha (StoryReader) giữ; BookViewer chỉ ra lệnh cho thư viện
 *   và báo `onPageIndexChange` khi người dùng vuốt. Cha KHÔNG chạm tới API thư viện.
 * - Thư viện chạy với useMouseEvents=false; cử chỉ do lớp Pointer Events bên dưới xử lý.
 * - Chỉ trang hiện tại ±2 được dựng nội dung thật; các trang còn lại là khung rỗng giữ cấu trúc.
 * - "Trang ảnh" (`pageKinds[i] === 'image'`) không có giấy/viền/padding (xem pageLayout.ts).
 *
 * Khung sách đổi tỷ lệ theo trang (Giai đoạn B1, chế độ "pre"): thư viện chỉ có MỘT kích thước cho cả sách và size="fixed" bỏ qua đổi prop,
 * nên đổi tỷ lệ = dựng lại thư viện (remount có kiểm soát). Khi trang đích cần khung khác (`frameRatios[pageIndex]` lệch quá dung sai so với
 * khung đang hiển thị):
 *   1. giữ khung cũ đứng yên (không nhận lệnh lật mới);
 *   2. dựng sẵn một instance THỨ HAI (ẩn) với tỷ lệ mới, bắt đầu đúng TRANG ĐANG HIỂN THỊ;
 *   3. đợi nó khởi tạo xong + ảnh của trang đó decode xong + 2 nhịp requestAnimationFrame;
 *   4. hoán đổi trong một lần commit (không có khung trống, không khung sai tỷ lệ), rồi lật tới trang đích TRONG khung mới.
 * Truyện đồng tỷ lệ (hoặc không truyền `frameRatios`) không bao giờ dựng instance thứ hai. Mọi chỗ chờ đều có giới hạn thời gian.
 *
 * Export mặc định để dùng với React.lazy (thư viện nằm trong chunk riêng).
 */

export interface BookViewerProps {
  pageCount: number
  /** Chỉ số trang hiện tại, bắt đầu từ 0. */
  pageIndex: number
  onPageIndexChange: (index: number) => void
  /** Dựng nội dung thật của một trang (chỉ gọi cho trang trong cửa sổ ±2). */
  renderPage: (index: number) => ReactNode
  /** Tỷ lệ rộng/cao mặc định của khung sách (trang không có `frameRatios`). Mặc định 3:4. */
  ratio?: number
  /** Loại từng trang (đúng thứ tự). Thiếu → mọi trang là 'paper'. */
  pageKinds?: readonly PageKind[]
  /** Tỷ lệ khung mà từng trang muốn có (đúng thứ tự; xem computeBookLayout). Thiếu → mọi trang dùng `ratio`, sách không bao giờ đổi khung. */
  frameRatios?: readonly number[]
  /** Hai trang cạnh nhau (máy tính bảng/máy tính). Mặc định một trang. Khi bật, `pageIndex` là trang trái của spread. */
  spread?: boolean
}

/** Phần của API page-flip mà wrapper dùng. */
interface FlipApi {
  flipNext(corner?: string): void
  flipPrev(corner?: string): void
  turnToPage(page: number): void
  getCurrentPageIndex(): number
  getState(): string
  /** Dừng vòng render, gỡ listener và DOM của thư viện (bản vá vòng đời: src/config/pageFlipPatch.ts). */
  destroy(): void
}
interface FlipHandle {
  pageFlip(): FlipApi | undefined
}

/** Chờ sau khi thư viện báo lật xong rồi mới đối chiếu: không chen vào giữa chuỗi lật liên tiếp. */
const SETTLE_DELAY_MS = 30
/** Thư viện chưa về 'read' (sự kiện có thể tới trước getState()): đo lại sau chừng này, tối đa MAX_SETTLE_CHECKS lần (~3 s) rồi thôi. */
const SETTLE_POLL_MS = 60
const MAX_SETTLE_CHECKS = 50
/** Nghỉ mà vẫn lệch trang đã ra lệnh (hiếm): chờ chừng này rồi kéo về trang đã ra lệnh. */
const RECONCILE_DELAY_MS = 80
const RESIZE_DEBOUNCE_MS = 150
/** Chờ tối đa chừng này cho ảnh của trang bắt đầu decode (ảnh preload là blob: nên thường tức thì); quá hạn vẫn tiếp tục. */
const DECODE_TIMEOUT_MS = 400

interface WindowContextValue {
  current: number
  renderPage: (index: number) => ReactNode
  kinds: readonly PageKind[]
  /** Instance chuẩn bị sẵn (ẩn): không trang nào tương tác được hay hiện với trình đọc màn hình. */
  standby: boolean
  /** Hai trang cạnh nhau: `current` là trang trái, trang phải (current + 1) cũng đang hiển thị. */
  spread: boolean
}
const BookWindowContext = createContext<WindowContextValue>({ current: 0, renderPage: () => null, kinds: [], standby: false, spread: false })

/**
 * Một trang sách. Phần tử gốc bị thư viện chiếm quyền (display/transform/z-index) nên mọi
 * bố cục nằm ở lớp trong. Nội dung thật đi qua context để `children` của thư viện luôn ổn định
 * (đổi children sẽ làm thư viện dựng lại toàn bộ bộ trang).
 */
const BookPage = forwardRef<HTMLDivElement, { index: number; pageCount: number }>(function BookPage(
  { index, pageCount },
  ref,
) {
  const { current, renderPage, kinds, standby, spread } = useContext(BookWindowContext)
  // Trang đang hiển thị: một trang, hoặc cả hai trang của spread (trang phải chỉ có khi không phải trang lẻ cuối).
  const isCurrent = (index === current || (spread && index === current + 1)) && !standby
  const live = isLiveInSpread(index, current, spread, LIVE_PAGE_RADIUS)
  const isImage = kinds[index] === 'image'
  return (
    <div
      ref={ref}
      className={isImage ? 'book-page book-page--image' : 'book-page'}
      data-book-page={index}
      data-book-page-kind={isImage ? 'image' : 'paper'}
      // Trang không phải trang hiện tại: ẩn khỏi cây trợ năng và không tương tác được.
      aria-hidden={isCurrent ? undefined : true}
      inert={!isCurrent}
    >
      <div className="book-page__inner">
        {live && (
          <div
            className={isImage ? 'book-page__scroll book-page__scroll--image' : 'book-page__scroll'}
            data-book-scroll=""
            tabIndex={isCurrent ? 0 : -1}
            role={isCurrent ? 'region' : undefined}
            aria-label={isCurrent ? `Nội dung trang ${index + 1} trên ${pageCount}` : undefined}
          >
            {renderPage(index)}
          </div>
        )}
      </div>
    </div>
  )
})

/** Hai nhịp requestAnimationFrame. Đồng hồ hoạt ảnh của page-flip chỉ chạy theo nhịp rAF của chính nó: flipNext ngay sau khởi tạo dùng mốc
 *  thời gian cũ nên hiệu ứng kết thúc tức thì (đo được ~33 ms thay vì ~600 ms). */
const twoFrames = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
const afterMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface BookInstanceProps {
  instKey: string
  size: BookSize
  ratio: number
  /** Hai trang cạnh nhau: `size` là cỡ MỘT trang, khung dựng gấp đôi chiều rộng. */
  spread: boolean
  pageCount: number
  pageKinds: readonly PageKind[]
  /** Trang đích mà cha muốn hiển thị. */
  pageIndex: number
  /** Trang bắt đầu lúc dựng (giữ nguyên trang khi remount). */
  startPage: number
  /** Khung đang chờ được thay: không nhận lệnh lật mới, cửa sổ nội dung đứng yên ở trang đang hiển thị. */
  hold: boolean
  /** Instance chuẩn bị sẵn: ẩn, không tương tác, chưa nhận lệnh cho tới khi được hoán đổi. */
  standby: boolean
  renderPage: (index: number) => ReactNode
  onRequest: (direction: 1 | -1) => void
  /** Thư viện đã khởi tạo + ảnh trang bắt đầu đã decode + đã qua 2 nhịp rAF: sẵn sàng nhận lệnh lật. */
  onReady: (key: string) => void
  /** Trang mà thư viện đang NGHỈ ở đó (null = đang lật / chưa nghỉ). */
  onRest: (key: string, page: number | null) => void
  /** Instance bị gỡ: quên trạng thái nghỉ của nó. */
  onGone: (key: string) => void
  /** Trang vừa được ra lệnh tới. */
  onCommand: (key: string, page: number) => void
}

/** Một "phiên" của thư viện. Đổi kích thước/tỷ lệ → remount (key) vì size="fixed" bỏ qua đổi prop. */
function BookInstance(props: BookInstanceProps) {
  const { instKey, size, ratio, spread, pageCount, pageKinds, pageIndex, startPage, hold, standby, renderPage } = props
  const flipRef = useRef<FlipHandle | null>(null)
  // react-pageflip đặt `flipRef.current = null` khi unmount TRƯỚC cleanup của ta, nên giữ riêng handle (chỉ ghi khi khác null) để còn hủy được thư viện.
  const handleRef = useRef<FlipHandle | null>(null)
  const setFlipHandle = useCallback((handle: FlipHandle | null) => {
    flipRef.current = handle
    if (handle !== null) handleRef.current = handle
  }, [])
  const frameRef = useRef<HTMLDivElement | null>(null)
  const reduced = useReducedMotion()
  const zoomed = usePinchZoomed()
  const [ready, setReady] = useState(false)
  const [libPage, setLibPage] = useState<number | null>(null)
  const [restPage, setRestPage] = useState<number | null>(null)
  // Trang bắt đầu CHỈ có nghĩa lúc dựng (đổi prop sau đó bị thư viện bỏ qua): đóng băng để prop `startPage` của cha đổi theo không gây hiểu lầm.
  const [initialStart] = useState(startPage)
  const [cmdPage, setCmdPage] = useState(initialStart)

  const targetRef = useRef(initialStart) // trang đích mới nhất (chỉ cập nhật khi không giữ lệnh)
  const commandedRef = useRef(initialStart) // trang thư viện đã được ra lệnh tới
  const readyRef = useRef(false)
  const aliveRef = useRef(true)
  const reducedRef = useRef(reduced)
  const zoomedRef = useRef(zoomed)
  const holdRef = useRef(hold)
  const standbyRef = useRef(standby)
  const propsRef = useRef(props)
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const syncRef = useRef<() => void>(() => undefined)
  const tracker = useMemo(() => createSwipeTracker(), [])
  // react-pageflip không tự hủy thư viện khi gỡ (vòng rAF và listener resize ở lại mãi). Hủy ở đây, hoãn bằng microtask để StrictMode
  // (gỡ rồi gắn lại ngay) không phá instance còn dùng; mỗi instance có bộ điều khiển riêng nên không chạm instance khác.
  const disposeLib = useCallback(() => {
    const api = handleRef.current?.pageFlip()
    handleRef.current = null
    api?.destroy()
  }, [])
  const lifecycleRef = useRef<LifecycleGuard | null>(null) // tạo ở effect (không đọc ref lúc render); StrictMode dùng lại đúng bộ này

  // Các ref "giá trị mới nhất" cập nhật ở layout effect: chạy trước mọi effect thường nên lệnh ra trong cùng lần commit luôn thấy giá trị mới.
  useLayoutEffect(() => {
    reducedRef.current = reduced
    zoomedRef.current = zoomed
    holdRef.current = hold
    standbyRef.current = standby
    propsRef.current = props
  })

  const report = useCallback(
    (page: number | null) => {
      setRestPage(page)
      propsRef.current.onRest(instKey, page)
    },
    [instKey],
  )

  /**
   * Đối chiếu SAU khi thư viện báo lật xong. Không tin riêng sự kiện changeState('read'): nó có thể tới khi getState() còn là 'flipping'
   * nên luôn hỏi lại getState() thực tế (đo lại có giới hạn). Khi đã nghỉ đúng trang đã ra lệnh → báo "nghỉ" và thi hành lệnh đang chờ.
   */
  const scheduleCheck = useCallback(() => {
    clearTimeout(settleTimer.current)
    const check = (attempt: number) => {
      const api = flipRef.current?.pageFlip()
      if (!api || !readyRef.current || !aliveRef.current) return
      if (api.getState() !== 'read') {
        if (attempt < MAX_SETTLE_CHECKS) settleTimer.current = setTimeout(() => check(attempt + 1), SETTLE_POLL_MS)
        return
      }
      const commanded = commandedRef.current
      if (api.getCurrentPageIndex() === commanded) {
        report(commanded)
        syncRef.current() // có lệnh đang chờ (nhảy xa lúc đang lật) → ra lệnh bây giờ thư viện đã nghỉ thật sự
        return
      }
      // Hiếm: nghỉ mà lệch trang đã ra lệnh → kéo về (turnToPage bắn lại sự kiện flip → kiểm tra lại).
      settleTimer.current = setTimeout(() => {
        const latest = flipRef.current?.pageFlip()
        if (!latest || !aliveRef.current) return
        if (latest.getState() === 'read' && latest.getCurrentPageIndex() !== commandedRef.current) latest.turnToPage(commandedRef.current)
      }, RECONCILE_DELAY_MS)
    }
    settleTimer.current = setTimeout(() => check(0), SETTLE_DELAY_MS)
  }, [report])

  /**
   * Đưa thư viện tới trang đích. Lệnh dựa trên trang ĐÃ ra lệnh (không phải trang thư viện đang hiển thị giữa chừng) nên bấm liên tiếp nhanh
   * không mất lượt; lệnh nào được phép là do nextLibCommand quyết định (không turnToPage lúc đang lật, không vượt giới hạn).
   */
  const sync = useCallback(() => {
    const api = flipRef.current?.pageFlip()
    if (!api || !readyRef.current || !aliveRef.current) return
    if (holdRef.current || standbyRef.current) return
    const target = targetRef.current
    const command = nextLibCommand({ from: commandedRef.current, target, pageCount: propsRef.current.pageCount, libState: api.getState(), reducedMotion: reducedRef.current, step: stepFor(propsRef.current.spread) })
    if (command === 'none') return
    if (command === 'wait') return scheduleCheck() // thư viện đang lật: chờ nghỉ rồi hỏi lại (có giới hạn)
    commandedRef.current = target
    setCmdPage(target)
    report(null)
    propsRef.current.onCommand(instKey, target)
    if (command === 'flipNext') api.flipNext()
    else if (command === 'flipPrev') api.flipPrev()
    else api.turnToPage(target)
    scheduleCheck()
  }, [instKey, report, scheduleCheck])

  useLayoutEffect(() => {
    syncRef.current = sync
  }, [sync])

  useEffect(() => {
    if (!hold && !standby) targetRef.current = pageIndex
    sync()
  }, [pageIndex, hold, standby, ready, reduced, sync])

  useEffect(() => {
    aliveRef.current = true
    const lifecycle = (lifecycleRef.current ??= createLifecycleGuard(disposeLib))
    lifecycle.mount()
    return () => {
      aliveRef.current = false
      clearTimeout(settleTimer.current)
      propsRef.current.onGone(instKey)
      lifecycle.unmount()
    }
  }, [instKey, disposeLib])

  // Handler của thư viện được gắn một lần lúc khởi tạo → phải ổn định (chỉ dùng ref/setter).
  const handleInit = useCallback(() => {
    // Chỉ báo sẵn sàng khi ảnh của TRANG BẮT ĐẦU đã decode (hoán đổi không nháy trắng) và đã qua 2 nhịp rAF (xem twoFrames).
    const first = commandedRef.current
    const selector = propsRef.current.spread ? `[data-book-page="${first}"] img, [data-book-page="${first + 1}"] img` : `[data-book-page="${first}"] img`
    const images = [...(frameRef.current?.querySelectorAll<HTMLImageElement>(selector) ?? [])]
    const decoded = Promise.race([Promise.all(images.map((img) => img.decode().catch(() => undefined))), afterMs(DECODE_TIMEOUT_MS)])
    void decoded.then(twoFrames).then(() => {
      if (!aliveRef.current) return
      readyRef.current = true
      setReady(true)
      propsRef.current.onReady(instKey)
      report(commandedRef.current) // đang nghỉ ở trang bắt đầu
    })
  }, [instKey, report])
  const handleFlip = useCallback(
    (event: { data: number }) => {
      setLibPage(event.data) // chỉ để quan sát; KHÔNG dùng làm nguồn sự thật
      scheduleCheck()
    },
    [scheduleCheck],
  )
  const handleState = useCallback(
    (event: { data: string }) => {
      if (event.data === 'read') scheduleCheck()
    },
    [scheduleCheck],
  )

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (standbyRef.current) return
    // Đang phóng to bằng pinch: một ngón là để KÉO trang đã phóng to (trình duyệt xử lý), không phải để lật trang.
    if (zoomedRef.current) {
      tracker.cancel()
      return
    }
    tracker.start(e.pointerId, e.pointerType, e.button, e.clientX, e.clientY, performance.now())
  }
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const outcome = tracker.move(e.pointerId, e.clientX, e.clientY)
    // Chuột: giữ con trỏ khi đã vuốt ngang để không mất sự kiện khi rời khung.
    if (outcome?.lockedHorizontal && e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const result = tracker.end(e.pointerId, e.clientX, e.clientY, performance.now())
    if (result === 'next') props.onRequest(1)
    else if (result === 'prev') props.onRequest(-1)
  }
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => tracker.cancel(e.pointerId)

  const children = useMemo(
    () => Array.from({ length: pageCount }, (_, i) => <BookPage key={i} index={i} pageCount={pageCount} />),
    [pageCount],
  )
  // Khung đang chờ thay / instance chuẩn bị sẵn: cửa sổ nội dung đứng yên ở trang đang hiển thị (không chạy theo trang đích của cha).
  const windowValue = useMemo<WindowContextValue>(
    () => ({ current: hold || standby ? cmdPage : pageIndex, renderPage, kinds: pageKinds, standby, spread }),
    [hold, standby, cmdPage, pageIndex, renderPage, pageKinds, spread],
  )

  return (
    <div
      className={standby ? 'book-layer book-layer--standby' : 'book-layer'}
      data-book-layer={standby ? 'standby' : 'active'}
      aria-hidden={standby ? true : undefined}
      inert={standby}
    >
      <div
        ref={frameRef}
        className={ready ? 'book-frame is-ready' : 'book-frame'}
        style={{ width: spread ? size.width * 2 : size.width, height: size.height }}
        role="group"
        aria-roledescription="sách truyện"
        aria-label="Sách truyện"
        data-book-ready={ready ? 'true' : 'false'}
        data-book-page-index={pageIndex}
        data-book-lib-page={libPage ?? undefined}
        data-book-rest-page={restPage ?? undefined}
        data-book-frame-ratio={ratio.toFixed(4)}
        data-book-spread={spread ? 'true' : undefined}
        data-book-reduced-motion={reduced ? 'true' : 'false'}
        data-book-zoomed={zoomed ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        // Chặn kéo-thả ảnh mặc định của trình duyệt (làm hủy chuỗi pointer events).
        onDragStart={(e) => e.preventDefault()}
      >
        <BookWindowContext.Provider value={windowValue}>
          <HTMLFlipBook
            ref={setFlipHandle}
            width={size.width}
            height={size.height}
            size="fixed"
            minWidth={100}
            maxWidth={2000}
            minHeight={100}
            maxHeight={3000}
            startPage={initialStart}
            drawShadow
            maxShadowOpacity={0.5}
            flippingTime={flippingTimeFor(size.width)}
            usePortrait={!spread}
            startZIndex={0}
            autoSize={false}
            showCover={false}
            mobileScrollSupport
            clickEventForward
            useMouseEvents={false}
            swipeDistance={30}
            showPageCorners={false}
            disableFlipByClick={false}
            className="book-flip"
            style={{}}
            onInit={handleInit}
            onFlip={handleFlip}
            onChangeState={handleState}
          >
            {children}
          </HTMLFlipBook>
        </BookWindowContext.Provider>
      </div>
    </div>
  )
}

const EMPTY_KINDS: readonly PageKind[] = []

interface ActiveFrame {
  ratio: number
  /** Số thứ tự instance (tăng mỗi lần hoán đổi) — khóa không bao giờ trùng khóa cũ. */
  generation: number
  /** 'i' = khung đầu tiên; 's<n>' = được dựng sẵn tại trang n. */
  start: string
}

export default function BookViewer({
  pageCount,
  pageIndex,
  onPageIndexChange,
  renderPage,
  ratio = BOOK_RATIO,
  pageKinds = EMPTY_KINDS,
  frameRatios,
  spread = false,
}: BookViewerProps) {
  const stageRef = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<{ w: number; h: number } | null>(null)
  const ratioOf = (index: number): number => frameRatios?.[index] ?? ratio
  // Trang TRÁI đang xem (chế độ hai trang luôn là số chẵn; một trang là chính trang đó): thư viện chỉ nghỉ ở trang này, nên mọi so sánh/lệnh dùng nó.
  const start = spreadStart(pageIndex, spread)
  const [active, setActive] = useState<ActiveFrame>(() => ({ ratio: ratioOf(start), generation: 0, start: 'i' }))
  /** Trang mà từng instance đang nghỉ (null = đang lật). Chỉ instance đang hiển thị mới quyết định kế hoạch đổi khung. */
  const [rest, setRest] = useState<Record<string, number | null>>({})
  /** Lần đổi khung nào đã chờ quá FRAME_SWITCH_TIMEOUT_MS (→ hoán đổi ngay, không đợi nữa). */
  const [forcedToken, setForcedToken] = useState('')
  /** Trang mà instance đang hiển thị được ra lệnh tới: giữ trang khi dựng lại do đổi cỡ, và là trang bắt đầu của khung mới nếu khung cũ không nghỉ kịp. */
  const [shown, setShown] = useState(start)
  const latestPageRef = useRef(start) // trang đích mới nhất (cử chỉ liên tiếp không mất lượt)

  // Đo vùng chứa (kích thước theo CSS, dùng đơn vị svh nên ổn định khi thanh địa chỉ điện thoại co giãn). Khung của MỌI tỷ lệ đều được tính
  // từ vùng chứa này bằng hàm thuần fitBook nên khung mới biết trước kích thước khi chưa dựng.
  useLayoutEffect(() => {
    const element = stageRef.current
    if (!element) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const measure = () => {
      const next = { w: element.clientWidth, h: element.clientHeight }
      setStage((prev) => (prev !== null && isSameSize({ width: prev.w, height: prev.h }, { width: next.w, height: next.h }) ? prev : next))
    }
    measure()
    const observer = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(measure, RESIZE_DEBOUNCE_MS)
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [])

  // Cỡ MỘT trang: chế độ hai trang chia đôi bề rộng vùng chứa (khung cả spread = 2 × cỡ này).
  const sizeOf = (r: number): BookSize | null => (stage === null ? null : fitBook(spread ? stage.w / 2 : stage.w, stage.h, r))
  const activeSize = sizeOf(active.ratio)
  const activeKey = activeSize ? frameKey(active.ratio, activeSize.width, activeSize.height, active.generation, active.start, spread) : ''

  // Kế hoạch đổi khung: suy ra thuần từ trạng thái (không lưu) nên không thể kẹt hay lặp.
  const want = ratioOf(start)
  const canSwitch = activeSize !== null && sizeOf(want) !== null
  const switchToken = activeKey !== '' && canSwitch && planFrame({ activeRatio: active.ratio, wantRatio: want, canSwitch, restPage: null }).mismatch ? `${activeKey}>${want.toFixed(4)}` : ''
  const forced = switchToken !== '' && forcedToken === switchToken
  const restPage = rest[activeKey] ?? (forced ? shown : null)
  const plan = planFrame({ activeRatio: active.ratio, wantRatio: want, canSwitch, restPage })
  const buildSize = plan.build ? sizeOf(plan.build.ratio) : null
  const pendingKey = plan.build && buildSize ? frameKey(plan.build.ratio, buildSize.width, buildSize.height, active.generation + 1, `s${plan.build.startPage}`, spread) : ''

  const buildRef = useRef(plan.build)
  const pendingKeyRef = useRef(pendingKey)
  const activeKeyRef = useRef(activeKey)
  const generationRef = useRef(active.generation)
  useLayoutEffect(() => {
    buildRef.current = plan.build
    pendingKeyRef.current = pendingKey
    activeKeyRef.current = activeKey
    generationRef.current = active.generation
    latestPageRef.current = start
  })

  /** Hoán đổi sang instance đã chuẩn bị (một lần commit; khóa của instance chờ trùng khóa mới nên React giữ nguyên instance). */
  const promote = useCallback(() => {
    const build = buildRef.current
    if (!build) return
    setShown(build.startPage)
    setActive({ ratio: build.ratio, generation: generationRef.current + 1, start: `s${build.startPage}` })
  }, [])

  // Giới hạn thời gian chờ: instance mới không sẵn sàng (hoặc khung cũ không nghỉ) trong FRAME_SWITCH_TIMEOUT_MS → hoán đổi ngay. Hủy khi
  // đổi khung xong hoặc trang đích quay về khung cũ.
  useEffect(() => {
    if (switchToken === '') return
    const timer = setTimeout(() => setForcedToken(switchToken), FRAME_SWITCH_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [switchToken])
  useEffect(() => {
    if (forced && pendingKey !== '') promote()
  }, [forced, pendingKey, promote])

  const handleReady = useCallback(
    (key: string) => {
      if (key !== '' && key === pendingKeyRef.current) promote()
    },
    [promote],
  )
  const handleRest = useCallback((key: string, page: number | null) => {
    setRest((prev) => (prev[key] === page ? prev : { ...prev, [key]: page }))
  }, [])
  const handleGone = useCallback((key: string) => {
    setRest((prev) => {
      if (!(key in prev)) return prev
      const others = { ...prev }
      delete others[key]
      return others
    })
  }, [])
  const handleCommand = useCallback((key: string, page: number) => {
    if (key === activeKeyRef.current) setShown(page)
  }, [])
  const request = useCallback(
    (direction: 1 | -1) => {
      // Một lần lật = một trang (điện thoại) hoặc một spread = 2 trang (spread cuối chỉ có trang lẻ nên không vượt quá).
      const next = clampStart(latestPageRef.current + direction * stepFor(spread), pageCount, spread)
      if (next === latestPageRef.current) return
      latestPageRef.current = next
      onPageIndexChange(next)
    },
    [onPageIndexChange, pageCount, spread],
  )

  // Chiều cao tối thiểu của vùng chứa theo khung CAO NHẤT của cả truyện: không đổi khi hoán đổi nên vùng chứa không co giãn → không remount thừa.
  const minRatio = useMemo(() => (frameRatios !== undefined && frameRatios.length > 0 ? Math.min(...frameRatios) : ratio), [frameRatios, ratio])

  const shared = { pageCount, pageKinds, pageIndex: start, spread, renderPage, onRequest: request, onReady: handleReady, onRest: handleRest, onGone: handleGone, onCommand: handleCommand }

  return (
    <div
      ref={stageRef}
      className="book-stage"
      data-book-stage=""
      data-book-ratio={active.ratio.toFixed(4)}
      // Sàn chiều cao theo tỷ lệ: ảnh dọc dài cần vùng cao hơn sàn 11rem để khung vẫn rộng ≥ MIN_BOOK_WIDTH.
      style={{ minHeight: minStageHeight(minRatio) }}
    >
      {activeSize && (
        <BookInstance
          // Đổi kích thước/tỷ lệ → dựng lại thư viện. Instance vừa được chuẩn bị sẵn có cùng khóa nên được giữ nguyên khi hoán đổi.
          key={activeKey}
          instKey={activeKey}
          size={activeSize}
          ratio={active.ratio}
          startPage={spreadStart(shown, spread)}
          hold={plan.hold}
          standby={false}
          {...shared}
        />
      )}
      {plan.build && buildSize && (
        <BookInstance key={pendingKey} instKey={pendingKey} size={buildSize} ratio={plan.build.ratio} startPage={spreadStart(plan.build.startPage, spread)} hold standby {...shared} />
      )}
    </div>
  )
}
