import { Link } from 'react-router-dom'
import { ResolvedImage } from '@/components/ResolvedImage'
import type { Story } from '@/types/story'
import { getCategory } from './categories'

/** Thẻ truyện trong thư viện: ảnh bìa + nhãn thể loại, tên, mô tả ngắn, nút "Đọc ngay". Cả thẻ là một liên kết tới truyện. */
export function StoryCard({ story }: { story: Story }) {
  return (
    <Link to={`/story/${story.id}`} className="lib-card">
      <div className="lib-cover">
        <ResolvedImage src={story.coverImage} alt="" width={800} height={600} loading="lazy" />
        <span className="lib-tag">{getCategory(story.category).label}</span>
      </div>
      <div className="lib-details">
        <h2>{story.title}</h2>
        <p>{story.description}</p>
        <span className="lib-read">Đọc ngay</span>
      </div>
    </Link>
  )
}
