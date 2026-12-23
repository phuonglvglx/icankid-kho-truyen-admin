import { mockStories } from '@/features/stories/mock-data'
import type { AdminStory, Story, StoryBlock, StoryContent, StoryPage, StoryRecord, StoryStatus } from '@/types/story'
import { InvalidStateError, NotFoundError, StorageError, StoryIdTakenError } from './errors'
import { migrateV1Stories, storyToRecord } from './storyMigration'
import type { DraftUpdate, NewStoryInput, StoryRepository, WorkflowStatus } from './storyRepository'

/**
 * Lưu truyện bằng localStorage, chỉ chứa văn bản/metadata (ảnh nằm ở IndexedDB, xem localImageStore).
 *
 * Định dạng hiện tại (version 2): { version: 2, savedAt, stories: StoryRecord[] } dưới khóa "icankid.stories".
 * - Chưa có dữ liệu → dùng dữ liệu mẫu (mock-data) và CHỈ ghi khi có chỉnh sửa đầu tiên.
 * - Dữ liệu version 1 (một bản duy nhất) được nâng cấp: bản gốc luôn được sao lưu trước ("…v1-backup"),
 *   nội dung đang xuất bản được giữ nguyên làm bản xuất bản (xem storyMigration).
 * - Dữ liệu không đọc/chuyển đổi được → KHÔNG xóa: bản gốc được sao lưu sang "…corrupt", app tạm dùng dữ liệu
 *   mẫu và báo cho admin (xem getDataNotices).
 * - Mỗi thao tác đọc-sửa-ghi chạy đồng bộ (trước mọi await) nên không bị xen kẽ giữa các lần lưu liên tiếp.
 */

const STORAGE_KEY = 'icankid.stories'
const CORRUPT_KEY = `${STORAGE_KEY}.corrupt`
const V1_BACKUP_KEY = `${STORAGE_KEY}.v1-backup`
const NOTICES_DISMISSED_KEY = 'icankid.notices.dismissed'
const SCHEMA_VERSION = 2
/** Mô phỏng độ trễ mạng để giao diện có trạng thái loading/đang lưu như khi dùng Supabase. Dữ liệu được ghi NGAY, trước khi chờ. */
const LATENCY_MS = 150
const delay = () => new Promise<void>((resolve) => setTimeout(resolve, LATENCY_MS))

const STATUSES: readonly StoryStatus[] = ['draft', 'processing', 'review', 'published']

// ───────────── Kiểm tra cấu trúc dữ liệu đọc từ bộ nhớ ─────────────
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function isBlock(value: unknown): value is StoryBlock {
  if (!isObject(value) || typeof value.id !== 'string' || typeof value.sortOrder !== 'number') return false
  if (value.type === 'text') return typeof value.content === 'string'
  if (value.type === 'image') return typeof value.imageUrl === 'string' && typeof value.alt === 'string'
  return false
}

const isPage = (value: unknown): value is StoryPage =>
  isObject(value) && typeof value.pageNumber === 'number' && Array.isArray(value.blocks) && value.blocks.every(isBlock)

const isContent = (value: unknown): value is StoryContent =>
  isObject(value) &&
  typeof value.title === 'string' &&
  typeof value.description === 'string' &&
  Array.isArray(value.pages) &&
  value.pages.every(isPage)

const hasBaseFields = (value: Record<string, unknown>) =>
  ['id', 'coverImage', 'category'].every((key) => typeof value[key] === 'string') &&
  STATUSES.includes(value.status as StoryStatus)

/** Story theo cấu trúc CŨ (version 1). */
const isLegacyStory = (value: unknown): value is Story =>
  isObject(value) &&
  hasBaseFields(value) &&
  ['title', 'description', 'updatedAt'].every((key) => typeof value[key] === 'string') &&
  Array.isArray(value.pages) &&
  value.pages.every(isPage)

const isRecord = (value: unknown): value is StoryRecord =>
  isObject(value) &&
  hasBaseFields(value) &&
  isContent(value.draft) &&
  typeof value.draftUpdatedAt === 'string' &&
  (value.published === null ||
    (isContent(value.published) && typeof (value.published as unknown as { publishedAt?: unknown }).publishedAt === 'string')) &&
  // bất biến: published ⇔ status 'published'
  (value.status === 'published') === (value.published !== null)

const seed = (): StoryRecord[] => mockStories.map(storyToRecord)

