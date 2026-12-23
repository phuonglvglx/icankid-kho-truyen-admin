import { useRouteError } from 'react-router-dom'
import { LinkButton } from '@/components/Button'
import { ErrorState } from '@/components/ErrorState'

/** Lưới an toàn: lỗi không lường trước trong một trang sẽ hiện màn hình này thay vì trang trắng. */
export function RouteErrorPage() {
  const error = useRouteError()
  if (import.meta.env.DEV) console.error(error)
  return (
    <div className="p-6">
      <ErrorState
        message="Trang này gặp sự cố. Bé quay lại trang chủ rồi thử lại nhé!"
        onRetry={() => window.location.reload()}
        action={
          <LinkButton to="/" variant="white">
            Về trang chủ
          </LinkButton>
        }
      />
    </div>
  )
}
