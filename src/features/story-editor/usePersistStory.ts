import { useCallback, useEffect, useRef, useState, type Dispatch } from 'react'
import {
  discardStory,
  publishStory,
  resetDraftToPublished,
  unpublishStory,
  updateDraft,
} from '@/services/storyService'
import type { AdminStory, StoryPage, StoryStatus } from '@/types/story'
import { isDirty, type EditorAction, type EditorState } from './editorReducer'

/** Tự động lưu sau khi ngừng chỉnh sửa chừng này thời gian. */
export const AUTOSAVE_DELAY_MS = 1200

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  /** Giữ lại bản đã lỗi để không tự thử lại liên tục khi chưa có chỉnh sửa mới. */
  | { kind: 'error'; message: string; title: string; pages: StoryPage[] }

/** Tình trạng của truyện so với bản xuất bản (không gồm nội dung đang soạn). */
export interface StoryMeta {
  status: StoryStatus
  hasPublished: boolean
  publishedAt: string | null
  hasUnpublishedChanges: boolean
}

export const metaOf = (story: AdminStory): StoryMeta => ({
  status: story.status,
  hasPublished: story.hasPublished,
  publishedAt: story.publishedAt,
  hasUnpublishedChanges: story.hasUnpublishedChanges,
})

interface Options {
  storyId: string
  initialMeta: StoryMeta
  state: EditorState
  dispatch: Dispatch<EditorAction>
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

/**
 * Lưu BẢN NHÁP của truyện đang soạn qua storyService (không biết dữ liệu nằm ở đâu):
 * - tự động lưu sau khi ngừng chỉnh sửa, và `save()` để lưu ngay. Cả hai CHỈ cập nhật bản nháp:
 *   không đổi trạng thái, không đụng tới bản xuất bản mà bé đang đọc;
 * - lưu nốt khi rời trang (đổi route, đóng/tải lại tab, ẩn tab) để không mất dữ liệu;
 * - `publish`, `unpublish`, `revertToPublished` là các thao tác tường minh, trả về thông báo lỗi hoặc null.
 */
export function usePersistStory({ storyId, initialMeta, state, dispatch }: Options) {
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })
  const [meta, setMeta] = useState<StoryMeta>(initialMeta)
  const [savedAt, setSavedAt] = useState<Date | null>(null)

  const stateRef = useRef(state)
  const mountedRef = useRef(false)
  const sequenceRef = useRef(0)
  /** Đang đặt lại bản nháp: tạm chặn lưu để không ghi đè nội dung vừa được đặt lại bằng bản soạn cũ. */
  const lockedRef = useRef(false)

  useEffect(() => {
    stateRef.current = state
  })
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const dirty = isDirty(state)

  /** Lưu bản nháp. Trả về true nếu thành công. Ghi vào kho là đồng bộ nên các lần lưu liên tiếp luôn đúng thứ tự. */
  const save = useCallback(async (): Promise<boolean> => {
    if (lockedRef.current) return false
    const snapshot = stateRef.current
    if (!isDirty(snapshot)) return true

    const sequence = ++sequenceRef.current
    if (mountedRef.current) setSaveState({ kind: 'saving' })
    try {
      const saved = await updateDraft(storyId, { title: snapshot.title.trim(), pages: snapshot.pages })
      if (mountedRef.current && sequence === sequenceRef.current) {
        dispatch({ type: 'mark-saved', title: snapshot.title, pages: snapshot.pages })
        setMeta(metaOf(saved))
        setSavedAt(new Date())
        setSaveState({ kind: 'idle' })
      }
      return true
    } catch (error) {
      if (mountedRef.current && sequence === sequenceRef.current) {
        setSaveState({
          kind: 'error',
          message: messageOf(error, 'Không lưu được.'),
          title: snapshot.title,
          pages: snapshot.pages,
        })
      }
      return false
    }
  }, [storyId, dispatch])

  /** Lưu bản nháp rồi thay bản xuất bản bằng bản nháp đó. */
  const publish = useCallback(async (): Promise<string | null> => {
    if (!(await save())) return 'Chưa lưu được bản nháp nên chưa xuất bản. Xem thông báo lỗi ở đầu trang.'
    try {
      setMeta(metaOf(await publishStory(storyId)))
      return null
    } catch (error) {
      return messageOf(error, 'Không xuất bản được.')
    }
  }, [save, storyId])

  /** Gỡ bản xuất bản: bé không đọc được nữa. Bản nháp giữ nguyên. */
  const unpublish = useCallback(async (): Promise<string | null> => {
    try {
      setMeta(metaOf(await unpublishStory(storyId)))
      return null
    } catch (error) {
      return messageOf(error, 'Không gỡ xuất bản được.')
    }
  }, [storyId])

  /** Bỏ chỉnh sửa chưa xuất bản: bản nháp = bản sao của bản xuất bản. Bản xuất bản không đổi. */
  const revertToPublished = useCallback(async (): Promise<string | null> => {
    lockedRef.current = true
    sequenceRef.current++ // bỏ qua kết quả của các lần lưu đang bay
    try {
      const reverted = await resetDraftToPublished(storyId)
      dispatch({ type: 'reset', story: reverted })
      setMeta(metaOf(reverted))
      setSavedAt(new Date())
      setSaveState({ kind: 'idle' })
      return null
    } catch (error) {
      return messageOf(error, 'Không đặt lại được bản nháp.')
    } finally {
      lockedRef.current = false
    }
  }, [storyId, dispatch])

  /**
   * Xóa truyện CHƯA xuất bản (xóa luôn PDF gốc, xem discardStory). Khóa việc lưu TRƯỚC khi xóa để lần "lưu nốt khi rời trang"
   * không ghi vào truyện vừa bị xóa. Lỗi thì mở khóa lại và trả thông báo (truyện vẫn còn nguyên); thành công thì giữ khóa.
   */
  const discard = useCallback(async (): Promise<string | null> => {
    lockedRef.current = true
    sequenceRef.current++ // bỏ qua kết quả của các lần lưu đang bay
    try {
      await discardStory(storyId)
      return null
    } catch (error) {
      lockedRef.current = false
      return messageOf(error, 'Không xóa được truyện.')
    }
  }, [storyId])

  // Tự động lưu
  useEffect(() => {
    if (!dirty || saveState.kind === 'saving') return
    if (saveState.kind === 'error' && saveState.pages === state.pages && saveState.title === state.title) return
    const timer = setTimeout(() => void save(), AUTOSAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [dirty, state.pages, state.title, saveState, save])

  // Lưu nốt khi rời trang: đổi route (unmount), đóng/tải lại tab, ẩn tab
  useEffect(() => {
    const flush = () => {
      if (isDirty(stateRef.current)) void save()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibility)
      flush()
    }
  }, [save])

  // Chỉ khi lưu LỖI mới cần hỏi trước khi đóng tab (dữ liệu chưa vào được kho)
  const hasError = saveState.kind === 'error'
  useEffect(() => {
    if (!hasError || !dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasError, dirty])

  return { save, publish, unpublish, revertToPublished, discard, saveState, meta, savedAt, dirty }
}
