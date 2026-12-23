import { computeProgress, type PreloadPlan, type PreloadProgress, type RefStatus } from './preloadPlan.ts'

/**
 * Engine preload ảnh của một truyện. Thuần TypeScript (không React/DOM): mọi phụ thuộc môi trường đi qua `PreloadDeps`
 * nên kiểm thử được bằng node:test với đồng hồ giả.
 *
 * Mỗi ảnh duy nhất được tải ĐÚNG MỘT LẦN và giữ đúng MỘT bản (một blob: URL), không bản sao nào khác:
 *   - Đường chính ("fetch"): fetch URL ký → Blob → blob: URL → decode. Bytes nằm trong blob; URL ký hết hạn khi đang đọc
 *     cũng không ảnh hưởng. Chỉ `blob:` URL được giữ; blob: URL được thu hồi khi dispose().
 *   - Đường dự phòng ("image"): Image() + decode() thẳng từ URL ký. Dùng khi fetch ném TypeError — trình duyệt không
 *     phân biệt được lỗi CORS với mất mạng, nên engine KHÔNG kết luận ảnh hỏng trước khi thử đường dự phòng.
 *   - "direct": ảnh cùng origin/đã có URL cục bộ (ảnh tĩnh, idb:) — decode thẳng, không tạo bản sao.
 *
 * Bộ nhớ: engine không giữ ImageBitmap hay phần tử <img> nào sau khi decode xong.
 *
 * MẤT MẠNG (G3.3): khi nhiều ảnh KHÁC NHAU liên tiếp gặp lỗi mạng mà chưa có ảnh nào thành công xen giữa (hoặc trình duyệt báo
 * `offline` rồi lỗi mạng đầu tiên xuất hiện), engine TẠM DỪNG: không khởi chạy tác vụ mới, các tác vụ đang chờ thử lại được "đỗ" về hàng
 * đợi (không bị tính là lỗi, không tốn lượt thử), các tác vụ đang chạy được chờ một khoảng ngắn rồi hủy. Chỉ phục hồi khi:
 *   - trình duyệt báo `online`, hoặc
 *   - một ảnh đang chạy bất ngờ thành công (bằng chứng ngược lại đáng tin cậy hơn cờ offline), hoặc
 *   - người dùng bấm "thử lại" (retryFailed).
 * Không có vòng thử lại tự động nào: tạm dừng rồi chỉ phục hồi theo ba tín hiệu trên, mỗi lần phục hồi tối đa vài yêu cầu trước khi
 * (nếu mạng vẫn hỏng) tạm dừng lại. navigator.onLine=true KHÔNG bao giờ được dùng làm bằng chứng có mạng.
 * Tín hiệu navigator.onLine=false (lúc bắt đầu hoặc sự kiện `offline`) chỉ làm tạm dừng khi còn ảnh CHẮC CHẮN cần mạng (deps.requiresNetwork):
 * truyện chỉ gồm ảnh cục bộ/ảnh tĩnh vẫn được thử tải (không đoán là chúng tải được offline; lỗi thì đi đường lỗi, tính là lỗi mạng).
 *
 * URL KÝ (G3.4):
 *  - Đường dự phòng "image" giữ URL ký trong <img>; trang ra/vào cửa sổ ±2 mount lại <img> với URL đó, nên URL có thể đã hết hạn.
 *    `refreshImage(ref, failedUrl)` xin URL MỚI cho đúng ảnh đó (gộp nhiều ảnh lỗi cùng lúc thành một lượt xin) và, nếu fetch dùng được, đổi
 *    luôn sang blob (không còn hết hạn). Chỉ làm mới được MỘT lần cho mỗi URL: URL vừa cấp mà vẫn bị từ chối thì KHÔNG phải do hết hạn
 *    → không xin thêm cho tới khi URL đó hết hạn thật (chặn vòng lặp, kể cả khi ảnh 404 hoặc quyền bị từ chối).
 *  - Phân biệt "hết hạn" với "bị từ chối thật" bằng BẰNG CHỨNG, không đoán: (1) đồng hồ: URL quá hạn theo `expiresAt` → xin lại TRƯỚC khi
 *    dùng; (2) phản hồi: 400/401/403 trên URL đang được coi là còn hạn → thử một URL mới đúng một lần (phòng lệch đồng hồ/thu hồi);
 *    (3) URL mới cấp mà vẫn bị từ chối → loại "rejected" (không còn thử). Không đọc nội dung lỗi của kho ảnh (không có định dạng bảo đảm).
 *  - Ưu tiên đường dự phòng chỉ có THỜI HẠN (sau khi fetch lỗi mà Image() chạy được), hết hạn thì thử lại fetch (thăm dò); fetch chạy được thì
 *    bỏ ưu tiên ngay. Các ảnh chạy song song xác nhận CÙNG MỘT đợt chỉ tính MỘT lần (không gia hạn, không nhân đôi); chỉ khi tới chu kỳ thăm
 *    dò kế tiếp mà fetch vẫn bị chặn thì thời hạn mới tăng gấp đôi (20 s → 40 s → … tối đa 5 phút). Một lỗi fetch tạm thời (có ảnh khác fetch
 *    thành công trong lúc đó) không bật ưu tiên.
 */

// ───────────────────────── kiểu dữ liệu ─────────────────────────

export interface ImageUrlInfo {
  url: string
  width?: number
  height?: number
  /** 'fetch' = URL ký từ xa → tải về blob. 'direct' = decode thẳng (ảnh tĩnh cùng origin hoặc blob: có sẵn). */
  mode: 'fetch' | 'direct'
  /** Epoch ms; undefined = không hết hạn. */
  expiresAt?: number
}

export interface FetchResponseLike {
  ok: boolean
  status: number
  headers: { get(name: string): string | null }
  blob(): Promise<Blob>
}

