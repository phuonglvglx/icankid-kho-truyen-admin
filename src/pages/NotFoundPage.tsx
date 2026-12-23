import { LinkButton } from '@/components/Button'
import { EmptyState } from '@/components/EmptyState'

export function NotFoundPage() {
  return (
    <div className="p-6 pt-16">
      <EmptyState
        emoji="🧭"
        title="Ôi, không tìm thấy trang này!"
        description="Có thể đường dẫn bị nhầm. Mình quay về trang chủ nhé."
        action={<LinkButton to="/">Về trang chủ</LinkButton>}
      />
    </div>
  )
}
