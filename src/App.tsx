import { RouterProvider } from 'react-router-dom'
import { ToastProvider } from '@/components/ToastProvider'
import { AccessProvider } from '@/features/auth/AccessProvider'
import { router } from '@/router'

export default function App() {
  return (
    <AccessProvider>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </AccessProvider>
  )
}