export interface PreloadDeps {
  /** Xin URL cho nhiều ảnh một lượt. Ảnh không được phép / không có → null (hoặc thiếu trong kết quả). */
  issueUrls(refs: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, ImageUrlInfo | null>>
  fetchImage(url: string, signal: AbortSignal): Promise<FetchResponseLike>
  /** Decode ảnh; từ chối nếu ảnh hỏng. Phải dừng khi `signal` bị hủy. */
  decodeImage(url: string, signal: AbortSignal): Promise<{ width: number; height: number }>
  createObjectURL(blob: Blob): string
  revokeObjectURL(url: string): void
  now(): number
  random(): number
  /** navigator.onLine — chỉ là TÍN HIỆU THAM KHẢO (true không chứng minh có mạng). Thiếu = luôn coi là có mạng. */
  isOnline?(): boolean
  /** Đăng ký nhận sự kiện online/offline của trình duyệt; trả về hàm hủy đăng ký. */
  onNetworkChange?(listener: (online: boolean) => void): () => void
  /**
   * Ảnh này CHẮC CHẮN cần mạng (ví dụ ảnh Supabase Storage: xin URL ký rồi tải từ xa)? Chỉ dùng để quyết định có nên DỪNG TRƯỚC theo tín hiệu
   * navigator.onLine=false hay không: ảnh trả về false (ảnh cục bộ, ảnh tĩnh cùng origin) vẫn được thử tải. KHÔNG có nghĩa là ảnh chắc chắn tải
   * được khi offline — nếu thử mà lỗi thì vẫn đi đường lỗi bình thường (và bị tính là lỗi mạng khi trình duyệt đang báo offline). Thiếu = mọi
   * ảnh đều cần mạng (hành vi an toàn).
   */
  requiresNetwork?(ref: string): boolean
}

export type PreloadFailureKind =
  | 'not_available' // máy chủ không cấp URL (ảnh không thuộc truyện đã xuất bản / không có quyền)
  | 'not_found' // 404
  | 'expired' // 400/401/403: URL hết hạn hoặc không còn hợp lệ → xin URL mới
  | 'session' // phiên của bé không còn hiệu lực
  | 'http' // 5xx, 429, mã khác
  | 'network' // mất mạng (và đường dự phòng cũng hỏng)
  | 'timeout'
  | 'bad_content'
  | 'too_large'
  | 'decode'
  | 'rejected' // URL ký MỚI cấp vẫn bị kho ảnh từ chối (400/401/403): không phải hết hạn → không xin thêm

export interface LoadedImage {
  /** URL dùng cho <img src>. route 'blob' = blob: URL do engine sở hữu (thu hồi khi dispose). */
  url: string
  width?: number
  height?: number
  route: 'blob' | 'image' | 'direct'
  /** Epoch ms hết hạn của URL ký; chỉ có ở route 'image' (URL ký được giữ trong <img>). Không bao giờ ghi log. */
  expiresAt?: number
}

/** Giao diện đọc kết quả, dành cho giao diện (context). */
export interface PreloadedImageLookup {
  get(ref: string): LoadedImage | undefined
  /**
   * Gọi khi <img> với `failedUrl` báo lỗi (hoặc URL đã quá hạn): xin URL mới cho đúng ảnh đó. Trả về ảnh mới, hoặc undefined nếu không
   * còn cách (đã làm mới mà vẫn lỗi, 404/bị từ chối, mất mạng, đã dispose…). Nếu ảnh đã được làm mới bởi nơi khác thì trả về bản hiện tại.
   */
  refreshImage?(ref: string, failedUrl: string): Promise<LoadedImage | undefined>
}

/** `offline`: đã tạm dừng vì mất mạng (không còn tác vụ nào đang chạy); phục hồi theo online / bằng chứng / thử lại. */
export type PreloadPhase = 'loading' | 'ready' | 'failed' | 'offline'

/** Nhóm vấn đề cho giao diện (không chứa chi tiết kỹ thuật): xem problemOfKinds. */
export type PreloadProblem = 'offline' | 'session' | 'server' | 'denied' | 'missing'

export interface PreloadSnapshot extends PreloadProgress {
  phase: PreloadPhase
  /** Chỉ có khi phase là 'offline' hoặc 'failed'. */
  problem: PreloadProblem | null
}

export interface PreloadOptions {
  /** Số ảnh tải đồng thời. Mặc định 4. */
  concurrency?: number
  /** Số lần thử LẠI sau lần đầu. Mặc định 3 (tối đa 4 lần thử). */
  maxRetries?: number
  /** Chờ trước mỗi lần thử lại (ms), phần tử cuối dùng cho các lần sau. Mặc định 500 → 1500 → 4000. */
  backoffMs?: readonly number[]
  /** Dao động ngẫu nhiên ±tỷ lệ này quanh thời gian chờ. Mặc định 0.25. */
  jitter?: number
  /** Giới hạn thời gian MỘT lần thử (xin URL + tải + decode). Mặc định 30 000 ms. */
  attemptTimeoutMs?: number
  /** Mỗi lần xin URL gom thêm tối đa số ảnh sắp tải này (giảm số lượt gọi). Mặc định 8. */
  urlLookahead?: number
  /** URL còn dưới số ms này tới lúc hết hạn thì xin lại trước khi dùng. Mặc định 10 000. */
  urlSafetyMs?: number
  /** Ảnh lớn hơn số byte này bị từ chối. Mặc định 10 MiB (giới hạn nhập PDF là 4 MB/ảnh). */
  maxImageBytes?: number
  /**
   * Số ảnh KHÁC NHAU liên tiếp gặp lỗi mạng (chưa có ảnh nào thành công xen giữa) thì tạm dừng. Mặc định 3. Khi trình duyệt đã báo
   * offline thì chỉ cần 1 lỗi mạng.
   */
  offlineAfterFailures?: number
  /** Sau khi tạm dừng, chờ ngần này ms cho các tác vụ đang chạy tự kết thúc (có thể thành công = bằng chứng có mạng) rồi mới hủy. */
  offlineSettleMs?: number
  /**
   * Sau khi fetch lỗi mà Image() chạy được (nghi bị chặn CORS), ưu tiên đường dự phòng trong ngần này ms rồi thăm dò lại fetch; mỗi lần
   * vẫn xác nhận thì thời hạn gấp đôi (tối đa 5 phút), fetch chạy được thì bỏ ưu tiên. Mặc định 20 000 ms.
   */
  imageRouteHoldMs?: number
}

const DEFAULTS: Required<PreloadOptions> = {
  concurrency: 4,
  maxRetries: 3,
  backoffMs: [500, 1500, 4000],
  jitter: 0.25,
  attemptTimeoutMs: 30_000,
  urlLookahead: 8,
  urlSafetyMs: 10_000,
  maxImageBytes: 10 * 1024 * 1024,
  offlineAfterFailures: 3,
  offlineSettleMs: 3000,
  imageRouteHoldMs: 20_000,
}

const MAX_RATE_LIMIT_WAIT_MS = 15_000
/** Thời hạn ưu tiên đường dự phòng tối đa (sau nhiều lần xác nhận liên tiếp). */
const MAX_IMAGE_ROUTE_HOLD_MS = 5 * 60_000
/** Gộp các yêu cầu làm mới URL phát sinh gần nhau (nhiều ảnh cùng lỗi khi một trang mount) thành MỘT lượt xin URL. */
const REFRESH_BATCH_MS = 100
/** URL vừa được làm mới mà vẫn lỗi: chưa làm mới lại trong ngần này ms dù đồng hồ nói đã hết hạn (phòng lệch đồng hồ). */
const MIN_REFRESH_INTERVAL_MS = 30_000
/** Sau một lần làm mới thất bại (không phải do bị từ chối): chờ ngần này ms rồi mới cho thử lại (chống dồn dập khi lật trang liên tục). */
const REFRESH_FAILURE_COOLDOWN_MS = 5000

// ───────────────────────── tiện ích ─────────────────────────

class PreloadError extends Error {
  readonly kind: PreloadFailureKind
  readonly retryable: boolean
  /** Lần thử sau nên xin URL mới (không dùng URL đã nhớ). */
  readonly reissue: boolean
  readonly waitHintMs: number
  constructor(kind: PreloadFailureKind, message: string, options: { retryable: boolean; reissue?: boolean; waitHintMs?: number }) {
    super(message)
    this.name = 'PreloadError'
    this.kind = kind
    this.retryable = options.retryable
    this.reissue = options.reissue ?? false
    this.waitHintMs = options.waitHintMs ?? 0
  }
}

/** Dấu hiệu hủy do TẠM DỪNG (mất mạng); khác với hủy do dispose. */
class PausedSignal extends Error {
  constructor() {
    super('Tạm dừng do mất mạng.')
    this.name = 'PausedSignal'
  }
}

/** Lỗi thuộc loại "mạng": bằng chứng cho việc mất kết nối (timeout tính vào đây: mạng chết thường treo thay vì báo lỗi). */
const NETWORK_KINDS: ReadonlySet<PreloadFailureKind> = new Set(['network', 'timeout'])

/**
 * Nhóm các loại lỗi thành MỘT vấn đề để báo cho người dùng. Thứ tự ưu tiên là thứ tự việc người dùng có thể làm:
 * phiên hết hạn (phải nhập lại mã) > mất mạng (kiểm tra mạng) > máy chủ bận (chờ rồi thử lại) > bị từ chối (nhờ người lớn) > ảnh thiếu/hỏng.
 */
export function problemOfKinds(kinds: Iterable<PreloadFailureKind>): PreloadProblem | null {
  const rank: Record<PreloadProblem, number> = { session: 0, offline: 1, server: 2, denied: 3, missing: 4 }
  let best: PreloadProblem | null = null
  for (const kind of kinds) {
    const problem: PreloadProblem =
      kind === 'session'
        ? 'session'
        : NETWORK_KINDS.has(kind)
          ? 'offline'
          : kind === 'http' || kind === 'expired'
            ? 'server'
            : kind === 'rejected'
              ? 'denied'
              : 'missing'
    if (best === null || rank[problem] < rank[best]) best = problem
  }
  return best
}

const timeoutError = () => new PreloadError('timeout', 'Hết thời gian chờ tải ảnh.', { retryable: true })

const abortReason = (signal: AbortSignal): unknown => signal.reason ?? new DOMException('Đã hủy.', 'AbortError')

/** Từ chối ngay khi signal bị hủy, kể cả khi `promise` bên dưới không biết dừng. */
function guard<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    promise.catch(() => undefined)
    return Promise.reject(abortReason(signal))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

const httpError = (status: number): PreloadError => {
  if (status === 400 || status === 401 || status === 403) {
    return new PreloadError('expired', `HTTP ${status}`, { retryable: true, reissue: true })
  }
  if (status === 404) return new PreloadError('not_found', 'HTTP 404', { retryable: false })
  return new PreloadError('http', `HTTP ${status}`, { retryable: true })
}

/**
 * Số ảnh tải đồng thời theo điều kiện mạng/thiết bị. Mạng yếu hoặc bật tiết kiệm dữ liệu → ít hơn.
 * `connection` là navigator.connection (có thể không tồn tại, ví dụ Safari).
 */
export function pickConcurrency(env: {
  saveData?: boolean
  effectiveType?: string
  hardwareConcurrency?: number
}): number {
  if (env.saveData || env.effectiveType === 'slow-2g' || env.effectiveType === '2g') return 2
  if (env.effectiveType === '3g') return 3
  if (typeof env.hardwareConcurrency === 'number' && env.hardwareConcurrency > 0 && env.hardwareConcurrency <= 2) return 3
  return 4
}

type Outcome =
  | { ok: true; image: LoadedImage }
  | { ok: false; aborted: true }
  /** Bị hủy vì tạm dừng (mất mạng): đỗ lại hàng đợi, không phải lỗi. */
  | { ok: false; parked: true; aborted?: undefined }
  | { ok: false; aborted?: false; parked?: undefined; kind: PreloadFailureKind; retryable: boolean; reissue: boolean; waitHintMs: number }

const sameSnapshot = (a: PreloadSnapshot, b: PreloadSnapshot) =>
  a.phase === b.phase &&
  a.problem === b.problem &&
  a.pagesTotal === b.pagesTotal &&
  a.pagesDone === b.pagesDone &&
  a.pagesFailed === b.pagesFailed &&
  a.imagesTotal === b.imagesTotal &&
  a.imagesDone === b.imagesDone &&
  a.imagesFailed === b.imagesFailed

// ───────────────────────── engine ─────────────────────────

export class StoryImagePreloader implements PreloadedImageLookup {
  private readonly plan: PreloadPlan
  private readonly deps: PreloadDeps
  private readonly opts: Required<PreloadOptions>

