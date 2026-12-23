import { NavLink } from 'react-router-dom'
import { PUBLIC_READER_URL } from '@/config/dataSource'
import { useAdminAuth } from '@/features/auth/admin/useAdminAuth'
import { Button } from './Button'
import { Logo } from './Logo'

const NAV_ITEMS = [
  { to: '/admin', label: 'Tổng quan', emoji: '🏠', end: true },
  { to: '/admin/stories', label: 'Quản lý truyện', emoji: '📚', end: false },
  { to: '/admin/access-groups', label: 'Nhóm mã truy cập', emoji: '🔑', end: false },
]

/** Thanh menu admin: cột bên trái trên máy tính, dải cuộn ngang trên điện thoại. */
export function AdminSidebar() {
  const { state, signOut } = useAdminAuth()
  return (
    <aside className="border-b-2 border-ink/10 bg-butter lg:sticky lg:top-0 lg:h-screen lg:border-b-0 lg:border-r-2">
      <div className="flex flex-col gap-3 p-4 lg:gap-6 lg:p-5">
        <div className="flex items-center justify-between gap-3">
          <Logo to="/admin" />
        </div>
        <p className="hidden text-sm font-bold uppercase tracking-wider text-ink-soft lg:block">Khu vực quản trị</p>

        <nav aria-label="Menu quản trị" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `flex min-h-12 shrink-0 items-center gap-3 rounded-2xl border-2 px-4 font-display text-lg font-bold transition focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-plum ${
                  isActive
                    ? 'border-ink/20 bg-white shadow-toy-sm'
                    : 'border-transparent hover:border-ink/30 hover:bg-white/70'
                }`
              }
            >
              <span aria-hidden="true">{item.emoji}</span>
              <span className="whitespace-nowrap">{item.label}</span>
            </NavLink>
          ))}
        </nav>

        {state.status === 'admin' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/70 px-3 py-2 lg:flex-col lg:items-stretch">
            <p className="min-w-0 text-sm" data-testid="admin-account">
              <span className="block text-xs font-bold uppercase tracking-wider text-ink-soft">Đang đăng nhập</span>
              <span className="block truncate font-semibold">{state.email ?? 'Quản trị viên'}</span>
            </p>
            <Button variant="white" size="sm" onClick={() => void signOut()}>
              Đăng xuất
            </Button>
          </div>
        )}
        {state.status === 'local-demo' && (
          <p className="hidden rounded-2xl bg-white/70 px-3 py-2 text-xs text-ink-soft lg:block">
            Chế độ demo local: không có đăng nhập thật.
          </p>
        )}

        <a
          href={PUBLIC_READER_URL}
          target="_blank"
          rel="noreferrer"
          className="hidden rounded text-sm text-ink-soft underline decoration-dotted underline-offset-4 hover:text-ink lg:block"
        >
          ← Mở Vườn Cổ tích (trang của bé)
        </a>
      </div>
    </aside>
  )
}
