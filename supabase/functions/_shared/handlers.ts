import { formatAccessCode, generateAccessCode, isWellFormedAccessCode, normalizeAccessCode, type RandomBytes } from './accessCode.ts'
import { decryptCode, encryptCode, validateVaultKey } from './codeVault.ts'
import { generateSessionToken, hashCode, hashIp, hashToken, isWellFormedToken, MIN_PEPPER_LENGTH } from './hashing.ts'
import { clientIpKey, type ClientIpConfig } from './clientIp.ts'
import { baseHeaders, bearerToken, isOriginAllowed, jsonResponse, readJsonBody } from './http.ts'

/**
 * Lõi nghiệp vụ của các Edge Function. Thuần (không dùng Deno), nhận phụ thuộc qua `Deps` nên kiểm thử được.
 *
 * Nguyên tắc:
 *  - Pepper chỉ nằm trong env của function; không bao giờ ghi log, không đi vào database.
 *  - Database chỉ nhận HASH (mã, token, nguồn truy cập), không bao giờ nhận mã/token gốc.
 *  - Mã sai / nhóm bị khóa / không tồn tại → CÙNG một phản hồi (không lộ nhóm nào tồn tại).
 *  - Không dựa vào dữ liệu user_id/group_id do client gửi để cấp quyền: admin được xác thực bằng JWT rồi hỏi database.
 *  - Mọi phản hồi: Cache-Control: no-store.
 */

export type FunctionName =
  | 'create-child-session'
  | 'validate-child-session'
  | 'revoke-child-session'
  | 'child-list-stories'
  | 'child-get-story'
  | 'issue-story-image-url'
  | 'admin-create-group'
  | 'admin-reset-group-code'
  | 'admin-get-group-code'

export interface RpcResult {
  data: unknown
  error: { code?: string | null; message?: string | null } | null
}

export interface SignedImage {
  path: string
  url: string
}

export interface FunctionEnv {
  pepper: string
  /**
   * Khóa AES-256-GCM của "két mã" (CODE_VAULT_KEY: base64 CHUẨN của đúng 32 byte, xem validateVaultKey), CHỈ nằm trong Edge Function Secrets. Thiếu/sai/yếu/trùng
   * pepper → tạo nhóm và đặt lại mã vẫn chạy như trước (mã hiện một lần, bản mã = null) và admin-get-group-code báo "chưa cấu hình"; luồng đăng nhập của bé không
   * bao giờ phụ thuộc khóa này.
   */
  vaultKey?: string
  allowedOrigins: string[]
  sessionTtlSeconds: number
  signedUrlTtlSeconds: number
  /**
   * Header IP được tin (CHỈ khi người vận hành đã kiểm chứng và cấu hình CLIENT_IP_HEADER). null = không tin header nào:
   * mọi request nhập mã dùng bucket 'global' (xem clientIp.ts và migration 06).
   */
  clientIp: ClientIpConfig
  /** Có giá trị = cấu hình bắt buộc bị thiếu/sai (ví dụ khóa service): function từ chối chạy (500 chung), chỉ ghi mã vấn đề. */
  configProblem?: string | null
}

export interface Deps {
  env: FunctionEnv
  /** Gọi hàm SQL (svc_*) bằng service_role. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>
  /** Xác thực JWT của admin với Supabase Auth; trả về user id hoặc null. */
  getUserIdFromJwt: (jwt: string) => Promise<string | null>
  /** Ký URL tạm cho các đường dẫn trong bucket riêng tư story-images. */
  signImages: (paths: string[], ttlSeconds: number) => Promise<SignedImage[]>
  randomBytes?: RandomBytes
  log?: (event: string, detail: Record<string, string>) => void
}

export const MAX_SIGNED_URL_TTL_SECONDS = 600
export const MAX_IMAGE_PATHS = 50
const STORAGE_PATH = /^uploads\/[A-Za-z0-9._-]{1,200}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const CHILD_FUNCTIONS: readonly FunctionName[] = [
  'create-child-session',
  'validate-child-session',
  'revoke-child-session',
  'child-list-stories',
  'child-get-story',
  'issue-story-image-url',
]

const asRecord = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

