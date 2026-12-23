import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import logo from '@/assets/ui/ickid-logo.webp'
import type { Story } from '@/types/story'
import { minStageHeight } from './book/bookSize'
import { computeBookLayout } from './book/pageLayout'
import { clampStart, lastStart, spreadStart, stepFor, visiblePages } from './book/spread'
import { useSpreadMode } from './book/useSpreadMode'
import { isTextOnly } from './displayPages'
import { buildReaderPages, readerPageAccessibleText } from './readerPages'
import { usePreloadedImages } from './preload/preloadedImagesContext'
import { ReaderControls } from './ReaderControls'
import { ArrowLeftIcon } from './readerIcons'
import { StoryEnd } from './StoryEnd'
import { StoryImagePage } from './StoryImagePage'
import { StoryPage } from './StoryPage'
import { StoryTextPage } from './StoryTextPage'
import { useSpeech } from './speech/useSpeech'
import { pageTurnForKey } from './readerKeys'
import { useReaderFit } from './useReaderFit'

// Sách lật nằm trong chunk riêng: thư viện page-flip chỉ tải khi mở trang đọc truyện.
const BookViewer = lazy(() => import('./book/BookViewer'))

/** Khung chờ cùng tỉ lệ với sách trong lúc chunk sách lật được tải. */
function BookFallback({ ratio, minRatio }: { ratio: number; minRatio: number }) {
  return (
    <div className="book-stage" role="status" aria-live="polite" style={{ minHeight: minStageHeight(minRatio) }}>
      <div
        className="mx-auto flex h-full max-h-full max-w-full items-center justify-center rounded-xl border-2 border-ink/15 bg-white/70 text-lg font-bold text-ink-soft"
        style={{ aspectRatio: ratio }}
      >
        Đang mở sách…
      </div>
    </div>
  )
}

/**
 * Trình đọc truyện cho trẻ: hiển thị từng trang bằng giao diện web
 * (không PDF viewer, không iframe). Gọi với key={story.id} để reset khi đổi truyện.
 */
