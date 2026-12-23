import { useState } from 'react'
import { Button } from '@/components/Button'
import { Notice } from '@/components/Notice'
import { IS_SUPABASE } from '@/config/dataSource'
import { useAsync } from '@/hooks/useAsync'
import { checkStoredData, dismissDataNotice, getDataNotices } from '@/services/storageService'

/** Báo cho admin khi dữ liệu cũ vừa được nâng cấp hoặc có dữ liệu không đọc được (bản gốc luôn được giữ). */
export function DataNotices() {
  const { state } = useAsync(async () => {
    if (IS_SUPABASE) return [] // thông báo này chỉ nói về dữ liệu local trong trình duyệt
    checkStoredData() // kích hoạt nâng cấp/sao lưu nếu cần, rồi mới đọc thông báo
    return getDataNotices()
  })
  const [hidden, setHidden] = useState<string[]>([])

  if (state.status !== 'success') return null
  const notices = state.data.filter((notice) => !hidden.includes(notice.id))
  if (notices.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      {notices.map((notice) => (
        <Notice key={notice.id} tone={notice.tone}>
          <p>{notice.message}</p>
          <Button
            variant="white"
            size="sm"
            className="mt-2"
            onClick={() => {
              dismissDataNotice(notice.id)
              setHidden((ids) => [...ids, notice.id])
            }}
          >
            Đã hiểu
          </Button>
        </Notice>
      ))}
    </div>
  )
}
