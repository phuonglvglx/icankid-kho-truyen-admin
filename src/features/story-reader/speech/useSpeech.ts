import { useEffect, useState, useSyncExternalStore } from 'react'
import { createSpeechController, type SpeechController, type SpeechEnv, type SpeechSnapshot, type SpeechSynthLike, type UtteranceLike } from './speechController.ts'

/** Môi trường thật của trình duyệt (không có thì synth/createUtterance là null → controller báo `unsupported`). Không có tác dụng phụ. */
function browserSpeechEnv(): SpeechEnv {
  if (typeof window === 'undefined') return { synth: null, createUtterance: null }
  const synth = 'speechSynthesis' in window && window.speechSynthesis ? (window.speechSynthesis as unknown as SpeechSynthLike) : null
  const Utterance = typeof window.SpeechSynthesisUtterance === 'function' ? window.SpeechSynthesisUtterance : null
  return {
    synth,
    createUtterance: Utterance ? (text: string) => new Utterance(text) as unknown as UtteranceLike : null,
  }
}

export interface UseSpeech {
  snapshot: SpeechSnapshot
  play: SpeechController['play']
  pause: SpeechController['pause']
  resume: SpeechController['resume']
  replay: SpeechController['replay']
}

/**
 * Đọc chữ của MỘT trang bằng giọng nói của thiết bị (xem speechController.ts).
 *
 * - `pageKey` đổi (đổi trang) hoặc `text` đổi → dừng giọng cũ ngay, KHÔNG tự đọc trang mới.
 * - Gỡ component (rời Reader, đổi truyện) → hủy giọng đọc. `pagehide` và tab bị ẩn → dừng (không phát tiếng khi bé đã chuyển đi).
 * - StrictMode: controller được tạo không tác dụng phụ; gắn/gỡ nằm trong effect nên mô phỏng "gỡ rồi gắn lại" của React vô hại.
 */
export function useSpeech(pageKey: number | string, text: string): UseSpeech {
  const [controller] = useState(() => createSpeechController(browserSpeechEnv()))
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot)

  useEffect(() => controller.attach(), [controller])

  useEffect(() => {
    controller.setContent(pageKey, text)
  }, [controller, pageKey, text])

  useEffect(() => {
    const stop = () => controller.stop()
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') controller.stop()
    }
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [controller])

  return { snapshot, play: controller.play, pause: controller.pause, resume: controller.resume, replay: controller.replay }
}
