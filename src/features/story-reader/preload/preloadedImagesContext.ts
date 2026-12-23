import { createContext, useContext } from 'react'
import type { PreloadedImageLookup } from './storyImagePreloader'

/**
 * Ảnh đã preload của truyện đang đọc. CHỈ trình đọc của bé cung cấp giá trị này; không có provider (ví dụ Preview
 * Editor của admin) thì StoryBlock giữ nguyên đường tải ảnh cũ.
 */
export const PreloadedImagesContext = createContext<PreloadedImageLookup | null>(null)
export const usePreloadedImages = () => useContext(PreloadedImagesContext)
