import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { IS_SUPABASE } from '@/config/dataSource'
import { DEMO_ACCESS_CODE } from './mock-data'
import { useAccess } from './useAccess'
import './login.css'

interface AccessCodeFormProps {
  onSuccess: () => void
  /** Hình minh họa nền của khung 16:9 (ô nhập và nút được đặt chồng lên đúng chỗ đã vẽ sẵn trong hình). */
  artwork: ReactNode
  /** Đang kiểm tra phiên cũ: khóa ô nhập và hiện lời nhắn chờ. */
  busy?: boolean
  /** Phiên cũ đã hết hạn: hiện lời nhắn nhập lại mã. */
  expired?: boolean
}

/**
 * Form nhập mã truy cập. Chế độ Supabase: mã được gửi tới Edge Function kiểm tra ở máy chủ (có giới hạn số lần thử);
 * chế độ demo local: so với mã demo cố định.
 * Giao diện: hình minh họa 16:9 + ô nhập/nút thật đặt chồng đúng vị trí. Mọi thông báo nằm dưới khung, không che hình.
 */
export function AccessCodeForm({ onSuccess, artwork, busy = false, expired = false }: AccessCodeFormProps) {
  const { signIn } = useAccess()
  const inputId = useId()
  const errorId = useId()
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  /** Số giây còn phải chờ khi máy chủ chặn vì thử sai nhiều lần. */
  const [cooldown, setCooldown] = useState(0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setInterval(() => setCooldown((n) => Math.max(0, n - 1)), 1000)
    return () => clearInterval(timer)
  }, [cooldown > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (checking || busy) return
    if (!code.trim()) {
      setError('Bé hãy nhập mã truy cập nhé!')
      return
    }
    setError(null)
    setChecking(true)
    try {
      const result = await signIn(code)
      if (result.ok) {
        onSuccess()
      } else if (result.reason === 'rate_limited') {
        setCooldown(result.retryAfterSeconds ?? 60)
        setError('Bé thử nhiều lần rồi. Bé chờ một chút rồi thử lại nhé!')
      } else {
        // Cố ý KHÔNG nói rõ mã sai hay nhóm đang tạm nghỉ
        setError('Mã chưa đúng rồi. Bé nhờ bố mẹ hoặc cô giáo kiểm tra lại mã nhé!')
      }
    } catch {
      setError('Có lỗi xảy ra rồi. Bé thử lại sau một chút nhé!')
    } finally {
      setChecking(false)
    }
  }

  const status = busy
    ? 'Đang kiểm tra, bé chờ một chút nhé…'
    : checking
      ? 'Đang kiểm tra mã…'
      : cooldown > 0
        ? 'Bé chờ một chút rồi thử lại nhé…'
        : null

  return (
    <form onSubmit={handleSubmit} noValidate aria-busy={checking || busy} className="login-form">
      <div className="login-stage">
        {artwork}
        <div className="login-card">
          <label htmlFor={inputId} className="login-card-label">
            Mã truy cập của bé
          </label>
          <div className="login-fields">
            <input
              id={inputId}
              type="text"
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                if (error) setError(null)
              }}
              disabled={busy}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="Nhập mã ở đây"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="login-input"
            />
            <button type="submit" className="login-submit" aria-label="Vào thư viện truyện" disabled={checking || busy || cooldown > 0}>
              Vào thư viện!
            </button>
          </div>
        </div>
      </div>

      <div className="login-feedback">
        {expired && !error && !status && (
          <p role="status" className="login-message login-message--notice">
            Phiên của bé đã hết hạn. Bé nhập lại mã để vào tiếp nhé!
          </p>
        )}
        {status && !error && (
          <p role="status" className="login-message login-message--status">
            {status}
            {cooldown > 0 && !checking && !busy && <span aria-hidden="true"> ({cooldown} giây)</span>}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="login-message login-message--error">
            <span aria-hidden="true">🙈 </span>
            {error}
            {cooldown > 0 && <span aria-hidden="true"> (còn {cooldown} giây)</span>}
          </p>
        )}
        {import.meta.env.DEV && !IS_SUPABASE && !error && (
          <p className="login-demo">
            Bản chạy thử: mã demo là{' '}
            <button type="button" onClick={() => setCode(DEMO_ACCESS_CODE)}>
              {DEMO_ACCESS_CODE}
            </button>{' '}
            (bấm để điền sẵn)
          </p>
        )}
      </div>
    </form>
  )
}