export async function handleRequest(name: FunctionName, req: Request, deps: Deps): Promise<Response> {
  const origin = req.headers.get('origin')
  const headers = baseHeaders(origin, { allowedOrigins: deps.env.allowedOrigins })
  const reply = (status: number, body: unknown, extra: Record<string, string> = {}) => jsonResponse(status, body, headers, extra)
  const log = deps.log ?? ((event, detail) => console.error(`[${name}] ${event}`, JSON.stringify(detail)))

  if (req.method === 'OPTIONS') {
    return isOriginAllowed(origin, deps.env.allowedOrigins) && origin !== null
      ? new Response(null, { status: 204, headers })
      : new Response(null, { status: 403, headers })
  }
  if (req.method !== 'POST') return reply(405, { error: 'method_not_allowed' }, { allow: 'POST, OPTIONS' })
  if (!isOriginAllowed(origin, deps.env.allowedOrigins)) return reply(403, { error: 'forbidden' })
  if (deps.env.configProblem) {
    log('config_error', { problem: deps.env.configProblem }) // chỉ mã vấn đề, KHÔNG ghi giá trị khóa
    return reply(500, { error: 'server_error' })
  }
  if (deps.env.pepper.length < MIN_PEPPER_LENGTH) {
    log('config_error', { problem: 'pepper_missing_or_short' }) // KHÔNG ghi giá trị
    return reply(500, { error: 'server_error' })
  }

  const body = await readJsonBody(req)
  if (!body.ok) return reply(body.status, { error: body.status === 415 ? 'unsupported_media_type' : body.status === 413 ? 'too_large' : 'bad_request' })

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    try {
      return await deps.rpc(fn, args)
    } catch {
      return { data: null, error: { code: 'EXCEPTION', message: 'rpc_failed' } } as RpcResult
    }
  }
  const serverError = (event: string, code?: string | null) => {
    log(event, { code: String(code ?? 'unknown') }) // chỉ mã lỗi, không ghi nội dung/giá trị bí mật
    return reply(500, { error: 'server_error' })
  }
  const input = { req, deps, body: body.value, reply, rpc, serverError }

  switch (name) {
    case 'create-child-session':
      return createChildSession(input)
    case 'validate-child-session':
    case 'revoke-child-session':
    case 'child-list-stories':
    case 'child-get-story':
    case 'issue-story-image-url':
      return childRequest(name, input)
    case 'admin-create-group':
    case 'admin-reset-group-code':
    case 'admin-get-group-code':
      return adminRequest(name, input)
  }
}

interface Input {
  req: Request
  deps: Deps
  body: Record<string, unknown>
  reply: (status: number, body: unknown, extra?: Record<string, string>) => Response
  rpc: (fn: string, args: Record<string, unknown>) => Promise<RpcResult>
  serverError: (event: string, code?: string | null) => Response
}

// ───────────── Trẻ: tạo phiên bằng mã ─────────────
async function createChildSession({ req, deps, body, reply, rpc, serverError }: Input): Promise<Response> {
  const invalid = () => reply(401, { error: 'invalid_code' })
  const raw = body.code
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64) return invalid()

  const normalized = normalizeAccessCode(raw)
  // Sai định dạng thì chắc chắn sai: không cần chạm database (và không thể dùng để dò gì).
  if (!isWellFormedAccessCode(normalized)) return invalid()

  const { pepper, sessionTtlSeconds } = deps.env
  const token = generateSessionToken(deps.randomBytes)
  // Nguồn giới hạn tốc độ: 'ip:<HMAC>' CHỈ khi có IP lấy từ header đã được cấu hình tin cậy; ngược lại 'global'.
  // Không bao giờ dùng giá trị header client tự khai khi chưa cấu hình, và không có đường nào để bỏ qua giới hạn.
  const ipKey = clientIpKey(req.headers, deps.env.clientIp)
  const { data, error } = await rpc('svc_create_child_session', {
    p_code_hash: await hashCode(pepper, normalized),
    p_token_hash: await hashToken(pepper, token),
    p_bucket: ipKey === null ? 'global' : `ip:${await hashIp(pepper, ipKey)}`,
    p_ttl_seconds: sessionTtlSeconds,
  })
  if (error) return serverError('create_session_rpc_error', error.code)

  const result = asRecord(data)
  if (result.ok === true) {
    return reply(200, { sessionToken: token, expiresAt: result.expires_at })
  }
  if (result.reason === 'rate_limited') {
    const retryAfter = Math.max(1, Math.min(3600, Number(result.retry_after) || 60))
    return reply(429, { error: 'rate_limited', retryAfter }, { 'retry-after': String(retryAfter) })
  }
  return invalid()
}

