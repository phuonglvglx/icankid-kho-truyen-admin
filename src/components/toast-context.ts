import { createContext } from 'react'

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastApi {
  show: (kind: ToastKind, message: string) => void
}

export const ToastContext = createContext<ToastApi | null>(null)