  private readonly status = new Map<string, RefStatus>()
  private readonly results = new Map<string, LoadedImage>()
  private readonly failures = new Map<string, PreloadFailureKind>()
  private readonly urls = new Map<string, ImageUrlInfo | null>()
  private readonly issuing = new Map<string, Promise<void>>()
  private readonly listeners = new Set<() => void>()
  private queue: string[] = []
  private running = 0
  private started = false
  /** Tăng mỗi lần dispose: mọi tác vụ của "đời" cũ tự bỏ kết quả. */
  private generation = 0
  private abort = new AbortController()
  /**
   * Nghi fetch bị chặn (CORS): tới thời điểm này (theo deps.now) các ảnh đi thẳng đường dự phòng. 0 = không ưu tiên. Có thời hạn để một lỗi
   * fetch tạm thời không buộc mọi ảnh còn lại dùng đường dự phòng mãi; hết hạn thì thăm dò lại fetch.
   */
  private imageRouteUntil = 0
  /** Thời hạn của LẦN xác nhận kế tiếp (gấp đôi sau mỗi chu kỳ thăm dò mà fetch vẫn bị chặn). */
  private imageRouteHoldMs: number
  /** Tăng mỗi khi một fetch thành công: phát hiện "fetch lỗi nhưng cùng lúc có fetch khác chạy được" (lỗi thoáng qua, không phải chặn CORS). */
  private fetchOkSeq = 0
  private snap: PreloadSnapshot