/** So sánh nội dung không phụ thuộc thứ tự khóa. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}
const contentOf = (content: StoryContent): StoryContent => ({
  title: content.title,
  description: content.description,
  pages: content.pages,
})
const sameContent = (a: StoryContent, b: StoryContent) => canonical(contentOf(a)) === canonical(contentOf(b))

// ───────────── Đọc / ghi ─────────────
function writeRecords(records: StoryRecord[]) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: SCHEMA_VERSION, savedAt: new Date().toISOString(), stories: records }),
    )
  } catch (error) {
    const quota = error instanceof DOMException && error.name === 'QuotaExceededError'
    throw new StorageError(
      quota
        ? 'Bộ nhớ trình duyệt đã đầy nên chưa lưu được. Hãy xóa bớt truyện hoặc ảnh không dùng.'
        : 'Trình duyệt không cho phép lưu dữ liệu (có thể đang bật chế độ riêng tư hoặc chặn lưu trữ).',
      { cause: error },
    )
  }
}

/** Nâng cấp dữ liệu version 1: sao lưu bản gốc TRƯỚC, rồi mới ghi version 2. Lỗi giữa chừng thì giữ nguyên bản gốc. */
function upgradeFromV1(raw: string, legacy: Story[]): StoryRecord[] {
  const records = migrateV1Stories(legacy)
  try {
    const backupKey = localStorage.getItem(V1_BACKUP_KEY) === null ? V1_BACKUP_KEY : `${V1_BACKUP_KEY}.${Date.now()}`
    localStorage.setItem(backupKey, raw)
    writeRecords(records)
  } catch {
    // Không ghi được (đầy bộ nhớ…): vẫn dùng bản đã chuyển đổi trong bộ nhớ, bản gốc còn nguyên, lần sau thử lại.
  }
  return records
}

interface LoadOptions {
  /** Ném lỗi thay vì lặng lẽ dùng dữ liệu mẫu khi không đọc chắc chắn được (dùng cho việc dọn ảnh). */
  strict?: boolean
}

function load({ strict = false }: LoadOptions = {}): StoryRecord[] {
  let raw: string | null
  try {
    raw = localStorage.getItem(STORAGE_KEY)
  } catch (error) {
    if (strict) throw new StorageError('Không đọc được dữ liệu truyện trong trình duyệt.', { cause: error })
    return seed() // trình duyệt chặn localStorage: chỉ đọc được dữ liệu mẫu; ghi sẽ báo lỗi
  }
  if (raw === null) return seed()

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  if (isObject(parsed) && Array.isArray(parsed.stories)) {
    if (parsed.version === SCHEMA_VERSION && parsed.stories.every(isRecord)) return parsed.stories
    if (parsed.version === 1 && parsed.stories.every(isLegacyStory)) return upgradeFromV1(raw, parsed.stories)
  }

  if (strict) throw new StorageError('Dữ liệu truyện đang lưu không đọc được hoặc có cấu trúc lạ.')
  try {
    localStorage.setItem(CORRUPT_KEY, raw) // giữ nguyên bản gốc
  } catch {
    // không sao lưu được thì thôi
  }
  return seed()
}

// ───────────── Dựng bản xem từ bản ghi ─────────────
const clone = <T>(value: T): T => structuredClone(value)

function toReaderStory(record: StoryRecord): Story {
  const published = record.published
  if (!published) throw new NotFoundError('Không tìm thấy truyện này')
  return clone({
    id: record.id,
    title: published.title,
    description: published.description,
    coverImage: record.coverImage,
    category: record.category,
    status: 'published' as const,
    pages: published.pages,
    updatedAt: published.publishedAt,
  })
}

function toAdminStory(record: StoryRecord): AdminStory {
  return clone({
    id: record.id,
    title: record.draft.title,
    description: record.draft.description,
    coverImage: record.coverImage,
    category: record.category,
    status: record.status,
    pages: record.draft.pages,
    updatedAt: record.draftUpdatedAt,
    hasPublished: record.published !== null,
    publishedAt: record.published?.publishedAt ?? null,
    hasUnpublishedChanges: record.published !== null && !sameContent(record.draft, record.published),
  })
}

/** Đọc-sửa-ghi một bản ghi, hoàn toàn đồng bộ. */
function mutate(id: string, change: (record: StoryRecord) => StoryRecord): StoryRecord {
  const records = load()
  const index = records.findIndex((r) => r.id === id)
  if (index === -1) throw new NotFoundError('Không tìm thấy truyện này')
  const updated = change(records[index])
  writeRecords(records.map((r, i) => (i === index ? updated : r)))
  return updated
}

