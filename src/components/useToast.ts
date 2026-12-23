import { useContext } from 'react'
import { ToastContext } from './toast-context'

export function useToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast phải được dùng bên trong <ToastProvider>')
  return {
    info: (message: string) => context.show('info', message),
    success: (message: string) => context.show('success', message),
    error: (message: string) => context.show('error', message),
  }
}
