interface LoadingStateProps {
  label?: string
}

/** Ba chấm nhảy + nhãn đọc được bằng trình đọc màn hình. */
export function LoadingState({ label = 'Đang tải, bé chờ một chút nhé…' }: LoadingStateProps) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col items-center gap-4 py-16 text-center">
      <div className="flex gap-2" aria-hidden="true">
        {['bg-orange', 'bg-lime', 'bg-leaf'].map((color, i) => (
          <span
            key={color}
            className={`size-5 animate-bounce-dot rounded-full border-2 border-ink/20 ${color}`}
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
      <p className="font-display text-xl font-semibold text-ink-soft">{label}</p>
    </div>
  )
}