  // ── làm mới URL ký của ảnh đường dự phòng (G3.4) ──
  /** Ảnh đang được làm mới: nhiều <img> lỗi cùng một ảnh dùng chung một lượt. */
  private readonly refreshing = new Map<string, Promise<LoadedImage | undefined>>()
  /** URL do `refresh` cấp (chưa biết có dùng được không): nếu chính URL này lỗi khi còn hạn thì KHÔNG phải do hết hạn. */
  private readonly refreshedImages = new Map<string, { url: string; at: number }>()
  /** Ảnh chưa được làm mới tới thời điểm này (URL mới bị từ chối, hoặc vừa thất bại). */
  private readonly refreshBlocked = new Map<string, number>()
  private refreshWaiters = new Map<string, Array<(info: ImageUrlInfo | null) => void>>()
  private refreshTimer: ReturnType<typeof setTimeout> | undefined

  // ── trạng thái mạng (G3.3) ──
  /** Đang tạm dừng vì mất mạng: không khởi chạy tác vụ mới. */
  private paused = false
  /** Các ảnh KHÁC NHAU đã gặp lỗi mạng kể từ ảnh thành công gần nhất. */
  private readonly netFailRefs = new Set<string>()
  /** Hủy các tác vụ ĐANG CHẠY khi tạm dừng (khác với `abort` của dispose). Được thay mới khi phục hồi. */
  private pauseAbort = new AbortController()
  private settleTimer: ReturnType<typeof setTimeout> | undefined
  /** Các tác vụ đang chờ thử lại (backoff): đánh thức để đỗ lại khi tạm dừng. */
  private readonly sleepWakers = new Set<() => void>()
  private unwatchNetwork: (() => void) | undefined

  constructor(plan: PreloadPlan, deps: PreloadDeps, options: PreloadOptions = {}) {
    this.plan = plan
    this.deps = deps
    const opts = { ...DEFAULTS, ...options }
    opts.concurrency = Math.max(1, Math.floor(opts.concurrency))
    opts.maxRetries = Math.max(0, Math.floor(opts.maxRetries))
    opts.offlineAfterFailures = Math.max(1, Math.floor(opts.offlineAfterFailures))
    opts.offlineSettleMs = Math.max(0, opts.offlineSettleMs)
    opts.imageRouteHoldMs = Math.max(0, opts.imageRouteHoldMs)
    if (opts.backoffMs.length === 0) opts.backoffMs = DEFAULTS.backoffMs
    this.opts = opts
    this.imageRouteHoldMs = opts.imageRouteHoldMs
    this.resetState()
    this.snap = this.computeSnapshot()
  }

  // ── API công khai ──

  /** Dành cho useSyncExternalStore: ảnh đầu tiên đăng ký thì bắt đầu tải, người cuối hủy đăng ký thì dọn sạch. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.dispose()
    }
  }

  getSnapshot = (): PreloadSnapshot => this.snap

  get(ref: string): LoadedImage | undefined {
    return this.results.get(ref)
  }

  /** Lý do lỗi của từng ảnh (để chẩn đoán/kiểm thử). Không chứa URL. */
  failureKinds(): ReadonlyMap<string, PreloadFailureKind> {
    return this.failures
  }

  start(): void {
    if (this.started) return
    this.started = true
    this.resetState()
    this.resetImageRoute()
    this.queue = [...this.plan.refs]
    this.unwatchNetwork = this.deps.onNetworkChange?.((online) => this.onNetworkSignal(online))
    // Trình duyệt đã báo offline từ trước khi bắt đầu: không khởi chạy tác vụ nào nếu có ảnh cần mạng (người dùng vẫn có thể "thử lại" để kiểm chứng).
    // (chỉ khi còn ảnh chắc chắn cần mạng: truyện toàn ảnh cục bộ/tĩnh vẫn được thử tải)
    if (this.queue.length > 0 && this.deps.isOnline?.() === false && this.hasNetworkWork()) this.paused = true
    this.refresh()
    this.pump()
  }

  /**
   * Thử lại: ảnh đã lỗi được tải lại (đếm lại lượt thử, xin URL mới) và, nếu đang tạm dừng vì mất mạng, phục hồi (người dùng ghi đè
   * cờ offline). Ảnh đã thành công KHÔNG bị tải lại. Không có việc gì để làm thì không làm gì.
   */
  retryFailed(): void {
    if (!this.started) return
    const failed = this.plan.refs.filter((ref) => this.status.get(ref) === 'failed')
    const wasPaused = this.paused
    if (failed.length === 0 && !wasPaused) return
    if (wasPaused) this.resume()
    for (const ref of failed) {
      this.status.set(ref, 'pending')
      this.failures.delete(ref)
      this.urls.delete(ref)
      this.queue.push(ref)
    }
    this.refresh()
    this.pump()
  }

  /**
   * Làm mới URL ký của MỘT ảnh sau khi <img> dùng `failedUrl` báo lỗi (hoặc URL đã quá hạn) — chỉ áp dụng cho ảnh đi đường dự phòng, nơi
   * URL ký nằm trong <img>. Ảnh đã có blob: URL (hoặc ảnh tĩnh) không bao giờ bị tải lại. Xem tài liệu đầu tệp về bằng chứng "hết hạn".
   */
  refreshImage(ref: string, failedUrl: string): Promise<LoadedImage | undefined> {
    const current = this.results.get(ref)
    if (!this.started || !current) return Promise.resolve(undefined)
    if (current.url !== failedUrl) return Promise.resolve(current) // đã được làm mới bởi nơi khác (ví dụ khối ảnh trùng ở trang khác)
    if (current.route !== 'image') return Promise.resolve(undefined) // blob/ảnh tĩnh không hết hạn
    // Đang mất mạng (đã tạm dừng, hoặc trình duyệt báo offline — chắc chắn không có kết nối): xin URL cũng sẽ hỏng, bỏ qua.
    if (this.paused || this.deps.isOnline?.() === false) return Promise.resolve(undefined)
    const now = this.deps.now()
    const blockedUntil = this.refreshBlocked.get(ref)
    if (blockedUntil !== undefined) {
      if (now < blockedUntil) return Promise.resolve(undefined)
      this.refreshBlocked.delete(ref)
    }
    // URL do chính lần làm mới trước cấp mà vẫn lỗi trong khi còn hạn: KHÔNG phải hết hạn (ảnh không tồn tại, bị từ chối quyền…).
    const last = this.refreshedImages.get(ref)
    if (last && last.url === failedUrl) {
      const stillValid = current.expiresAt === undefined || current.expiresAt > now
      const until = Math.max(last.at + MIN_REFRESH_INTERVAL_MS, stillValid ? (current.expiresAt ?? last.at + MIN_REFRESH_INTERVAL_MS) : 0)
      if (now < until) {
        this.refreshBlocked.set(ref, until)
        return Promise.resolve(undefined)
      }
    }
    const existing = this.refreshing.get(ref)
    if (existing) return existing
    const promise = this.doRefresh(ref).finally(() => this.refreshing.delete(ref))
    this.refreshing.set(ref, promise)
    return promise
  }

