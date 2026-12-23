import type { ReactNode } from 'react'
import type { Story } from '@/types/story'
import { StoryCard } from './StoryCard'

interface StoryGridProps {
  stories: Story[]
  emptyTitle: string
  emptyDescription?: string
  emptyAction?: ReactNode
}

/** Lưới thẻ truyện tự chia cột theo bề rộng; không có truyện nào thì hiện khung trống cùng phong cách. */
export function StoryGrid({ stories, emptyTitle, emptyDescription, emptyAction }: StoryGridProps) {
  if (stories.length === 0) {
    return (
      <div className="lib-state">
        <h2>{emptyTitle}</h2>
        {emptyDescription && <p>{emptyDescription}</p>}
        {emptyAction}
      </div>
    )
  }
  return (
    <ul className="lib-grid">
      {stories.map((story) => (
        <li key={story.id}>
          <StoryCard story={story} />
        </li>
      ))}
    </ul>
  )
}
