import type { AccessGroup } from '@/types/access'

/**
 * CHỈ ĐỂ DEMO GIAO DIỆN – không phải bảo mật.
 * Mã nằm trong JavaScript phía trình duyệt nên ai cũng đọc được.
 * Chế độ Supabase không dùng đoạn này: mã được kiểm tra ở máy chủ (chỉ lưu hash).
 */
export const DEMO_ACCESS_CODE = 'BEYEU2026'

const base = { codeVersion: 1, storyAccess: 'all' as const, selectedStoryCount: 0, updatedAt: '2026-11-30T00:00:00Z' }

/** Dữ liệu mẫu cho chế độ demo local (không có máy chủ). */
export const mockAccessGroups: AccessGroup[] = [
  { ...base, id: 'grp-mam-1', name: 'Lớp Mầm 1', status: 'active', activeSessions: 18, lastSessionAt: '2026-11-29T00:00:00Z', codeUpdatedAt: '2026-09-01T00:00:00Z', createdAt: '2026-08-20T00:00:00Z' },
  { ...base, id: 'grp-la-2', name: 'Lớp Lá 2', status: 'active', activeSessions: 9, lastSessionAt: '2026-11-28T00:00:00Z', codeUpdatedAt: '2026-10-12T00:00:00Z', createdAt: '2026-08-20T00:00:00Z' },
  { ...base, id: 'grp-clb', name: 'CLB Đọc sách cuối tuần', status: 'active', storyAccess: 'selected', selectedStoryCount: 2, activeSessions: 31, lastSessionAt: '2026-11-30T00:00:00Z', codeUpdatedAt: '2026-10-02T00:00:00Z', createdAt: '2026-10-02T00:00:00Z' },
  { ...base, id: 'grp-thu', name: 'Nhóm thử nghiệm', status: 'disabled', activeSessions: 0, lastSessionAt: null, codeUpdatedAt: '2026-11-30T00:00:00Z', createdAt: '2026-11-01T00:00:00Z' },
]
