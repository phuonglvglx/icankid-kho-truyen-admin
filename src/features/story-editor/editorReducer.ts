import { arrayMove } from '@dnd-kit/sortable'
import type { Story, StoryBlock, StoryPage } from '@/types/story'
import { makeLocalId } from '@/utils/id'

interface SavedSnapshot {
  title: string
  pages: StoryPage[]
}

export interface EditorState {
  title: string
  pages: StoryPage[]
  /** Bản đã lưu gần nhất; khác bản hiện tại nghĩa là có thay đổi chưa lưu. */
  saved: SavedSnapshot
}

export type EditorAction =
  | { type: 'set-title'; title: string }
  | { type: 'add-page' }
  | { type: 'delete-page'; pageIndex: number }
  | { type: 'duplicate-page'; pageIndex: number }
  | { type: 'move-page'; pageIndex: number; direction: -1 | 1 }
  | { type: 'add-text'; pageIndex: number }
  | { type: 'add-image'; pageIndex: number; imageUrl: string; alt: string }
  | { type: 'update-text'; pageIndex: number; blockId: string; content: string }
  | { type: 'update-image'; pageIndex: number; blockId: string; imageUrl?: string; alt?: string }
  | { type: 'delete-block'; pageIndex: number; blockId: string }
  | { type: 'move-block'; pageIndex: number; blockId: string; direction: -1 | 1 }
  | { type: 'move-block-to-page'; fromPageIndex: number; blockId: string; toPageIndex: number }
  | { type: 'reorder-blocks'; pageIndex: number; activeId: string; overId: string }
  | { type: 'mark-saved'; title: string; pages: StoryPage[] }
  /** Thay toàn bộ nội dung đang soạn (ví dụ sau khi đặt lại bản nháp từ bản xuất bản). */
  | { type: 'reset'; story: Pick<Story, 'title' | 'pages'> }

export const isDirty = (state: EditorState) =>
  state.pages !== state.saved.pages || state.title !== state.saved.title

/** Gán lại sortOrder = vị trí trong mảng. Giữ nguyên object nếu không đổi. */
const renumber = (blocks: StoryBlock[]): StoryBlock[] =>
  blocks.map((block, index) => (block.sortOrder === index ? block : { ...block, sortOrder: index }))

const numberPages = (pages: StoryPage[]): StoryPage[] =>
  pages.map((page, index) => (page.pageNumber === index + 1 ? page : { ...page, pageNumber: index + 1 }))

/** Chuẩn hóa dữ liệu đầu vào: sắp block theo sortOrder; truyện chưa có trang thì tạo sẵn trang 1 trống. */
export function initEditorState(story: Pick<Story, 'title' | 'pages'>): EditorState {
  const pages: StoryPage[] =
    story.pages.length === 0
      ? [{ pageNumber: 1, blocks: [] }]
      : numberPages(
          story.pages.map((page) => ({
            ...page,
            blocks: renumber([...page.blocks].sort((a, b) => a.sortOrder - b.sortOrder)),
          })),
        )
  return { title: story.title, pages, saved: { title: story.title, pages } }
}

function updateBlocks(
  state: EditorState,
  pageIndex: number,
  change: (blocks: StoryBlock[]) => StoryBlock[],
): EditorState {
  const page = state.pages[pageIndex]
  if (!page) return state
  const blocks = change(page.blocks)
  if (blocks === page.blocks) return state
  const pages = state.pages.map((p, i) => (i === pageIndex ? { ...p, blocks: renumber(blocks) } : p))
  return { ...state, pages }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'set-title':
      return action.title === state.title ? state : { ...state, title: action.title }

    case 'add-page':
      return { ...state, pages: [...state.pages, { pageNumber: state.pages.length + 1, blocks: [] }] }

    case 'delete-page': {
      if (state.pages.length <= 1 || !state.pages[action.pageIndex]) return state
      return { ...state, pages: numberPages(state.pages.filter((_, i) => i !== action.pageIndex)) }
    }

    case 'duplicate-page': {
      const source = state.pages[action.pageIndex]
      if (!source) return state
      // Block mới có id mới; ảnh vẫn dùng chung tham chiếu (không nhân đôi dữ liệu ảnh).
      const copy: StoryPage = {
        pageNumber: action.pageIndex + 2,
        blocks: source.blocks.map((block) => ({ ...block, id: makeLocalId('blk') })),
      }
      const pages = [...state.pages.slice(0, action.pageIndex + 1), copy, ...state.pages.slice(action.pageIndex + 1)]
      return { ...state, pages: numberPages(pages) }
    }

    case 'move-page': {
      const to = action.pageIndex + action.direction
      if (!state.pages[action.pageIndex] || to < 0 || to >= state.pages.length) return state
      return { ...state, pages: numberPages(arrayMove(state.pages, action.pageIndex, to)) }
    }

    case 'add-text':
      return updateBlocks(state, action.pageIndex, (blocks) => [
        ...blocks,
        { id: makeLocalId('blk'), type: 'text', content: '', sortOrder: blocks.length },
      ])

    case 'add-image':
      return updateBlocks(state, action.pageIndex, (blocks) => [
        ...blocks,
        { id: makeLocalId('blk'), type: 'image', imageUrl: action.imageUrl, alt: action.alt, sortOrder: blocks.length },
      ])

    case 'update-text':
      return updateBlocks(state, action.pageIndex, (blocks) =>
        blocks.map((b) => (b.id === action.blockId && b.type === 'text' ? { ...b, content: action.content } : b)),
      )

    case 'update-image':
      return updateBlocks(state, action.pageIndex, (blocks) =>
        blocks.map((b) =>
          b.id === action.blockId && b.type === 'image'
            ? { ...b, imageUrl: action.imageUrl ?? b.imageUrl, alt: action.alt ?? b.alt }
            : b,
        ),
      )

    case 'delete-block':
      return updateBlocks(state, action.pageIndex, (blocks) => blocks.filter((b) => b.id !== action.blockId))

    case 'move-block':
      return updateBlocks(state, action.pageIndex, (blocks) => {
        const from = blocks.findIndex((b) => b.id === action.blockId)
        const to = from + action.direction
        if (from === -1 || to < 0 || to >= blocks.length) return blocks
        return arrayMove(blocks, from, to)
      })

    case 'move-block-to-page': {
      const { fromPageIndex, toPageIndex, blockId } = action
      const fromPage = state.pages[fromPageIndex]
      const toPage = state.pages[toPageIndex]
      const block = fromPage?.blocks.find((b) => b.id === blockId)
      if (!fromPage || !toPage || !block || fromPageIndex === toPageIndex) return state
      const pages = state.pages.map((page, i) => {
        if (i === fromPageIndex) return { ...page, blocks: renumber(page.blocks.filter((b) => b.id !== blockId)) }
        if (i === toPageIndex) return { ...page, blocks: renumber([...page.blocks, block]) }
        return page
      })
      return { ...state, pages }
    }

    case 'reorder-blocks':
      return updateBlocks(state, action.pageIndex, (blocks) => {
        const from = blocks.findIndex((b) => b.id === action.activeId)
        const to = blocks.findIndex((b) => b.id === action.overId)
        if (from === -1 || to === -1 || from === to) return blocks
        return arrayMove(blocks, from, to)
      })

    case 'mark-saved':
      return { ...state, saved: { title: action.title, pages: action.pages } }

    case 'reset':
      return initEditorState(action.story)
  }
}