const blockCount = (content: StoryContent) => content.pages.reduce((sum, page) => sum + page.blocks.length, 0)

export class LocalStoryRepository implements StoryRepository {
  async listPublishedStories(): Promise<Story[]> {
    const records = load()
    await delay()
    return records.filter((r) => r.published !== null).map(toReaderStory)
  }

  async getPublishedStory(id: string): Promise<Story> {
    const record = load().find((r) => r.id === id)
    await delay()
    if (!record) throw new NotFoundError('Không tìm thấy truyện này')
    return toReaderStory(record) // ném NotFoundError nếu chưa xuất bản
  }

  async listStories(): Promise<AdminStory[]> {
    const records = load()
    await delay()
    return records.map(toAdminStory)
  }

  async getStory(id: string): Promise<AdminStory> {
    const record = load().find((r) => r.id === id)
    await delay()
    if (!record) throw new NotFoundError('Không tìm thấy truyện này')
    return toAdminStory(record)
  }

  async updateDraft(id: string, update: DraftUpdate): Promise<AdminStory> {
    const record = mutate(id, (current) => ({
      ...current,
      draft: {
        title: update.title ?? current.draft.title,
        description: update.description ?? current.draft.description,
        pages: update.pages !== undefined ? clone(update.pages) : current.draft.pages,
      },
      draftUpdatedAt: new Date().toISOString(),
      // cố ý KHÔNG đụng tới `status` và `published`
    }))
    await delay()
    return toAdminStory(record)
  }

  async publish(id: string): Promise<AdminStory> {
    const record = mutate(id, (current) => {
      if (!current.draft.title.trim()) throw new InvalidStateError('Không thể xuất bản: truyện chưa có tên.')
      if (blockCount(current.draft) === 0) throw new InvalidStateError('Không thể xuất bản: truyện chưa có nội dung.')
      return {
        ...current,
        status: 'published',
        published: { ...clone(contentOf(current.draft)), publishedAt: new Date().toISOString() },
      }
    })
    await delay()
    return toAdminStory(record)
  }

  async unpublish(id: string): Promise<AdminStory> {
    const record = mutate(id, (current) => ({
      ...current,
      status: current.status === 'published' ? 'draft' : current.status,
      published: null,
    }))
    await delay()
    return toAdminStory(record)
  }

  async resetDraftToPublished(id: string): Promise<AdminStory> {
    const record = mutate(id, (current) => {
      if (!current.published) throw new InvalidStateError('Truyện này chưa từng xuất bản nên không có bản để lấy lại.')
      return {
        ...current,
        draft: clone(contentOf(current.published)),
        draftUpdatedAt: new Date().toISOString(),
      }
    })
    await delay()
    return toAdminStory(record)
  }

  async createDraftStory(input: NewStoryInput): Promise<AdminStory> {
    const records = load()
    if (records.some((r) => r.id === input.id)) throw new StoryIdTakenError(input.id)
    const now = new Date().toISOString()
    const record: StoryRecord = {
      id: input.id,
      category: input.category,
      coverImage: input.coverImage,
      status: 'processing',
      draft: { title: input.title.trim() || 'Chưa đặt tên', description: input.description, pages: [] },
      draftUpdatedAt: now,
      published: null,
    }
    writeRecords([...records, record])
    await delay()
    return toAdminStory(record)
  }

  async setWorkflowStatus(id: string, status: WorkflowStatus): Promise<void> {
    mutate(id, (current) => {
      if (current.status === 'published' || current.published !== null) {
        throw new InvalidStateError('Truyện đang xuất bản: không đổi trạng thái quy trình được. Hãy gỡ xuất bản trước.')
      }
      return { ...current, status }
    })
    await delay()
  }

  async setCoverImage(id: string, coverImage: string): Promise<void> {
    mutate(id, (current) => ({ ...current, coverImage }))
    await delay()
  }

  async discardStory(id: string): Promise<void> {
    const records = load()
    const target = records.find((r) => r.id === id)
    if (!target) throw new NotFoundError('Không tìm thấy truyện này')
    if (target.status === 'published' || target.published !== null) {
      throw new InvalidStateError('Truyện đang xuất bản nên không xóa được. Hãy gỡ xuất bản trước.')
    }
    writeRecords(records.filter((r) => r.id !== id))
    await delay()
  }