// ───────────── Trẻ: mọi thao tác cần phiên hợp lệ ─────────────
async function childRequest(
  name: 'validate-child-session' | 'revoke-child-session' | 'child-list-stories' | 'child-get-story' | 'issue-story-image-url',
  { req, deps, body, reply, rpc, serverError }: Input,
): Promise<Response> {
  const token = req.headers.get('x-child-session') ?? ''
  const unauthorized = () => reply(401, { error: 'session_invalid' })
  // Token sai định dạng không thể hợp lệ: từ chối ngay, không chạm database.
  if (!isWellFormedToken(token)) return name === 'revoke-child-session' ? reply(200, { ok: true }) : unauthorized()
  const p_token_hash = await hashToken(deps.env.pepper, token)

  if (name === 'validate-child-session') {
    const { data, error } = await rpc('svc_validate_child_session', { p_token_hash })
    if (error) return serverError('validate_rpc_error', error.code)
    const r = asRecord(data)
    return r.valid === true ? reply(200, { valid: true, expiresAt: r.expires_at }) : unauthorized()
  }

  if (name === 'revoke-child-session') {
    const { error } = await rpc('svc_revoke_child_session', { p_token_hash })
    if (error) return serverError('revoke_rpc_error', error.code)
    return reply(200, { ok: true }) // idempotent: luôn thành công, không tiết lộ phiên có tồn tại hay không
  }

  if (name === 'child-list-stories') {
    const { data, error } = await rpc('svc_child_list_stories', { p_token_hash })
    if (error) return serverError('list_rpc_error', error.code)
    const r = asRecord(data)
    return r.valid === true ? reply(200, { stories: Array.isArray(r.stories) ? r.stories : [] }) : unauthorized()
  }

  if (name === 'child-get-story') {
    const id = body.id
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) return reply(404, { error: 'not_found' })
    const { data, error } = await rpc('svc_child_get_story', { p_token_hash, p_story_id: id })
    if (error) return serverError('get_story_rpc_error', error.code)
    const r = asRecord(data)
    if (r.valid !== true) return unauthorized()
    return r.story ? reply(200, { story: r.story }) : reply(404, { error: 'not_found' })
  }

  // issue-story-image-url
  const paths = body.paths
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_IMAGE_PATHS || !paths.every((p) => typeof p === 'string' && STORAGE_PATH.test(p))) {
    return reply(400, { error: 'bad_request' })
  }
  const { data, error } = await rpc('svc_child_authorize_images', { p_token_hash, p_paths: [...new Set(paths as string[])] })
  if (error) return serverError('authorize_images_rpc_error', error.code)
  const r = asRecord(data)
  if (r.valid !== true) return unauthorized()

  // Chỉ ký URL cho ảnh đã được database xác nhận thuộc bản XUẤT BẢN của truyện nhóm được xem. Ảnh khác bị lặng lẽ bỏ qua.
  const allowed = (Array.isArray(r.images) ? r.images : []).map(asRecord)
  if (allowed.length === 0) return reply(200, { images: [] })
  const ttl = Math.min(Math.max(deps.env.signedUrlTtlSeconds, 30), MAX_SIGNED_URL_TTL_SECONDS)
  let signed: SignedImage[]
  try {
    signed = await deps.signImages(allowed.map((a) => String(a.path)), ttl)
  } catch {
    return serverError('sign_images_error', 'EXCEPTION')
  }
  const urlByPath = new Map(signed.map((s) => [s.path, s.url]))
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString()
  return reply(200, {
    images: allowed.flatMap((a) => {
      const url = urlByPath.get(String(a.path))
      return url ? [{ path: a.path, url, width: a.width, height: a.height, expiresAt }] : []
    }),
  })
}

