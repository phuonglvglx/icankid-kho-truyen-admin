import { IS_SUPABASE } from '@/config/dataSource'
import { mockAccessGroups } from '@/features/auth/mock-data'
import type { AccessGroup, CodeReveal, GroupCodeView, GroupSession, GroupStorySelection } from '@/types/access'
import { responseToGroupCode, rowToAccessGroup, rowToGroupSession, toStoreProblem, type AccessGroupRow, type GroupSessionRow } from './accessGroupMapping'
import { rawFunctionCall } from './childAccess/childApi'
import { AccessGroupError, AuthorizationError, DemoModeError, NotFoundError, StorageError } from './errors'
import { getSupabase } from './supabase/client'
import { mapSupabaseError, type SupabaseLikeError } from './supabase/errors'

/**
 * Quản lý nhóm mã truy cập (chỉ admin). Quyền do MÁY CHỦ quyết định:
 *  - đọc/đổi tên/khóa/thu hồi/xóa/chọn truyện: hàm SQL admin_* (SECURITY DEFINER, tự kiểm tra is_admin());
 *  - tạo nhóm / đặt lại mã: Edge Function (cần pepper để băm mã), xác thực bằng JWT Supabase Auth của admin.
 * Mã KHÔNG nằm trong danh sách nhóm. Mã mới chỉ có trong kết quả tạo nhóm / đặt lại mã; xem lại mã hiện tại của MỘT nhóm qua Edge Function admin-get-group-code
 * (giải mã bằng khóa chỉ có trên máy chủ). Frontend không bao giờ lưu mã (không localStorage, không log) và không có khóa mã hóa.
 */
export interface AccessGroupRepository {
  list(): Promise<AccessGroup[]>
  create(name: string): Promise<CodeReveal>
  rename(id: string, name: string): Promise<void>
  setStatus(id: string, status: 'active' | 'disabled'): Promise<void>
  resetCode(id: string, groupName: string): Promise<CodeReveal>
  getCode(id: string): Promise<GroupCodeView>
  revokeAllSessions(id: string): Promise<number>
  listSessions(id: string): Promise<GroupSession[]>
  revokeSession(sessionId: string): Promise<void>
  remove(id: string): Promise<void>
  getStories(id: string): Promise<GroupStorySelection>
  setStories(id: string, selection: GroupStorySelection): Promise<void>
}

const fail = (error: SupabaseLikeError, fallback: string): never => {
  if (error.code === '23505') throw new AccessGroupError('Đã có nhóm khác dùng tên này.')
  throw mapSupabaseError(error, fallback)
}

class SupabaseAccessGroupRepository implements AccessGroupRepository {
  private get client() {
    return getSupabase()
  }

  private async rpc<T>(fn: string, args: Record<string, unknown> | undefined, fallback: string): Promise<T> {
    const { data, error } = await this.client.rpc(fn, args)
    if (error) fail(error, fallback)
    return data as T
  }

  private async callAdminFunction(name: 'admin-create-group' | 'admin-reset-group-code' | 'admin-get-group-code', body: unknown) {
    const { data } = await this.client.auth.getSession()
    const token = data.session?.access_token
    if (!token) throw new AuthorizationError('Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.')
    const { status, body: out } = await rawFunctionCall<{ group?: { id?: string; name?: string }; code?: string | null; reason?: string; stored?: boolean; storeProblem?: string }>(name, body, {
      authorization: `Bearer ${token}`,
    })
    if (status === 401 || status === 403) throw new AuthorizationError('Bạn không có quyền thực hiện thao tác này.')
    if (status === 404) throw new NotFoundError('Không tìm thấy nhóm này.')
    if (status === 409) throw new AccessGroupError('Đã có nhóm khác dùng tên này.')
    if (status === 400) throw new AccessGroupError('Tên nhóm không hợp lệ (1–100 ký tự, không có ký tự điều khiển).')
    if (status < 200 || status >= 300) throw new StorageError('Máy chủ chưa xử lý được yêu cầu. Hãy thử lại.')
    return out
  }

  async list() {
    const rows = await this.rpc<AccessGroupRow[]>('admin_list_access_groups', undefined, 'Không tải được danh sách nhóm.')
    return rows.map(rowToAccessGroup)
  }

  async create(name: string): Promise<CodeReveal> {
    const out = await this.callAdminFunction('admin-create-group', { name })
    if (typeof out.code !== 'string') throw new StorageError('Máy chủ chưa xử lý được yêu cầu. Hãy thử lại.')
    return { groupId: String(out.group?.id ?? ''), groupName: String(out.group?.name ?? name), code: out.code, kind: 'created', stored: out.stored === true, storeProblem: out.stored === true ? undefined : toStoreProblem(out.storeProblem) }
  }

  async rename(id: string, name: string) {
    await this.rpc('admin_rename_access_group', { p_group_id: id, p_name: name }, 'Không đổi được tên nhóm.')
  }