  /** Hủy mọi tác vụ đang chạy, thu hồi blob: URL, trả về trạng thái ban đầu (có thể start() lại). */
  dispose(): void {
    this.generation++
    this.abort.abort()
    this.abort = new AbortController()
    for (const image of this.results.values()) {
      if (image.route === 'blob') this.deps.revokeObjectURL(image.url)
    }
    this.started = false
    this.running = 0
    this.queue = []
    this.issuing.clear()
    this.resetImageRoute()
    this.resetRefreshState()
    this.resetNetworkState()
    this.resetState()
    this.refresh()
  }

  // ── nội bộ: trạng thái ──

  private resetState() {
    this.results.clear()
    this.failures.clear()
    this.urls.clear()
    this.status.clear()
    for (const ref of this.plan.refs) this.status.set(ref, 'pending')
  }

  private resetImageRoute() {
    this.imageRouteUntil = 0
    this.imageRouteHoldMs = this.opts.imageRouteHoldMs
  }

  /** Hủy hẹn giờ gộp lượt xin URL, trả lời mọi người đang chờ làm mới bằng "không có" và quên trạng thái làm mới. */
  private resetRefreshState() {
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
    const waiters = this.refreshWaiters
    this.refreshWaiters = new Map()
    for (const list of waiters.values()) for (const resolve of list) resolve(null)
    this.refreshing.clear()
    this.refreshedImages.clear()
    this.refreshBlocked.clear()
  }

  /** Gỡ đăng ký sự kiện mạng, hủy hẹn giờ và các tác vụ đang chờ; đưa trạng thái mạng về ban đầu. */
  private resetNetworkState() {
    this.unwatchNetwork?.()
    this.unwatchNetwork = undefined
    clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    this.pauseAbort.abort(new PausedSignal())
    this.pauseAbort = new AbortController()
    this.sleepWakers.clear()
    this.netFailRefs.clear()
    this.paused = false
  }

  private computeSnapshot(): PreloadSnapshot {
    const progress = computeProgress(this.plan, this.status)
    const settled = progress.imagesDone + progress.imagesFailed === progress.imagesTotal
    let phase: PreloadPhase = 'loading'
    if (progress.imagesTotal === 0) phase = 'ready'
    else if (this.started && settled) phase = progress.imagesFailed > 0 ? 'failed' : 'ready'
    else if (this.started && this.paused && this.running === 0) phase = 'offline'
    const problem = phase === 'offline' ? 'offline' : phase === 'failed' ? problemOfKinds(this.failures.values()) : null
    return { ...progress, phase, problem }
  }

  private refresh() {
    const next = this.computeSnapshot()
    if (sameSnapshot(this.snap, next)) return
    this.snap = next
    for (const listener of [...this.listeners]) listener()
  }

  // ── nội bộ: mất mạng / phục hồi ──

  /**
   * Sự kiện online/offline của trình duyệt (chỉ là tín hiệu tham khảo): `offline` → tạm dừng ngay (các tác vụ đang chạy còn một khoảng
   * ngắn để chứng minh ngược lại); `online` → phục hồi. Cờ offline KHÔNG được lưu: mỗi lần có lỗi mạng ta hỏi lại isOnline().
   */
  private onNetworkSignal(online: boolean) {
    if (!this.started) return
    if (online) {
      if (this.paused) this.resume()
      return
    }
    this.suspend('hint')
  }

  /** Còn ảnh chưa xong mà CHẮC CHẮN cần mạng (theo deps.requiresNetwork; thiếu = mọi ảnh đều cần mạng)? */
  private hasNetworkWork(): boolean {
    for (const ref of this.plan.refs) {
      const status = this.status.get(ref)
      if ((status === 'pending' || status === 'loading') && (this.deps.requiresNetwork?.(ref) ?? true)) return true
    }
    return false
  }

  /** Một ảnh thành công = bằng chứng đáng tin cậy là có mạng: bỏ cờ offline và phục hồi nếu đang tạm dừng. */
  private noteSuccess() {
    this.netFailRefs.clear()
    if (this.paused) this.resume()
  }

  /** Ghi nhận một lỗi mạng của `ref`; đủ bằng chứng thì tạm dừng. */
  private noteNetworkFailure(ref: string) {
    this.netFailRefs.add(ref)
    // Trình duyệt đang báo offline + một lỗi mạng thật là đủ. Nếu không thì cần lỗi ở nhiều ảnh KHÁC NHAU liên tiếp; ngưỡng không vượt quá
    // số tác vụ chạy song song (mạng yếu chỉ chạy 2 ảnh một lúc thì 2 ảnh cùng lỗi đã là đủ, không phải đợi ảnh thứ ba).
    const needed = this.deps.isOnline?.() === false ? 1 : Math.min(this.opts.offlineAfterFailures, Math.max(2, this.opts.concurrency))
    if (!this.paused && this.netFailRefs.size >= needed) this.suspend()
  }

