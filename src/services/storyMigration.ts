import type { Story, StoryRecord } from '@/types/story'

/**
 * Chuyển một Story theo cấu trúc CŨ (một bản duy nhất; status 'published' nghĩa là đang hiển thị cho bé)
 * sang StoryRecord (bản nháp + bản xuất bản tách biệt).
 *
 * Quy tắc bảo toàn dữ liệu:
 * - Truyện đã xuất bản: nội dung cũ trở thành CẢ bản xuất bản LẪN bản nháp (hai bản độc lập, giống nhau).
 *   Bé tiếp tục thấy đúng nội dung đang hiển thị; không có nội dung nháp nào ghi đè lên bản xuất bản.
 * - Truyện chưa xuất bản: chỉ có bản nháp, published = null.
 * Hàm thuần: không đọc/ghi bộ nhớ, không sửa dữ liệu đầu vào.
 */
export function storyToRecord(story: Story): StoryRecord {
  const content = {
    title: story.title,
    description: story.description,
    pages: structuredClone(story.pages),
  }
  return {
    id: story.id,
    category: story.category,
    coverImage: story.coverImage,
    status: story.status,
    draft: content,
    draftUpdatedAt: story.updatedAt,
    published:
      story.status === 'published'
        ? { ...structuredClone(content), publishedAt: story.updatedAt }
        : null,
  }
}

export const migrateV1Stories = (stories: Story[]): StoryRecord[] => stories.map(storyToRecord)
