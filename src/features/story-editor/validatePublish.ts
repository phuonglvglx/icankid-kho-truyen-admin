import { hasImage } from '@/services/imageService'
import { isManagedImageRef } from '@/services/imageStore'
import type { StoryPage } from '@/types/story'
import { coverProblem } from './coverRules'

const MAX_LISTED = 8
const PROBE_TIMEOUT_MS = 8000

/** Thử tải một ảnh tĩnh để biết có dùng được không. */
function probeImage(src: string): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image()
    const timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS)
    image.onload = () => {
      clearTimeout(timer)
      resolve(true)
    }
    image.onerror = () => {
      clearTimeout(timer)
      resolve(false)
    }
    image.src = src
  })
}

async function imageIsUsable(src: string): Promise<boolean> {
  if (!src.trim()) return false
  if (isManagedImageRef(src)) return hasImage(src).catch(() => false)
  return probeImage(src)
}

/**
 * Kiểm tra truyện trước khi xuất bản. Trả về danh sách lỗi (tiếng Việt); rỗng nghĩa là có thể xuất bản.
 * Kiểm tra: tên truyện, ảnh bìa (phải là hình có trong truyện), truyện có nội dung, trang trống, đoạn văn trống, ảnh thiếu/hỏng.
 */
export async function checkPublishReadiness(title: string, pages: StoryPage[], coverImage?: string): Promise<string[]> {
  const problems: string[] = []
  if (!title.trim()) problems.push('Truyện chưa có tên.')
  const cover = coverImage ? coverProblem(coverImage, pages) : null
  if (cover) problems.push(cover)

  if (pages.reduce((sum, page) => sum + page.blocks.length, 0) === 0) {
    problems.push('Truyện chưa có nội dung. Hãy thêm đoạn văn hoặc hình ảnh.')
  } else {
    for (const page of pages) {
      if (page.blocks.length === 0) {
        problems.push(`Trang ${page.pageNumber} đang trống. Hãy thêm nội dung hoặc xóa trang này.`)
      }
      if (page.blocks.some((b) => b.type === 'text' && !b.content.trim())) {
        problems.push(`Trang ${page.pageNumber} còn đoạn văn trống.`)
      }
    }
  }

  const images = pages.flatMap((page) =>
    page.blocks.flatMap((block) => (block.type === 'image' ? [{ page: page.pageNumber, block }] : [])),
  )
  const usable = await Promise.all(images.map(({ block }) => imageIsUsable(block.imageUrl)))
  images.forEach(({ page, block }, index) => {
    if (!usable[index]) problems.push(`Trang ${page}: hình “${block.alt || 'không tên'}” bị thiếu hoặc không tải được.`)
  })

  if (problems.length <= MAX_LISTED) return problems
  return [...problems.slice(0, MAX_LISTED), `…và ${problems.length - MAX_LISTED} vấn đề khác.`]
}
