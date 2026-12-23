interface ProgressBarProps {
  value: number
  max: number
  label: string
  /** 'reader': thanh mảnh xanh lá của trang đọc truyện (reader.css). */
  variant?: 'default' | 'reader'
}

/** Thanh tiến trình trang truyện, đầy dần theo số trang đã đọc. */
export function ProgressBar({ value, max, label, variant = 'default' }: ProgressBarProps) {
  const percent = max > 0 ? Math.round((value / max) * 100) : 0
  const reader = variant === 'reader'
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={`${value} trên ${max} trang`}
      className={reader ? 'rd-track' : 'h-5 w-full overflow-hidden rounded-full border-2 border-ink/20 bg-white'}
    >
      <div
        className={reader ? 'rd-fill' : 'h-full rounded-full bg-leaf transition-[width] duration-500'}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}
