import type { ReactNode } from 'react'

/** Biểu tượng nét của trang đọc truyện (màu theo currentColor, chỉ để trang trí nên ẩn khỏi trình đọc màn hình). */
function Icon({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {children}
    </svg>
  )
}

export const ArrowLeftIcon = () => (
  <Icon>
    <path d="M19 12H5M11 5l-7 7 7 7" />
  </Icon>
)

export const ArrowRightIcon = () => (
  <Icon>
    <path d="M5 12h14M13 5l7 7-7 7" />
  </Icon>
)

export const SpeakerIcon = () => (
  <Icon>
    <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
    <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
  </Icon>
)

export const PauseIcon = () => (
  <Icon>
    <path d="M8 5v14M16 5v14" strokeWidth="3.4" />
  </Icon>
)

export const PlayIcon = () => (
  <Icon>
    <path d="M7 4.5v15l12-7.5z" fill="currentColor" />
  </Icon>
)

/** Đang chuẩn bị giọng đọc: cung tròn xoay (CSS .rd-spin). */
export const WaitIcon = () => (
  <Icon className="rd-spin">
    <path d="M21 12a9 9 0 1 1-6.2-8.55" />
  </Icon>
)

export const ReplayIcon = () => (
  <Icon>
    <path d="M3 12a9 9 0 1 0 2.64-6.36L3 8.3" />
    <path d="M3 3v5.3h5.3" />
  </Icon>
)
