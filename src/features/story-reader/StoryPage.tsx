import type { StoryPage as StoryPageData } from '@/types/story'
import { StoryBlock } from './StoryBlock'

/** Một trang truyện: hiển thị các block theo đúng thứ tự sortOrder. */
export function StoryPage({ page }: { page: Pick<StoryPageData, 'blocks'> }) {
  const blocks = [...page.blocks].sort((a, b) => a.sortOrder - b.sortOrder)

  if (blocks.length === 0) {
    return (
      <p className="rounded-3xl border-2 border-dashed border-ink/40 bg-white/70 px-5 py-10 text-center text-ink-soft">
        Trang này chưa có nội dung.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-5">
      {blocks.map((block) => (
        <StoryBlock key={block.id} block={block} />
      ))}
    </div>
  )
}