export function StoryReader({ story }: { story: Story }) {
  // Hai trang cạnh nhau (máy tính bảng/máy tính) hay một trang (điện thoại): theo kích thước khung nhìn thật (book/spread.ts). `pageIndex` là chỉ số trang THÔ; trang đang
  // xem thật là `current` (chế độ hai trang luôn là trang TRÁI của spread, số chẵn) nên đổi chế độ/xoay màn hình vẫn giữ đúng trang đang đọc.
  const spread = useSpreadMode()
  const [pageIndex, setPageIndex] = useState(0)
  const fitRef = useRef<HTMLDivElement>(null)
  useReaderFit(fitRef)
  // Sách CHỈ hiển thị hình ảnh: mỗi ảnh một trang, không chữ (xem readerPages.ts). Chữ của truyện vẫn nằm trong dữ liệu và chỉ dùng cho giọng đọc: mỗi trang
  // ảnh mang kèm chữ của nó (speechText), gồm cả chữ của các trang chỉ-chữ đã ẩn (gắn vào ảnh liền trước). Truyện không có ảnh nào giữ trang chữ. Dữ liệu
  // gốc không đổi. Số trang, chỉ số trang, sách lật, tiến trình và giọng đọc đều theo trang của trình đọc.
  const preloaded = usePreloadedImages()
  const readerPages = useMemo(() => buildReaderPages(story.pages, (ref) => preloaded?.get(ref)), [story.pages, preloaded])
  const pageCount = readerPages.length
  // Tỷ lệ khung sách (chung và theo từng trang) + loại từng trang, tính từ kích thước ảnh đã preload và decode (cổng preload chỉ mở khi mọi ảnh đã tải xong).
  const layout = useMemo(() => computeBookLayout(readerPages, (ref) => preloaded?.get(ref)), [readerPages, preloaded])
  const current = clampStart(pageIndex, pageCount, spread)
  // Các trang đang hiển thị: một, hoặc hai (trang lẻ cuối đứng một mình, không có trang giả).
  const visible = useMemo(() => visiblePages(current, pageCount, spread), [current, pageCount, spread])
  const isLast = current >= lastStart(pageCount, spread)
  // Đọc to chữ của các trang đang hiển thị (hai trang: trái rồi phải; không đọc alt ảnh, không tự phát, không tự lật trang). Đổi trang/spread/chế độ hoặc rời Reader sẽ dừng giọng cũ.
  const speechText = useMemo(() => visible.map((i) => readerPages[i]?.speechText ?? '').filter((text) => text !== '').join('\n'), [visible, readerPages])
  const speech = useSpeech(current, speechText)
  // Chữ của các trang HIỆN TẠI cho trình đọc màn hình (visually-hidden: không hiện trên màn hình, chỉ một bản trong DOM nên không bị đọc hai lần, đổi theo trang).
  const pageText = useMemo(() => visible.flatMap((i) => readerPageAccessibleText(readerPages[i])), [visible, readerPages])

  const goTo = useCallback(
    (index: number) => {
      setPageIndex(clampStart(index, pageCount, spread))
    },
    [pageCount, spread],
  )

  // Cập nhật theo hàm (không dựa vào pageIndex của lần render) để bấm liên tiếp không bị mất lượt. Một lần = một trang (điện thoại) hoặc một spread = 2 trang.
  const step = useCallback(
    (delta: number) => setPageIndex((i) => clampStart(spreadStart(i, spread) + delta * stepFor(spread), pageCount, spread)),
    [pageCount, spread],
  )

  const renderPage = useCallback(
    (index: number) => {
      const page = readerPages[index]
      if (!page) return null
      const imageRef = layout.imageRefs[index]
      if (imageRef) {
        const block = page.blocks.find((b) => b.type === 'image')
        return <StoryImagePage imageRef={imageRef} alt={block?.type === 'image' ? block.alt : ''} />
      }
      if (isTextOnly(page.blocks)) return <StoryTextPage page={page} />
      return <StoryPage page={page} />
    },
    [readerPages, layout],
  )

  // Phím ←/→ lật trang. Chỉ phím mũi tên trần, không lặp khi giữ phím, không chiếm ô nhập liệu và phím tắt của trình duyệt/hệ
  // điều hành (xem readerKeys.ts).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const delta = pageTurnForKey(event)
      if (delta !== 0) step(delta)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [step])

  // "Đọc lại" biến mất khỏi trang khi về trang đầu: đưa focus sang nút "Tiếp" để người dùng bàn phím không bị rơi về <body>.
  const restart = () => {
    goTo(0)
    requestAnimationFrame(() => fitRef.current?.querySelector<HTMLElement>('[data-reader-action="next"]')?.focus())
  }

  return (
    <article>
      {/*
        Khung vừa khít cả khung nhìn (xem .reader-fit trong index.css; Reader không còn header/footer của thư viện): thanh trên MỎNG (quay lại, tiêu đề, logo), sách chiếm
        toàn bộ phần còn lại (không thẻ bọc, không đệm), thanh điều khiển nhỏ gọn nằm trong luồng ngay dưới sách (không che sách).
        Màn hình thấp (≤ 500 px, điện thoại nằm ngang): thanh trên ẩn, nút quay lại chuyển vào thanh điều khiển → MỘT hàng duy nhất (reader.css).
      */}
      <div ref={fitRef} className="reader-fit">
        <div className="rd-top">
          <Link to="/library" className="rd-back">
            <ArrowLeftIcon />
            <span className="rd-back__label">Thư viện</span>
          </Link>
          <h1 className="rd-title">{story.title}</h1>
          <img className="rd-logo" src={logo} alt="" width={170} height={65} />
        </div>

        <div className="rd-stage">
          <Suspense fallback={<BookFallback ratio={layout.frameRatios[current] ?? layout.ratio} minRatio={layout.minRatio} />}>
            <BookViewer
              pageCount={pageCount}
              pageIndex={current}
              onPageIndexChange={goTo}
              renderPage={renderPage}
              ratio={layout.ratio}
              pageKinds={layout.kinds}
              frameRatios={layout.frameRatios}
              spread={spread}
            />
          </Suspense>
        </div>
        {/* Thông báo cho trình đọc màn hình khi đổi trang (các trang khác trong sách bị ẩn khỏi cây trợ năng). */}
        <p className="sr-only" role="status" aria-live="polite">
          {visible.length > 1 ? `Trang ${visible[0] + 1} và ${visible[1] + 1}` : `Trang ${current + 1}`} trên {pageCount}
        </p>
        {/* Chữ truyện của trang hiện tại, chỉ cho trình đọc màn hình (sách chỉ hiển thị ảnh). Không phải vùng live (không tự đọc khi đổi trang) và nằm ngoài sách. */}
        {pageText.length > 0 && (
          <div role="group" aria-label="Chữ của trang này" className="sr-only" data-testid="reader-page-text">
            {pageText.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        )}

        <ReaderControls
          pageIndex={current}
          pageCount={pageCount}
          spread={spread}
          onPrev={() => step(-1)}
          onNext={() => step(1)}
          speech={speech}
          leading={
            <Link to="/library" className="rd-back rd-back--bar" aria-label="Về thư viện">
              <ArrowLeftIcon />
            </Link>
          }
        />
      </div>

      {/* Ngoài khung vừa khít: hiện thêm ở trang cuối không làm sách bị co lại (co lại sẽ dựng lại sách). */}
      {isLast && <StoryEnd onRestart={restart} />}
    </article>
  )
}
