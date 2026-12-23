import { useState } from 'react'
import { Button } from '@/components/Button'
import { ResolvedImage } from '@/components/ResolvedImage'
import { useToast } from '@/components/useToast'
import { isManagedImageRef } from '@/services/imageStore'
import { setStoryCover } from '@/services/storyService'
import type { ImageAsset, StoryPage } from '@/types/story'
import { coverProblem, pageImageRefs } from './coverRules'
import { ImagePicker } from './ImagePicker'

interface CoverPanelProps {
  storyId: string
  coverImage: string
  /** Các trang ĐANG SOẠN (bản nháp): lấy danh sách hình có trong truyện. */
  pages: StoryPage[]
  /** Hình có sẵn của ứng dụng (ảnh tĩnh) và ảnh đã tải lên. */
  assets: ImageAsset[]
  onChanged: (coverImage: string) => void
}

/**
 * Ảnh bìa của truyện. Chỉ chọn trong: hình ĐANG CÓ trong truyện, hoặc hình minh họa có sẵn của ứng dụng. Không cho tải ảnh mới ở đây
 * vì máy chủ chỉ cấp URL ảnh cho bé khi ảnh nằm trong truyện đã xuất bản (xem coverRules). Đổi bìa áp dụng NGAY cho truyện
 * (không nằm trong bản nháp), nên có xác nhận bằng thông báo.
 */
export function CoverPanel({ storyId, coverImage, pages, assets, onChanged }: CoverPanelProps) {
  const toast = useToast()
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)

  const inStory = pageImageRefs(pages)
  const labelOf = new Map<string, string>()
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.type === 'image' && !labelOf.has(block.imageUrl)) labelOf.set(block.imageUrl, block.alt || `Hình ở trang ${page.pageNumber}`)
    }
  }
  const candidates: ImageAsset[] = [
    ...[...inStory].map((url) => ({ url, label: labelOf.get(url) ?? 'Hình trong truyện' })),
    ...assets.filter((asset) => !isManagedImageRef(asset.url)),
  ]
  const problem = coverProblem(coverImage, pages)

  const choose = async (asset: ImageAsset) => {
    setSaving(true)
    try {
      await setStoryCover(storyId, asset.url)
      onChanged(asset.url)
      setPicking(false)
      toast.success('Đã đổi ảnh bìa.')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không đổi được ảnh bìa.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <section aria-labelledby="cover-title" className="rounded-2xl border-2 border-ink/20 bg-white p-3">
      <div className="flex flex-wrap items-center gap-3">
        <ResolvedImage
          src={coverImage}
          alt="Ảnh bìa hiện tại"
          width={160}
          height={120}
          className="aspect-[4/3] w-28 shrink-0 rounded-xl border border-ink/20 bg-blush/30 object-cover"
        />
        <div className="min-w-0 flex-1">
          <h2 id="cover-title" className="font-display text-lg font-bold">
            Ảnh bìa
          </h2>
          <p className="text-sm text-ink-soft">
            Bìa là hình ở đầu thẻ truyện trong thư viện. Chọn một hình có trong truyện. Đổi bìa có hiệu lực ngay (không cần xuất bản lại).
          </p>
        </div>
        <Button variant="white" size="sm" onClick={() => setPicking((open) => !open)} disabled={saving}>
          {picking ? 'Đóng' : 'Đổi ảnh bìa'}
        </Button>
      </div>
      {problem && (
        <p role="alert" className="mt-2 rounded-xl bg-[#ffe3e0] px-3 py-2 text-sm font-semibold text-[#a3321d]">
          {problem}
        </p>
      )}
      {picking && (
        <div className="mt-3" data-testid="cover-picker">
          <ImagePicker
            title="Chọn ảnh bìa"
            assets={candidates}
            selectedUrl={coverImage}
            allowUpload={false}
            onUpload={() => Promise.reject(new Error('Không tải ảnh mới ở đây.'))}
            onPick={(asset) => void choose(asset)}
            onClose={() => setPicking(false)}
          />
        </div>
      )}
    </section>
  )
}