  /** Tạm dừng: không khởi chạy tác vụ mới; đánh thức tác vụ đang chờ thử lại để đỗ; cho tác vụ đang chạy một khoảng ngắn rồi hủy. */
  private suspend(reason: 'hint' | 'evidence' = 'evidence') {
    if (this.paused) {
      this.refresh()
      return
    }
    if (this.queue.length === 0 && this.running === 0) return // không còn gì để dừng
    // Chỉ có TÍN HIỆU của trình duyệt (chưa có lỗi mạng thật) mà không còn việc nào chắc chắn cần mạng: đừng dừng. Bằng chứng thật (lỗi mạng) thì luôn dừng.
    if (reason === 'hint' && !this.hasNetworkWork()) return
    this.paused = true
    for (const wake of [...this.sleepWakers]) wake()
    if (this.running > 0) {
      this.settleTimer = setTimeout(() => {
        this.settleTimer = undefined
        if (this.paused) this.pauseAbort.abort(new PausedSignal())
      }, this.opts.offlineSettleMs)
    }
    this.refresh()
  }

  /** Phục hồi sau tạm dừng (online / có ảnh thành công / người dùng thử lại). */
  private resume() {
    this.paused = false
    this.netFailRefs.clear()
    clearTimeout(this.settleTimer)
    this.settleTimer = undefined
    if (this.pauseAbort.signal.aborted) this.pauseAbort = new AbortController()
    this.pump()
  }

  /** Đỗ một ảnh về ĐẦU hàng đợi (giữ thứ tự tải): không phải lỗi, không tốn lượt thử. */
  private park(ref: string) {
    this.status.set(ref, 'pending')
    this.failures.delete(ref)
    this.queue.unshift(ref)
  }

