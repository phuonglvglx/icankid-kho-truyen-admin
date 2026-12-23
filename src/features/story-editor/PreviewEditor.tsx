import { useReducer, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { Button } from '@/components/Button'
import { useToast } from '@/components/useToast'
import { IS_SUPABASE } from '@/config/dataSource'
import { StatusBadge } from '@/features/stories/StatusBadge'
import { StoryPage } from '@/features/story-reader/StoryPage'
import { uploadImage } from '@/services/imageService'
import type { StorySource } from '@/services/pdfSourceService'
import { listImageAssets } from '@/services/storyService'
import type { AdminStory, ImageAsset } from '@/types/story'
import { CoverPanel } from './CoverPanel'
import { DeleteStorySection } from './DeleteStorySection'
import { editorReducer, initEditorState } from './editorReducer'
import { ImportInfoPanel } from './ImportInfoPanel'
import { ImagePicker } from './ImagePicker'
import { PageNavigator } from './PageNavigator'
import { PreviewBlock } from './PreviewBlock'
import { PublishPanel, type PublishFlow } from './PublishPanel'
import { SaveIndicator } from './SaveIndicator'
import { metaOf, usePersistStory } from './usePersistStory'
import { useEditorLease } from './useEditorLease'
import { checkPublishReadiness } from './validatePublish'

interface PreviewEditorProps {
  story: AdminStory
  assets: ImageAsset[]
  /** Nguồn PDF đã lưu (chế độ Supabase), nếu truyện được nhập từ PDF. */
  source?: StorySource | null
  /** Cảnh báo của lần nhập PDF vừa xong (truyền qua điều hướng). */
  importWarnings?: string[]
  /** Vừa nhập từ PDF (có trạng thái điều hướng từ trang Thêm truyện). */
  freshImport?: boolean
}

type MobileView = 'edit' | 'preview'

/**
 * Admin Preview Editor: xem trước từng trang giống bé sẽ thấy, và chỉnh sửa
 * (thêm/xóa/đổi thứ tự đoạn văn & hình bằng kéo thả hoặc nút lên/xuống).
 * Editor luôn sửa BẢN NHÁP. Tự động lưu và "Lưu ngay" chỉ cập nhật bản nháp; bé chỉ thấy thay đổi khi admin
 * bấm Xuất bản (và xác nhận). Mọi thao tác đi qua storyService (hiện lưu trong trình duyệt, xem usePersistStory).
 * Gọi với key={story.id} để reset khi đổi truyện.
 */
export function PreviewEditor({ story, assets: initialAssets, source = null, importWarnings = [], freshImport = false }: PreviewEditorProps) {
  const toast = useToast()
  const navigate = useNavigate()
  const [state, dispatch] = useReducer(editorReducer, story, initEditorState)
  const { save, publish, unpublish, revertToPublished, discard, saveState, meta, savedAt, dirty } = usePersistStory({
    storyId: story.id,
    initialMeta: metaOf(story),
    state,
    dispatch,
  })
  useEditorLease(story.id, state.pages, state.saved.pages)
  const [assets, setAssets] = useState(initialAssets)
  const [cover, setCover] = useState(story.coverImage)
  const [pageIndex, setPageIndex] = useState(0)
  const [mobileView, setMobileView] = useState<MobileView>('edit')
  const [addingImage, setAddingImage] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [flow, setFlow] = useState<PublishFlow | null>(null)

  const currentIndex = Math.min(pageIndex, state.pages.length - 1)
  const page = state.pages[currentIndex]
  const blockIds = page.blocks.map((b) => b.id)
  const saving = saveState.kind === 'saving'
  const published = meta.hasPublished
  const hasDraftChanges = published && (meta.hasUnpublishedChanges || dirty)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const position = (id: string | number) => {
    const at = blockIds.indexOf(String(id))
    return at === -1 ? '' : `${at + 1}/${blockIds.length}`
  }
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Đã nhấc khối ở vị trí ${position(active.id)}.`,
    onDragOver: ({ over }) => (over ? `Đang ở vị trí ${position(over.id)}.` : undefined),
    onDragEnd: ({ over }) => (over ? `Đã thả khối ở vị trí ${position(over.id)}.` : 'Đã thả khối.'),
    onDragCancel: () => 'Đã hủy kéo thả, khối trở về vị trí cũ.',
  }

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) {
      dispatch({ type: 'reorder-blocks', pageIndex: currentIndex, activeId: String(active.id), overId: String(over.id) })
    }
  }

  const handleUpload = async (file: File): Promise<ImageAsset> => {
    const stored = await uploadImage(file)
    const asset: ImageAsset = { url: stored.ref, label: stored.name.replace(/\.[^.]+$/, '') || stored.name }
    setAssets((list) => (list.some((item) => item.url === asset.url) ? list : [asset, ...list]))
    return asset
  }

  const startPublish = async () => {
    setFlow({ step: 'checking' })
    const problems = await checkPublishReadiness(state.title, state.pages, cover)
    setFlow(problems.length > 0 ? { step: 'problems', problems } : { step: 'confirm-publish' })
  }

  const confirmPublish = async () => {
    setFlow({ step: 'checking' })
    const problems = await checkPublishReadiness(state.title, state.pages, cover) // kiểm tra lại: nội dung/bìa có thể vừa đổi
    if (problems.length > 0) {
      setFlow({ step: 'problems', problems })
      return
    }
    setFlow(null)
    const error = await publish()
    if (error) toast.error(error)
    else if (IS_SUPABASE) toast.success('Đã xuất bản: các nhóm được phép xem sẽ thấy nội dung mới trong thư viện của bé.')
    else toast.info('Đã xuất bản demo: bé đã thấy nội dung mới trong thư viện trên trình duyệt này. Chưa phải xuất bản thật trên máy chủ.')
  }

  const confirmRevert = async () => {
    setFlow(null)
    const error = await revertToPublished()
    if (error) {
      toast.error(error)
      return
    }
    selectPage(0)
    toast.info('Đã chuyển về nháp: bản nháp giờ giống bản đang xuất bản. Bản xuất bản không thay đổi.')
  }

  const confirmUnpublish = async () => {
    setFlow(null)
    const error = await unpublish()
    if (error) toast.error(error)
    else toast.info('Đã gỡ truyện khỏi thư viện của bé. Bản nháp vẫn được giữ.')
  }

  const deleteStory = async (): Promise<string | null> => {
    const error = await discard()
    if (error) return error
    toast.success(
      IS_SUPABASE
        ? 'Đã xóa truyện và PDF gốc. Ảnh không còn dùng có thể dọn ở trang Tổng quan (“Dọn ảnh không dùng”).'
        : 'Đã xóa truyện. Ảnh không còn dùng có thể dọn ở trang Tổng quan (“Dọn ảnh không dùng”).',
    )
    navigate('/admin/stories', { replace: true })
    return null
  }

  const refreshAssets = () => {
    listImageAssets().then(setAssets, () => undefined)
  }

  const selectPage = (index: number) => {
    setPageIndex(index)
    setAddingImage(false)
    setConfirmingDelete(false)
  }

  const deletePage = () => {
    dispatch({ type: 'delete-page', pageIndex: currentIndex })
    selectPage(Math.max(0, Math.min(currentIndex, state.pages.length - 2)))
  }

  const requestDeletePage = () => {
    if (page.blocks.length === 0) deletePage()
    else setConfirmingDelete(true)
  }

  const duplicatePage = () => {
    dispatch({ type: 'duplicate-page', pageIndex: currentIndex })
    selectPage(currentIndex + 1)
  }

  const movePage = (direction: -1 | 1) => {
    dispatch({ type: 'move-page', pageIndex: currentIndex, direction })
    selectPage(currentIndex + direction)
  }

  const moveBlockToPage = (blockId: string, toPageIndex: number) => {
    dispatch({ type: 'move-block-to-page', fromPageIndex: currentIndex, blockId, toPageIndex })
    toast.info(`Đã chuyển khối sang trang ${toPageIndex + 1}.`)
  }

  const tabClass = (active: boolean) =>
    `flex-1 min-h-11 cursor-pointer rounded-full border-2 border-ink/20 font-display font-bold ${active ? 'bg-lime shadow-toy-sm' : 'bg-white'}`

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-[1_1_16rem]">
          <Link to="/admin/stories" className="rounded text-sm font-semibold text-plum underline underline-offset-4">
            ← Danh sách truyện
          </Link>
          <h1 className="sr-only">{story.title}</h1>
          <input
            aria-label="Tên truyện"
            value={state.title}
            onChange={(event) => dispatch({ type: 'set-title', title: event.target.value })}
            onBlur={() => {
              // Tên truyện không được để trống: bỏ trống thì trả về tên đã lưu
              if (!state.title.trim()) dispatch({ type: 'set-title', title: state.saved.title })
            }}
            className="mt-1 block w-full max-w-xl rounded-xl border-2 border-transparent bg-transparent px-2 py-0.5 font-display text-2xl font-extrabold hover:border-ink/20 focus:border-plum focus:bg-white focus:outline-none sm:text-3xl"
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={meta.status} />
            {hasDraftChanges && (
              <span className="rounded-full border border-orange/50 bg-butter px-3 py-0.5 text-sm font-bold">
                Có thay đổi chưa xuất bản
              </span>
            )}
            <SaveIndicator saveState={saveState} dirty={dirty} savedAt={savedAt} onRetry={() => void save()} />
          </div>
          <p className="mt-1 text-xs text-ink-soft">
            Bạn đang sửa <strong>bản nháp</strong>, tự động lưu{' '}
            {IS_SUPABASE ? 'lên máy chủ.' : 'trong trình duyệt này (bản demo, chưa lên máy chủ).'}{' '}
            {published
              ? `Bé đang đọc bản đã xuất bản${meta.publishedAt ? ` lúc ${new Date(meta.publishedAt).toLocaleString('vi-VN')}` : ''}; chỉnh sửa chỉ đến tay bé khi bạn bấm Xuất bản.`
              : 'Truyện chưa xuất bản nên bé chưa đọc được.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => void save()} disabled={saving || !dirty}>
            Lưu ngay
          </Button>
          {published && (
            <Button
              variant="white"
              onClick={() => setFlow({ step: 'confirm-revert' })}
              disabled={saving || flow !== null || !hasDraftChanges}
              title={hasDraftChanges ? undefined : 'Bản nháp đang giống bản xuất bản'}
            >
              Chuyển về nháp
            </Button>
          )}
          {published && (
            <Button variant="white" onClick={() => setFlow({ step: 'confirm-unpublish' })} disabled={saving || flow !== null}>
              Gỡ khỏi thư viện
            </Button>
          )}
          <Button
            variant="green"
            onClick={() => void startPublish()}
            disabled={saving || flow !== null || (published && !hasDraftChanges)}
            title={published && !hasDraftChanges ? 'Bản nháp đang giống bản xuất bản, không có gì để xuất bản' : undefined}
          >
            {published ? 'Xuất bản bản nháp' : 'Xuất bản'}
          </Button>
        </div>
      </header>

      {flow && (
        <PublishPanel
          flow={flow}
          alreadyPublished={published}
          onConfirm={() =>
            void (flow.step === 'confirm-unpublish'
              ? confirmUnpublish()
              : flow.step === 'confirm-revert'
                ? confirmRevert()
                : confirmPublish())
          }
          onCancel={() => setFlow(null)}
        />
      )}

      <ImportInfoPanel storyId={story.id} source={source} freshWarnings={importWarnings} freshImport={freshImport} />

      <CoverPanel storyId={story.id} coverImage={cover} pages={state.pages} assets={assets} onChanged={setCover} />

      <PageNavigator
        pages={state.pages}
        currentIndex={currentIndex}
        onSelect={selectPage}
        onAddPage={() => {
          dispatch({ type: 'add-page' })
          selectPage(state.pages.length)
        }}
      />

      <div className="flex gap-2 xl:hidden" role="group" aria-label="Chế độ xem">
        <button type="button" aria-pressed={mobileView === 'edit'} className={tabClass(mobileView === 'edit')} onClick={() => setMobileView('edit')}>
          ✏️ Chỉnh sửa
        </button>
        <button type="button" aria-pressed={mobileView === 'preview'} className={tabClass(mobileView === 'preview')} onClick={() => setMobileView('preview')}>
          👀 Xem như bé
        </button>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-2">
        <section aria-labelledby="edit-title" className={mobileView === 'edit' ? 'block' : 'hidden xl:block'}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="edit-title" className="text-xl font-bold">
              Chỉnh sửa · Trang {page.pageNumber}
            </h2>
            <div className="flex flex-wrap gap-2">
              <Button variant="green" size="sm" onClick={() => dispatch({ type: 'add-text', pageIndex: currentIndex })}>
                + Đoạn văn
              </Button>
              <Button
                variant="pink"
                size="sm"
                onClick={() => {
                  if (!addingImage) refreshAssets()
                  setAddingImage((open) => !open)
                }}
              >
                + Hình ảnh
              </Button>
            </div>
          </div>

          <div role="group" aria-label="Thao tác với trang" className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink-soft">Trang này:</span>
            <Button variant="white" size="sm" onClick={duplicatePage}>
              Nhân bản
            </Button>
            <Button variant="white" size="sm" onClick={() => movePage(-1)} disabled={currentIndex === 0}>
              ← Dời trước
            </Button>
            <Button variant="white" size="sm" onClick={() => movePage(1)} disabled={currentIndex === state.pages.length - 1}>
              Dời sau →
            </Button>
            <Button variant="danger" size="sm" onClick={requestDeletePage} disabled={state.pages.length <= 1}>
              Xóa trang
            </Button>
          </div>

          {confirmingDelete && (
            <div role="alertdialog" aria-label="Xác nhận xóa trang" className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-ink/20 bg-[#ffe3e0] p-3">
              <p className="flex-1 font-semibold">
                Xóa trang {page.pageNumber} cùng {page.blocks.length} khối nội dung? Không hoàn tác được.
              </p>
              <Button variant="danger" size="sm" onClick={deletePage}>
                Xóa trang
              </Button>
              <Button variant="white" size="sm" onClick={() => setConfirmingDelete(false)}>
                Hủy
              </Button>
            </div>
          )}

          {addingImage && (
            <div className="mb-3">
              <ImagePicker
                title="Chọn hình để thêm vào trang"
                assets={assets}
                onUpload={handleUpload}
                onPick={(asset) => {
                  dispatch({ type: 'add-image', pageIndex: currentIndex, imageUrl: asset.url, alt: asset.label })
                  setAddingImage(false)
                }}
                onClose={() => setAddingImage(false)}
              />
            </div>
          )}

          {page.blocks.length === 0 ? (
            <p className="rounded-2xl border-2 border-dashed border-ink/40 bg-white px-4 py-10 text-center text-ink-soft">
              Trang này chưa có nội dung. Hãy bấm “+ Đoạn văn” hoặc “+ Hình ảnh”.
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragEnd={handleDragEnd}
              accessibility={{
                announcements,
                screenReaderInstructions: {
                  draggable:
                    'Để nhấc khối, nhấn Space hoặc Enter. Dùng phím mũi tên lên xuống để di chuyển, nhấn Space hoặc Enter để thả, nhấn Esc để hủy.',
                },
              }}
            >
              <SortableContext items={blockIds} strategy={verticalListSortingStrategy}>
                <ul className="flex flex-col gap-3">
                  {page.blocks.map((block, index) => (
                    <PreviewBlock
                      key={block.id}
                      block={block}
                      index={index}
                      total={page.blocks.length}
                      assets={assets}
                      pageCount={state.pages.length}
                      pageIndex={currentIndex}
                      onUploadImage={handleUpload}
                      onOpenPicker={refreshAssets}
                      onMoveToPage={(target) => moveBlockToPage(block.id, target)}
                      onTextChange={(content) =>
                        dispatch({ type: 'update-text', pageIndex: currentIndex, blockId: block.id, content })
                      }
                      onImageChange={(changes) =>
                        dispatch({ type: 'update-image', pageIndex: currentIndex, blockId: block.id, ...changes })
                      }
                      onMove={(direction) =>
                        dispatch({ type: 'move-block', pageIndex: currentIndex, blockId: block.id, direction })
                      }
                      onDelete={() => dispatch({ type: 'delete-block', pageIndex: currentIndex, blockId: block.id })}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
          )}
        </section>

        <section
          aria-labelledby="preview-title"
          className={`xl:sticky xl:top-4 ${mobileView === 'preview' ? 'block' : 'hidden xl:block'}`}
        >
          <h2 id="preview-title" className="mb-3 text-xl font-bold">
            Bé sẽ thấy · Trang {page.pageNumber}
          </h2>
          <div className="rounded-3xl border-2 border-dashed border-ink/40 bg-cream p-4 xl:max-h-[calc(100vh-8rem)] xl:overflow-y-auto">
            <StoryPage page={page} />
          </div>
        </section>
      </div>

      <DeleteStorySection published={published || meta.status === 'published'} onDelete={deleteStory} disabled={saving || flow !== null} />
    </div>
  )
}
