import { createContext, useContext } from 'react'

/**
 * Ai đang xem ảnh: 'admin' (phiên Supabase Auth của quản trị viên, đọc trực tiếp từ Storage theo policy) hay
 * 'child' (phiên mã nhóm, ảnh phải xin URL ký từ Edge Function). Quyết định thật vẫn do máy chủ.
 */
export type ImageAccess = 'admin' | 'child'

export const ImageAccessContext = createContext<ImageAccess>('admin')
export const useImageAccess = () => useContext(ImageAccessContext)