// ───────────── Admin: tạo nhóm / đặt lại mã (cần pepper nên làm ở đây) ─────────────
async function adminRequest(name: 'admin-create-group' | 'admin-reset-group-code' | 'admin-get-group-code', { req, deps, body, reply, rpc, serverError }: Input): Promise<Response> {
  const jwt = bearerToken(req.headers)
  if (!jwt) return reply(401, { error: 'unauthorized' })
  let userId: string | null
  try {
    userId = await deps.getUserIdFromJwt(jwt)
  } catch {
    return serverError('auth_error', 'EXCEPTION')
  }
  if (!userId) return reply(401, { error: 'unauthorized' })

  // QUYỀN ADMIN do database quyết định; không tin bất kỳ user_id/group_id nào do client gửi.
  const actorId: string = userId // danh tính ĐÃ XÁC MINH từ JWT (không bao giờ lấy từ body); dùng cho nhật ký xem mã
  const check = await rpc('svc_is_admin', { p_user_id: actorId })
  if (check.error) {
    // adminRequest không nhận `log` từ handleRequest nên dựng lại cùng mặc định; chỉ ghi mã lỗi + thông điệp lỗi RPC (cắt 200 ký tự).
    const log = deps.log ?? ((event, detail) => console.error(`[${name}] ${event}`, JSON.stringify(detail)))
    log('is_admin_rpc_error', {
      code: String(check.error.code ?? 'unknown'),
      message: String(check.error.message ?? '').slice(0, 200),
    })
    return reply(500, { error: 'server_error' })
  }
  if (check.data !== true) return reply(403, { error: 'forbidden' })

  const { pepper } = deps.env
  // Khóa két mã: kiểm tra nghiêm ngặt (validateVaultKey). Khi bị từ chối chỉ ghi MÃ lý do (vault_key_missing/format/length/weak/same_as_pepper),
  // không bao giờ ghi giá trị khóa, mã hay bản mã.
  const keyCheck = validateVaultKey(deps.env.vaultKey, pepper)
  const vaultKey = keyCheck.ok ? keyCheck.key : null
  const keyProblem = keyCheck.ok ? null : `vault_key_${keyCheck.reason}`
  // Phân biệt cho ADMIN (chỉ mã ngắn, không có giá trị khóa): chưa đặt khóa (missing) khác với đã đặt nhưng không hợp lệ (mọi lý do khác).
  const keyState: 'ok' | 'not_configured' | 'invalid_key' = keyCheck.ok ? 'ok' : keyCheck.reason === 'missing' ? 'not_configured' : 'invalid_key'
  const seal = async (code: string, codeHash: string): Promise<string | null> => {
    if (vaultKey === null) return null
    try {
      return await encryptCode(vaultKey, code, codeHash, deps.randomBytes)
    } catch {
      return null // không bao giờ làm hỏng việc tạo/đặt lại mã chỉ vì két lỗi: mã vẫn hiện một lần như trước
    }
  }
  const logProblem = (event: string, problem: string) => (deps.log ?? ((e, detail) => console.error(`[${name}] ${e}`, JSON.stringify(detail))))(event, { problem })
  /** true nếu mã đã được lưu mã hóa; ngược lại ghi nhận (chỉ mã vấn đề) rằng admin sẽ không xem lại được mã này. */
  const stored = (cipher: string | null) => {
    if (cipher === null) logProblem('vault_not_stored', keyProblem ?? 'encrypt_failed')
    return cipher !== null
  }
  /** Khi KHÔNG lưu được bản mã: vì sao (để giao diện báo đúng việc cần làm). Chỉ là mã ngắn; chưa có khóa ≠ khóa không hợp lệ ≠ lỗi mã hóa. */
  const storeProblem = (cipher: string | null) => (cipher !== null ? {} : { storeProblem: keyState === 'ok' ? 'encrypt_failed' : keyState })
  /**
   * Nhật ký xem mã: ghi một dòng `code_viewed` (người xem = actorId từ JWT đã xác minh, nhóm = groupId đã kiểm UUID và tồn tại; thời điểm do DATABASE đặt) vào
   * bảng admin_audit_log (migration 10) TRƯỚC khi trả mã. Hàm SQL tự từ chối nếu actor không phải admin hoặc nhóm không tồn tại. Chỉ coi là đã ghi khi
   * hàm trả đúng `true`; lỗi/kết quả lạ → false (KHÔNG trả mã). Không ghi mã, hash, bản mã hay khóa; log chỉ có mã lỗi.
   */
  const recordCodeView = async (groupId: string): Promise<boolean> => {
    const { data, error } = await rpc('svc_record_code_view', { p_actor_user_id: actorId, p_group_id: groupId })
    if (error || data !== true) {
      logProblem('audit_write_failed', error ? `rpc_${String(error.code ?? 'unknown')}` : 'unexpected_result')
      return false
    }
    return true
  }

  if (name === 'admin-get-group-code') {
    const id = body.groupId
    if (typeof id !== 'string' || !UUID.test(id)) return reply(400, { error: 'invalid_group' })
    const { data, error } = await rpc('svc_get_group_code_cipher', { p_group_id: id })
    if (error) return error.code === 'P0002' ? reply(404, { error: 'not_found' }) : serverError('get_code_rpc_error', error.code)
    const row = asRecord(data)
    const codeHash = typeof row.codeHash === 'string' ? row.codeHash : ''
    const cipher = typeof row.codeCipher === 'string' ? row.codeCipher : null
    // Nhóm tạo trước khi có két mã: không có gì để giải. Không phải lỗi.
    if (cipher === null) return reply(200, { code: null, reason: 'not_stored' })
    if (vaultKey === null) {
      logProblem('vault_not_configured', keyProblem ?? 'vault_key_missing')
      // chưa đặt khóa → 'vault_not_configured'; đã đặt nhưng không hợp lệ → 'vault_key_invalid' (admin cần sửa cấu hình CODE_VAULT_KEY). Không có giá trị khóa trong phản hồi.
      return reply(200, { code: null, reason: keyState === 'invalid_key' ? 'vault_key_invalid' : 'vault_not_configured' })
    }
    const plain = await decryptCode(vaultKey, cipher, codeHash)
    // Chỉ trả mã khi nó THỰC SỰ là mã đăng nhập hiện tại của nhóm: đúng định dạng và HMAC(mã) khớp code_hash đang lưu.
    if (plain === null || !isWellFormedAccessCode(plain) || (await hashCode(pepper, plain)) !== codeHash) {
      logProblem('vault_unreadable', 'decrypt_or_integrity_failed')
      return reply(200, { code: null, reason: 'unreadable' })
    }
    // Fail-closed: chưa ghi được nhật ký thì KHÔNG trả mã (503). Chỉ riêng việc XEM mã bị chặn; tạo/đổi tên/khóa/đặt lại mã không đi qua đây nên không bị ảnh hưởng.
    if (!(await recordCodeView(id))) return reply(503, { error: 'audit_unavailable' })
    return reply(200, { code: formatAccessCode(plain) })
  }

  if (name === 'admin-create-group') {
    const groupName = typeof body.name === 'string' ? body.name.trim() : ''
    // eslint-disable-next-line no-control-regex -- cố ý: từ chối ký tự điều khiển trong tên nhóm
    if (groupName.length < 1 || groupName.length > 100 || /[\u0000-\u001f\u007f]/.test(groupName)) return reply(400, { error: 'invalid_name' })

    for (let attempt = 0; attempt < 3; attempt++) {
      const code = generateAccessCode(deps.randomBytes)
      const codeHash = await hashCode(pepper, code)
      const cipher = await seal(code, codeHash)
      const { data, error } = await rpc('svc_create_access_group', { p_name: groupName, p_code_hash: codeHash, p_code_cipher: cipher })
      if (!error) return reply(201, { group: asRecord(data), code: formatAccessCode(code), stored: stored(cipher), ...storeProblem(cipher) })
      const message = String(error.message ?? '')
      if (error.code === '23505' && message.includes('access_groups_name_key')) return reply(409, { error: 'name_taken' })
      if (error.code === '23505' && message.includes('access_groups_code_hash_key')) continue // trùng mã (cực hiếm): sinh mã khác
      return serverError('create_group_rpc_error', error.code)
    }
    return serverError('create_group_code_collision', 'RETRY_EXHAUSTED')
  }

  // admin-reset-group-code
  const groupId = body.groupId
  if (typeof groupId !== 'string' || !UUID.test(groupId)) return reply(400, { error: 'invalid_group' })
  for (let attempt = 0; attempt < 3; attempt++) {
    const code = generateAccessCode(deps.randomBytes)
    const codeHash = await hashCode(pepper, code)
    const cipher = await seal(code, codeHash)
    const { data, error } = await rpc('svc_reset_group_code', { p_group_id: groupId, p_code_hash: codeHash, p_code_cipher: cipher })
    if (!error) return reply(200, { group: asRecord(data), code: formatAccessCode(code), stored: stored(cipher), ...storeProblem(cipher) })
    if (error.code === 'P0002') return reply(404, { error: 'not_found' })
    if (error.code === '23505') continue
    return serverError('reset_code_rpc_error', error.code)
  }
  return serverError('reset_code_collision', 'RETRY_EXHAUSTED')
}

