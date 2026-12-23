import { useContext } from 'react'
import { AccessContext } from './access-context'

export function useAccess() {
  const context = useContext(AccessContext)
  if (!context) throw new Error('useAccess phải được dùng bên trong <AccessProvider>')
  return context
}