  /** Chờ `ms` trước lần thử lại; kết thúc sớm nếu bị hủy hoặc nếu tạm dừng. */
  private pausableSleep(ms: number, signal: AbortSignal): Promise<'done' | 'aborted' | 'paused'> {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve('aborted')
      if (this.paused) return resolve('paused')
      const finish = (result: 'done' | 'aborted' | 'paused') => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.sleepWakers.delete(wake)
        resolve(result)
      }
      const onAbort = () => finish('aborted')
      const wake = () => finish('paused')
      const timer = setTimeout(() => finish('done'), ms)
      signal.addEventListener('abort', onAbort, { once: true })
      this.sleepWakers.add(wake)
    })
  }

  // ── nội bộ: hàng đợi ──

  private pump() {
    while (this.started && !this.paused && this.running < this.opts.concurrency && this.queue.length > 0) {
      const ref = this.queue.shift() as string
      const generation = this.generation
      this.running++
      this.status.set(ref, 'loading')
      void this.runJob(ref, generation).then(() => {
        if (generation !== this.generation) return
        this.running--
        if (this.paused && this.running === 0) {
          clearTimeout(this.settleTimer)
          this.settleTimer = undefined
        }
        this.refresh()
        this.pump()
      })
    }
    this.refresh()
  }

  private async runJob(ref: string, generation: number): Promise<void> {
    const signal = this.abort.signal
    /** Số lần kho ảnh từ chối URL (400/401/403) của ảnh này. */
    let urlRejections = 0
    for (let attempt = 0; ; attempt++) {
      const outcome = await this.attempt(ref, signal)
      if (generation !== this.generation) {
        // Đã dispose giữa chừng: bỏ kết quả, thu hồi blob: URL nếu vừa tạo xong.
        if (outcome.ok && outcome.image.route === 'blob') this.deps.revokeObjectURL(outcome.image.url)
        return
      }
      if (outcome.ok) {
        this.results.set(ref, outcome.image)
        this.failures.delete(ref)
        this.status.set(ref, 'done')
        this.noteSuccess()
        return
      }
      if (outcome.aborted) return
      if (outcome.parked) {
        this.park(ref)
        return
      }
      if (outcome.kind === 'expired') {
        // Lần đầu: có thể URL hết hạn/lệch đồng hồ/bị thu hồi → thử MỘT URL mới (đã bật reissue). Lần hai: URL vừa cấp mà vẫn bị từ chối
        // thì KHÔNG phải do hết hạn → dừng, không xin thêm (không để mọi 403 trông như "xin URL mới là xong").
        if (++urlRejections >= 2) {
          this.failures.set(ref, 'rejected')
          this.status.set(ref, 'failed')
          return
        }
      }
      if (NETWORK_KINDS.has(outcome.kind)) {
        this.noteNetworkFailure(ref)
        // Vừa (hoặc đang) tạm dừng vì mất mạng: không tính là lỗi và không tốn lượt thử — chờ phục hồi.
        if (this.paused) {
          this.park(ref)
          return
        }
      }
      if (!outcome.retryable || attempt >= this.opts.maxRetries) {
        this.failures.set(ref, outcome.kind)
        this.status.set(ref, 'failed')
        return
      }
      if (outcome.reissue) this.urls.delete(ref)
      const delay = outcome.kind === 'expired' ? 0 : this.backoff(attempt, outcome.waitHintMs)
      if (delay > 0) {
        const slept = await this.pausableSleep(delay, signal)
        if (slept === 'aborted') return
        if (slept === 'paused' && generation === this.generation) {
          this.park(ref)
          return
        }
      }
      if (generation !== this.generation) return
    }
  }

  private backoff(attempt: number, hintMs: number): number {
    const list = this.opts.backoffMs
    const base = list[Math.min(attempt, list.length - 1)]
    const factor = 1 + (this.deps.random() * 2 - 1) * this.opts.jitter
    const delay = Math.max(0, Math.round(base * factor))
    return hintMs > 0 ? Math.max(delay, Math.min(hintMs, MAX_RATE_LIMIT_WAIT_MS)) : delay
  }

  // ── nội bộ: một lần thử ──

  private async attempt(ref: string, jobSignal: AbortSignal): Promise<Outcome> {
    if (jobSignal.aborted) return { ok: false, aborted: true }
    const pauseSignal = this.pauseAbort.signal
    if (pauseSignal.aborted) return { ok: false, parked: true }
    const ctl = new AbortController()
    const onJobAbort = () => ctl.abort(abortReason(jobSignal))
    const onPause = () => ctl.abort(abortReason(pauseSignal))
    jobSignal.addEventListener('abort', onJobAbort, { once: true })
    pauseSignal.addEventListener('abort', onPause, { once: true })
    const timer = setTimeout(() => ctl.abort(timeoutError()), this.opts.attemptTimeoutMs)
    try {
      const info = await this.urlFor(ref, ctl.signal)
      if (!info) throw new PreloadError('not_available', 'Máy chủ không cấp URL cho ảnh này.', { retryable: false })
      return { ok: true, image: await this.load(info, ctl.signal) }
    } catch (error) {
      if (jobSignal.aborted) return { ok: false, aborted: true }
      if (pauseSignal.aborted) return { ok: false, parked: true }
      return this.classify(error)
    } finally {
      clearTimeout(timer)
      jobSignal.removeEventListener('abort', onJobAbort)
      pauseSignal.removeEventListener('abort', onPause)
    }
  }

  private classify(error: unknown): Outcome {
    if (error instanceof PreloadError) {
      return { ok: false, kind: error.kind, retryable: error.retryable, reissue: error.reissue, waitHintMs: error.waitHintMs }
    }
    const name = error instanceof Error ? error.name : ''
    if (name === 'ChildSessionError') return { ok: false, kind: 'session', retryable: false, reissue: false, waitHintMs: 0 }
    if (name === 'NotFoundError') return { ok: false, kind: 'not_found', retryable: false, reissue: false, waitHintMs: 0 }
    if (name === 'ConfigError') return { ok: false, kind: 'http', retryable: false, reissue: false, waitHintMs: 0 }
    if (name === 'RateLimitedError') {
      const seconds = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds
      const hint = typeof seconds === 'number' ? seconds * 1000 : 0
      return { ok: false, kind: 'http', retryable: true, reissue: false, waitHintMs: hint }
    }
    if (name === 'StorageError') {
      // childApi: lỗi kết nối mang theo `cause` (lỗi fetch gốc) → mạng; lỗi từ phản hồi của máy chủ (5xx…) không có cause → máy chủ bận.
      const cause = (error as Error).cause
      if (!(cause instanceof Error)) return { ok: false, kind: 'http', retryable: true, reissue: false, waitHintMs: 0 }
    }
    return { ok: false, kind: 'network', retryable: true, reissue: false, waitHintMs: 0 }
  }

  private async load(info: ImageUrlInfo, signal: AbortSignal): Promise<LoadedImage> {
    if (info.mode === 'direct') {
      // Ảnh cục bộ/tĩnh không đi qua fetch. Lỗi khi trình duyệt đang báo offline là lỗi MẠNG (tải ảnh tĩnh không được); còn lại là ảnh hỏng.
      const size = await this.decode(info.url, signal, this.deps.isOnline?.() === false ? 'network' : 'decode')
      return { url: info.url, width: size.width || info.width, height: size.height || info.height, route: 'direct' }
    }
    if (this.deps.now() < this.imageRouteUntil) return this.loadViaImage(info, signal)
    const okSeqAtStart = this.fetchOkSeq
    let loaded: LoadedImage
    try {
      loaded = await this.loadViaFetch(info, signal)
    } catch (error) {
      if (signal.aborted || !(error instanceof TypeError)) throw error
      // fetch ném TypeError: có thể là CORS, có thể là mất mạng hoặc lỗi thoáng qua. Thử đường dự phòng trước khi kết luận.
      const image = await this.loadViaImage(info, signal)
      // Dự phòng chạy được trong khi fetch thì không → nghi chặn CORS. Nhưng nếu trong lúc này có fetch KHÁC chạy được thì đây là lỗi thoáng qua:
      // không bật ưu tiên (các ảnh sau vẫn đi đường chính).
      if (this.fetchOkSeq === okSeqAtStart) this.confirmImageRoute()
      return image
    }
    this.noteFetchOk() // fetch chạy được → không còn lý do ưu tiên đường dự phòng
    return loaded
  }

  /** Một fetch thành công: bỏ ưu tiên đường dự phòng và đánh dấu để các lỗi fetch đang bay không bật lại ưu tiên. */
  private noteFetchOk() {
    this.fetchOkSeq++
    this.resetImageRoute()
  }

  /**
   * Đường dự phòng chạy được ngay sau khi fetch lỗi: ưu tiên nó trong một khoảng (thời hạn hiện tại). Nhiều ảnh chạy song song xác nhận trong CÙNG
   * một đợt (khi đã có khoảng ưu tiên đang hiệu lực) chỉ tính MỘT lần: không gia hạn, không nhân đôi. Chỉ lần xác nhận đầu tiên của một đợt (đợt đầu,
   * hoặc đợt thăm dò sau khi khoảng cũ hết hạn mà fetch vẫn bị chặn) mới đặt khoảng mới và nhân đôi thời hạn cho đợt kế tiếp (tối đa 5 phút).
   */
  private confirmImageRoute() {
    const now = this.deps.now()
    if (now < this.imageRouteUntil) return
    this.imageRouteUntil = now + this.imageRouteHoldMs
    this.imageRouteHoldMs = Math.min(Math.max(this.imageRouteHoldMs * 2, 1), MAX_IMAGE_ROUTE_HOLD_MS)
  }

  private async loadViaFetch(info: ImageUrlInfo, signal: AbortSignal): Promise<LoadedImage> {
    const response = await guard(this.deps.fetchImage(info.url, signal), signal)
    if (!response.ok) throw httpError(response.status)
    const type = response.headers.get('content-type') ?? ''
    if (type && !/^image\//i.test(type) && !/octet-stream/i.test(type)) {
      throw new PreloadError('bad_content', `Loại nội dung không phải ảnh: ${type}`, { retryable: true })
    }
    const blob = await guard(response.blob(), signal)
    if (blob.size === 0) throw new PreloadError('bad_content', 'Ảnh rỗng.', { retryable: true })
    if (blob.size > this.opts.maxImageBytes) throw new PreloadError('too_large', 'Ảnh quá lớn.', { retryable: false })
    const objectUrl = this.deps.createObjectURL(blob)
    try {
      const size = await this.decode(objectUrl, signal, 'decode')
      return { url: objectUrl, width: size.width || info.width, height: size.height || info.height, route: 'blob' }
    } catch (error) {
      this.deps.revokeObjectURL(objectUrl)
      throw error
    }
  }

  private async loadViaImage(info: ImageUrlInfo, signal: AbortSignal): Promise<LoadedImage> {
    // Hỏng ở đường này = không có thông tin gì thêm: coi là lỗi mạng; xin URL mới vì URL có thể đã hết hạn.
    const size = await this.decode(info.url, signal, 'network', true)
    return { url: info.url, width: size.width || info.width, height: size.height || info.height, route: 'image', expiresAt: info.expiresAt }
  }

  private async decode(url: string, signal: AbortSignal, kind: PreloadFailureKind, reissue = false) {
    try {
      return await guard(this.deps.decodeImage(url, signal), signal)
    } catch (error) {
      if (signal.aborted || error instanceof PreloadError) throw error
      throw new PreloadError(kind, 'Không giải mã được ảnh.', { retryable: true, reissue })
    }
  }

  // ── nội bộ: làm mới URL ký ──

  /** Xin URL MỚI cho `ref`; các yêu cầu cách nhau < 100 ms được gộp thành một lượt xin (nhiều ảnh cùng lỗi khi một trang mount). */
  private requestFreshUrl(ref: string): Promise<ImageUrlInfo | null> {
    return new Promise((resolve) => {
      const list = this.refreshWaiters.get(ref) ?? []
      list.push(resolve)
      this.refreshWaiters.set(ref, list)
      this.refreshTimer ??= setTimeout(() => void this.flushFreshUrls(), REFRESH_BATCH_MS)
    })
  }

  private async flushFreshUrls() {
    this.refreshTimer = undefined
    const waiters = this.refreshWaiters
    this.refreshWaiters = new Map()
    const batch = [...waiters.keys()]
    if (batch.length === 0) return
    let failed = false
    try {
      for (const ref of batch) this.urls.delete(ref) // bỏ URL đang nhớ: buộc xin mới
      await this.issue(batch)
    } catch {
      failed = true // mất mạng/hủy/hết giờ: mọi người đang chờ nhận "không có"
    }
    for (const [ref, list] of waiters) {
      const info = failed ? null : (this.urls.get(ref) ?? null)
      for (const resolve of list) resolve(info)
    }
  }

  private async doRefresh(ref: string): Promise<LoadedImage | undefined> {
    const generation = this.generation
    const signal = this.abort.signal
    const info = await this.requestFreshUrl(ref)
    if (generation !== this.generation) return undefined
    const now = this.deps.now()
    if (!info) {
      this.refreshBlocked.set(ref, now + REFRESH_FAILURE_COOLDOWN_MS)
      return undefined
    }
    let next: LoadedImage
    try {
      if (now < this.imageRouteUntil) next = this.imageRouteEntry(info) // nghi chặn CORS: giữ URL ký, không tải trước (tránh tải hai lần)
      else {
        // Thử fetch → blob: nếu chạy được thì ảnh không còn phụ thuộc URL ký (hết hạn thôi lo). TypeError = nghi chặn CORS → URL ký.
        try {
          next = await this.withTimeout(signal, (s) => this.loadViaFetch(info, s))
          this.noteFetchOk()
        } catch (error) {
          if (signal.aborted || !(error instanceof TypeError)) throw error
          next = this.imageRouteEntry(info)
        }
      }
    } catch (error) {
      if (generation !== this.generation) return undefined
      // URL MỚI mà kho ảnh vẫn từ chối (400/401/403) hoặc báo không có (404): không phải hết hạn → không xin lại cho tới khi URL đó hết hạn.
      const rejected = error instanceof PreloadError && (error.kind === 'expired' || error.kind === 'not_found')
      this.refreshBlocked.set(ref, rejected ? (info.expiresAt ?? now + MIN_REFRESH_INTERVAL_MS * 10) : now + REFRESH_FAILURE_COOLDOWN_MS)
      return undefined
    }
    if (generation !== this.generation) {
      // Đã dispose trong lúc làm mới: không để lại blob: URL nào.
      if (next.route === 'blob') this.deps.revokeObjectURL(next.url)
      return undefined
    }
    this.results.set(ref, next)
    if (next.route === 'image') this.refreshedImages.set(ref, { url: next.url, at: now })
    else this.refreshedImages.delete(ref)
    return next
  }

  private imageRouteEntry(info: ImageUrlInfo): LoadedImage {
    return { url: info.url, width: info.width, height: info.height, route: 'image', expiresAt: info.expiresAt }
  }

  /** Chạy `task` với giới hạn thời gian của MỘT lần thử; hủy khi engine bị dispose. */
  private async withTimeout<T>(parent: AbortSignal, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const ctl = new AbortController()
    const onAbort = () => ctl.abort(abortReason(parent))
    parent.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => ctl.abort(timeoutError()), this.opts.attemptTimeoutMs)
    try {
      return await task(ctl.signal)
    } finally {
      clearTimeout(timer)
      parent.removeEventListener('abort', onAbort)
    }
  }

  // ── nội bộ: xin URL theo lô ──

  private validUrl(ref: string): ImageUrlInfo | null | undefined {
    const info = this.urls.get(ref)
    if (info === undefined || info === null) return info
    if (info.expiresAt !== undefined && info.expiresAt - this.deps.now() < this.opts.urlSafetyMs) return undefined
    return info
  }

  private async urlFor(ref: string, signal: AbortSignal): Promise<ImageUrlInfo | null> {
    const hit = this.validUrl(ref)
    if (hit !== undefined) return hit
    const inflight = this.issuing.get(ref)
    if (inflight) {
      try {
        await guard(inflight, signal)
      } catch (error) {
        // Lô xin URL cũ bị hủy vì tạm dừng (không phải lỗi của lần thử này): tự xin lại. Mọi lỗi khác (kể cả hủy của chính lần thử) ném tiếp.
        if (signal.aborted || !(error instanceof PausedSignal)) throw error
      }
      const again = this.validUrl(ref)
      if (again !== undefined) return again
    }
    const batch = [ref]
    for (const next of this.queue) {
      if (batch.length >= this.opts.urlLookahead) break
      if (this.validUrl(next) !== undefined || this.issuing.has(next)) continue
      batch.push(next)
    }
    const promise = this.issue(batch)
    for (const r of batch) this.issuing.set(r, promise)
    await guard(promise, signal)
    return this.urls.get(ref) ?? null
  }

  private issue(batch: string[]): Promise<void> {
    const generation = this.generation
    const engineSignal = this.abort.signal
    const pauseSignal = this.pauseAbort.signal
    const ctl = new AbortController()
    const onAbort = () => ctl.abort(abortReason(engineSignal))
    const onPause = () => ctl.abort(abortReason(pauseSignal))
    engineSignal.addEventListener('abort', onAbort, { once: true })
    pauseSignal.addEventListener('abort', onPause, { once: true })
    const timer = setTimeout(() => ctl.abort(timeoutError()), this.opts.attemptTimeoutMs)
    const promise = (async () => {
      const issued = await guard(this.deps.issueUrls(batch, ctl.signal), ctl.signal)
      if (generation !== this.generation) return
      for (const r of batch) this.urls.set(r, issued.get(r) ?? null)
    })()
    const cleanup = () => {
      clearTimeout(timer)
      engineSignal.removeEventListener('abort', onAbort)
      pauseSignal.removeEventListener('abort', onPause)
      for (const r of batch) if (this.issuing.get(r) === promise) this.issuing.delete(r)
    }
    promise.then(cleanup, cleanup)
    return promise
  }
}