  async setStatus(id: string, status: 'active' | 'disabled') {
    await this.rpc('admin_set_access_group_status', { p_group_id: id, p_status: status }, 'Không đổi được trạng thái nhóm.')
  }

  async resetCode(id: string, groupName: string): Promise<CodeReveal> {
    const out = await this.callAdminFunction('admin-reset-group-code', { groupId: id })
    if (typeof out.code !== 'string') throw new StorageError('Máy chủ chưa xử lý được yêu cầu. Hãy thử lại.')
    return { groupId: id, groupName, code: out.code, kind: 'reset', stored: out.stored === true, storeProblem: out.stored === true ? undefined : toStoreProblem(out.storeProblem) }
  }

  async getCode(id: string): Promise<GroupCodeView> {
    return responseToGroupCode(await this.callAdminFunction('admin-get-group-code', { groupId: id }))
  }

  async revokeAllSessions(id: string) {
    return Number(await this.rpc<number>('admin_revoke_group_sessions', { p_group_id: id }, 'Không thu hồi được phiên.'))
  }

  async listSessions(id: string) {
    const rows = await this.rpc<GroupSessionRow[]>('admin_list_group_sessions', { p_group_id: id }, 'Không tải được danh sách phiên.')
    return rows.map(rowToGroupSession)
  }

  async revokeSession(sessionId: string) {
    await this.rpc('admin_revoke_child_session', { p_session_id: sessionId }, 'Không thu hồi được phiên.')
  }

  async remove(id: string) {
    await this.rpc('admin_delete_access_group', { p_group_id: id }, 'Không xóa được nhóm.')
  }

  async getStories(id: string): Promise<GroupStorySelection> {
    const groups = await this.list()
    const group = groups.find((g) => g.id === id)
    if (!group) throw new NotFoundError('Không tìm thấy nhóm này.')
    const rows = await this.rpc<{ story_id: string }[]>('admin_get_group_stories', { p_group_id: id }, 'Không tải được danh sách truyện của nhóm.')
    return { storyAccess: group.storyAccess, storyIds: rows.map((r) => r.story_id) }
  }

  async setStories(id: string, selection: GroupStorySelection) {
    await this.rpc(
      'admin_set_group_stories',
      { p_group_id: id, p_story_access: selection.storyAccess, p_story_ids: selection.storyIds },
      'Không lưu được truyện của nhóm.',
    )
  }
}

/** Chế độ demo local: chỉ đọc được dữ liệu mẫu; mọi thao tác ghi báo rõ là chưa thực hiện (không giả vờ thành công). */
class LocalDemoAccessGroupRepository implements AccessGroupRepository {
  async list() {
    return structuredClone(mockAccessGroups)
  }
  async create(): Promise<CodeReveal> {
    throw new DemoModeError()
  }
  async rename() {
    throw new DemoModeError()
  }
  async setStatus() {
    throw new DemoModeError()
  }
  async resetCode(): Promise<CodeReveal> {
    throw new DemoModeError()
  }
  async getCode(): Promise<GroupCodeView> {
    return { status: 'unavailable', reason: 'demo' }
  }
  async revokeAllSessions(): Promise<number> {
    throw new DemoModeError()
  }
  async listSessions(): Promise<GroupSession[]> {
    return []
  }
  async revokeSession() {
    throw new DemoModeError()
  }
  async remove() {
    throw new DemoModeError()
  }
  async getStories(id: string): Promise<GroupStorySelection> {
    const group = mockAccessGroups.find((g) => g.id === id)
    return { storyAccess: group?.storyAccess ?? 'all', storyIds: [] }
  }
  async setStories() {
    throw new DemoModeError()
  }
}

const repository: AccessGroupRepository = IS_SUPABASE ? new SupabaseAccessGroupRepository() : new LocalDemoAccessGroupRepository()

export const listAccessGroups = () => repository.list()
export const createAccessGroup = (name: string) => repository.create(name)
export const renameAccessGroup = (id: string, name: string) => repository.rename(id, name)
export const setAccessGroupStatus = (id: string, status: 'active' | 'disabled') => repository.setStatus(id, status)
export const resetAccessGroupCode = (id: string, groupName: string) => repository.resetCode(id, groupName)
export const getAccessGroupCode = (id: string) => repository.getCode(id)
export const revokeGroupSessions = (id: string) => repository.revokeAllSessions(id)
export const listGroupSessions = (id: string) => repository.listSessions(id)
export const revokeGroupSession = (sessionId: string) => repository.revokeSession(sessionId)
export const deleteAccessGroup = (id: string) => repository.remove(id)
export const getGroupStories = (id: string) => repository.getStories(id)
export const setGroupStories = (id: string, selection: GroupStorySelection) => repository.setStories(id, selection)
