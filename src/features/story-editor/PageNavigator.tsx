import { Button } from '@/components/Button'
import type { StoryPage } from '@/types/story'

interface PageNavigatorProps {
  pages: StoryPage[]
  currentIndex: number
  onSelect: (index: number) => void
  onAddPage: () => void
}

/** Dải chọn trang của Preview Editor (cuộn ngang trên điện thoại). */
export function PageNavigator({ pages, currentIndex, onSelect, onAddPage }: PageNavigatorProps) {
  return (
    <nav aria-label="Các trang của truyện" className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-2">
      {pages.map((page, index) => {
        const active = index === currentIndex
        return (
          <button
            key={page.pageNumber}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => onSelect(index)}
            className={`inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full border-2 border-ink/20 px-4 font-display font-bold transition focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum ${
              active ? 'bg-lime shadow-toy-sm' : 'bg-white hover:bg-butter'
            }`}
          >
            Trang {page.pageNumber}
            <span className="rounded-full bg-ink/10 px-2 text-sm tabular-nums" aria-label={`${page.blocks.length} khối`}>
              {page.blocks.length}
            </span>
          </button>
        )
      })}
      <Button variant="green" size="sm" onClick={onAddPage} className="shrink-0">
        + Thêm trang
      </Button>
    </nav>
  )
}