  async listReferencedImages(): Promise<ReadonlySet<string>> {
    const records = load({ strict: true })
    const refs = new Set<string>()
    for (const record of records) {
      refs.add(record.coverImage)
      for (const content of [record.draft, record.published]) {
        for (const page of content?.pages ?? []) {
          for (const block of page.blocks) if (block.type === 'image') refs.add(block.imageUrl)
        }
      }
    }
    return refs
  }
}

// ───────────── Dành cho công cụ demo ─────────────

/** Xóa dữ liệu truyện đã lưu để quay về dữ liệu mẫu. KHÔNG xóa các bản sao lưu (v1-backup, corrupt). */
export function clearStoredStories() {
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch (error) {
    throw new StorageError('Trình duyệt không cho phép xóa dữ liệu đã lưu.', { cause: error })
  }
}

/** Dung lượng (ký tự ≈ byte) dữ liệu truyện đang lưu; 0 nếu chưa lưu gì. */
export function getStoredStoriesSize(): number {
  try {
    return localStorage.getItem(STORAGE_KEY)?.length ?? 0
  } catch {
    return 0
  }
}

export interface DataNotice {
  id: 'migrated' | 'corrupt'
  tone: 'info' | 'warning'
  message: string
}

const NOTICE_TEXT: Record<DataNotice['id'], Omit<DataNotice, 'id'>> = {
  migrated: {
    tone: 'info',
    message:
      'Dữ liệu truyện cũ đã được nâng cấp lên cấu trúc mới (bản nháp và bản xuất bản tách riêng). Mọi truyện, trang và ảnh được giữ nguyên; truyện đang xuất bản có bản nháp giống hệt bản xuất bản. Bản gốc được giữ làm bản sao lưu.',
  },
  corrupt: {
    tone: 'warning',
    message:
      'Phát hiện dữ liệu truyện đã lưu nhưng không đọc hoặc chuyển đổi được, nên đang hiển thị dữ liệu mẫu. Bản gốc được giữ nguyên trong bản sao lưu và chưa bị xóa.',
  },
}

function dismissedNotices(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(NOTICES_DISMISSED_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const backupKeys = (prefix: string): string[] => {
  const keys: string[] = []
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && (key === prefix || key.startsWith(`${prefix}.`))) keys.push(key)
    }
  } catch {
    // bỏ qua
  }
  return keys
}

/**
 * Đọc dữ liệu đã lưu một lần để kích hoạt nâng cấp (version 1 → 2) hoặc sao lưu dữ liệu không đọc được.
 * Gọi trước getDataNotices() để thông báo luôn phản ánh đúng, không phụ thuộc việc trang nào đã nạp dữ liệu.
 */
export function checkStoredData() {
  load()
}

/** Thông báo cho admin về dữ liệu cũ đã nâng cấp / dữ liệu không đọc được (chỉ những thông báo chưa bấm "Đã hiểu"). */
export function getDataNotices(): DataNotice[] {
  const dismissed = dismissedNotices()
  const found: DataNotice['id'][] = []
  if (backupKeys(V1_BACKUP_KEY).length > 0) found.push('migrated')
  if (backupKeys(CORRUPT_KEY).length > 0) found.push('corrupt')
  return found.filter((id) => !dismissed.includes(id)).map((id) => ({ id, ...NOTICE_TEXT[id] }))
}

/** Ẩn thông báo (KHÔNG xóa bản sao lưu). */
export function dismissDataNotice(id: DataNotice['id']) {
  try {
    localStorage.setItem(NOTICES_DISMISSED_KEY, JSON.stringify([...new Set([...dismissedNotices(), id])]))
  } catch {
    // không ghi được thì thông báo sẽ hiện lại, không sao
  }
}

export function hasDataBackups(): boolean {
  return backupKeys(V1_BACKUP_KEY).length + backupKeys(CORRUPT_KEY).length > 0
}

/** Xóa các bản sao lưu dữ liệu cũ. Chỉ gọi khi admin chủ động yêu cầu. */
export function clearDataBackups() {
  for (const key of [...backupKeys(V1_BACKUP_KEY), ...backupKeys(CORRUPT_KEY), NOTICES_DISMISSED_KEY]) {
    try {
      localStorage.removeItem(key)
    } catch {
      // bỏ qua
    }
  }
}
