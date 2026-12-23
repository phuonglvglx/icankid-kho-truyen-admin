// BACKEND SUPABASE GIẢ LẬP (có trạng thái) cho kiểm thử trình duyệt. KHÔNG phải Supabase thật: nó mô phỏng các luật chính của
// migration 02/03/07/08 và các Edge Function của bé để kiểm tra HÀNH VI GIAO DIỆN và HỢP ĐỒNG gọi API (đúng RPC, đúng tham số,
// đúng thứ tự, hoàn tác khi lỗi). Nó KHÔNG chứng minh RLS, Storage hay Edge Function thật hoạt động.
import { MOCK_SUPABASE_URL } from './servers.mjs'

const SB = MOCK_SUPABASE_URL
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-child-session, x-client-info, prefer, accept, accept-profile, content-profile, range, x-upsert, cache-control, *',
  'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'access-control-expose-headers': '*',
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const fakeJwt = (sub, email) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, email, role: 'authenticated', aud: 'authenticated', exp: 4102444800 })}.mock`
const PDF_PATH = /^sources\/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$/
const IMG_PATH = /^uploads\/[A-Za-z0-9._-]+$/
const STORY_ID = /^[a-z0-9][a-z0-9-]{0,79}$/
const CATEGORIES = ['animals', 'lessons', 'adventure', 'fairy-tale']
const SMALL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#fc0"/></svg>'

export const ADMIN = { email: 'admin@test.example', password: 'mat-khau-admin-1', id: '00000000-0000-0000-0000-00000000a001' }
export const GROUP_CODE = 'ABCDEFGHJK'

/** Tách các phần của một thân multipart/form-data (nhị phân an toàn). */
function parseMultipart(buffer, contentType) {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType ?? '')
  if (!boundary) return []
  const delimiter = Buffer.from(`--${boundary[1] ?? boundary[2]}`)
  const parts = []
  let pos = buffer.indexOf(delimiter)
  while (pos !== -1) {
    const next = buffer.indexOf(delimiter, pos + delimiter.length)
    if (next === -1) break
    const raw = buffer.subarray(pos + delimiter.length + 2, next - 2) // bỏ CRLF đầu và cuối phần
    const headerEnd = raw.indexOf('\r\n\r\n')
    const headers = raw.subarray(0, headerEnd).toString('latin1')
    parts.push({ headers, type: /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? '', body: raw.subarray(headerEnd + 4) })
    pos = next
  }
  return parts
}

export function createBackend() {
  const st = {
    stories: new Map(), // id → { id, category, cover_image, status, created_at, updated_at, draft:{title,description,pages}, published:null|{...} }
    sources: new Map(), // story_id → row
    images: new Map(), // path → row (story_images)
    objects: { 'story-pdfs': new Map(), 'story-images': new Map() }, // path → { type, size, body }
    sessions: new Map(), // token → groupId
    calls: [], // { method, path, body }
    requests: [], // mọi yêu cầu tới SB: { path, authorization, apikey }
    faults: {},
    signSeq: 0, // bộ đếm lượt cấp URL ký cho bé (xem issue-story-image-url)
    counter: 0,
    groups: [{ id: 'g1', name: 'Lớp thử', code: GROUP_CODE, status: 'active', storyAccess: 'all' }],
  }
  /** Hàng như admin_list_access_groups (KHÔNG có mã/hash/bản mã). */
  const groupRow = (g) => ({
    id: g.id, name: g.name, status: g.status, code_version: g.codeVersion ?? 1, story_access: g.storyAccess ?? 'all', selected_story_count: 0,
    active_sessions: [...st.sessions.values()].filter((id) => id === g.id).length, last_session_at: null,
    code_updated_at: g.codeUpdatedAt ?? '2026-12-01T00:00:00Z', created_at: g.createdAt ?? '2026-12-01T00:00:00Z', updated_at: g.createdAt ?? '2026-12-01T00:00:00Z',
  })
  // Mã giả lập: ĐÚNG bảng ký tự và định dạng của hệ thống thật (accessCode.ts), sinh tuần tự để kiểm thử lặp lại được.
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const newCode = () => {
    st.codeSeq = (st.codeSeq ?? 0) + 1
    let x = st.codeSeq * 2654435761
    let out = ''
    for (let i = 0; i < 10; i++) {
      x = (x * 1103515245 + 12345) % 2147483648
      out += ALPHABET[x % ALPHABET.length]
    }
    return out
  }
  const dashed = (code) => `${code.slice(0, 5)}-${code.slice(5)}`
  const uuid = () => `00000000-0000-4000-8000-${String(++st.counter).padStart(12, '0')}`
  const now = () => new Date().toISOString()

  /** Lỗi tiêm: { status, message?, code?, times?, nth? } hoặc 'network'. `nth`: chỉ lần gọi thứ n; `times`: số lần còn lại. */
  const hit = (name) => {
    const f = st.faults[name]
    if (!f) return null
    const counterKey = `${name}#count`
    st[counterKey] = (st[counterKey] ?? 0) + 1
    if (f.nth && st[counterKey] !== f.nth) return null
    if (f.times !== undefined) {
      if (f.times <= 0) return null
      f.times--
    }
    return f
  }

  const blocksOf = (page) =>
    page.blocks.map((b, i) => ({ id: `blk-${st.counter}-${i}`, sort_order: i, type: b.type, content: b.type === 'text' ? b.content : null, image_path: b.type === 'image' ? b.image_path : null, alt: b.alt ?? '' }))
  const versionRow = (kind, c) => ({
    kind, title: c.title, description: c.description, published_at: kind === 'published' ? c.at : null, updated_at: now(),
    story_pages: c.pages.map((p, i) => ({ page_number: i + 1, story_blocks: blocksOf(p) })),
  })
  const storyRow = (s) => ({
    id: s.id, category: s.category, cover_image: s.cover_image, status: s.status, created_at: s.created_at, updated_at: s.updated_at,
    story_versions: [versionRow('draft', s.draft), ...(s.published ? [versionRow('published', s.published)] : [])],
  })
  const publishedPaths = (s) => (s.published?.pages ?? []).flatMap((p) => p.blocks.filter((b) => b.type === 'image').map((b) => b.image_path))

  const api = {
    state: st,
    SB,
    faults: st.faults,
    story: (id) => st.stories.get(id),
    publishedCount: () => [...st.stories.values()].filter((s) => s.published).length,
    objectCount: (bucket) => st.objects[bucket].size,
    callNames: () => st.calls.map((c) => c.name),
    clearCalls: () => {
      st.calls.length = 0
    },
    /**
     * Đặt sẵn một truyện ĐÃ XUẤT BẢN cùng các ảnh của nó (để thử luồng đọc của bé mà không cần nhập PDF).
     * pages: mảng các trang; mỗi trang là mảng khối { type:'text', content } hoặc { type:'image', path, alt? }.
     * images: { path: { type, body(Buffer) } } được đưa vào bucket story-images.
     */
    seedPublishedStory: ({ id, title, pages, images = {}, category = 'animals', cover = '/illustrations/s1-cover.svg' }) => {
      const at = now()
      const content = {
        title,
        description: 'Truyện thử',
        at,
        pages: pages.map((blocks) => ({ blocks: blocks.map((b) => (b.type === 'image' ? { type: 'image', image_path: b.path, alt: b.alt ?? '' } : { type: 'text', content: b.content })) })),
      }
      st.stories.set(id, { id, category, cover_image: cover, status: 'published', created_at: at, updated_at: at, draft: content, published: content })
      for (const [path, img] of Object.entries(images)) {
        st.objects['story-images'].set(path, { type: img.type, size: img.body.length, body: img.body })
        st.images.set(path, { path, width: img.width ?? 1, height: img.height ?? 1, created_at: at })
      }
    },
  }

  /** Gắn backend vào một BrowserContext. */
  api.attach = async (ctx) => {
    await ctx.route(`${SB}/**`, async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const path = url.pathname
      const method = req.method()
      const headers = req.headers()
      const reply = (status, body, extra = {}) =>
        route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json', ...extra }, body: body === undefined ? '' : JSON.stringify(body) })
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
      st.requests.push({ method, path, authorization: headers.authorization ?? '', apikey: headers.apikey ?? '' })
      if (st.faults.network) return route.abort('failed')

      let body = null
      const raw = req.postDataBuffer()
      const ctype = headers['content-type'] ?? ''
      if (raw && ctype.includes('json')) {
        try {
          body = JSON.parse(raw.toString('utf8'))
        } catch {
          body = null
        }
      }
      const bearer = (headers.authorization ?? '').replace(/^Bearer /, '')
      const isAdmin = bearer.startsWith('admin.')
      const record = (name) => st.calls.push({ method, path, name, body })
      const wantsObject = (headers.accept ?? '').includes('vnd.pgrst.object')
      const param = (key) => (url.searchParams.get(key) ?? '').replace(/^(eq|neq)\./, '')

      // ───────── Auth ─────────
      if (path === '/auth/v1/token') {
        const grant = url.searchParams.get('grant_type')
        if (grant === 'password') {
          if (body?.email !== ADMIN.email || body?.password !== ADMIN.password) return reply(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
          const access = `admin.${fakeJwt(ADMIN.id, ADMIN.email)}`
          return reply(200, {
            access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: `refresh-${++st.counter}`,
            user: { id: ADMIN.id, aud: 'authenticated', role: 'authenticated', email: ADMIN.email, email_confirmed_at: now(), app_metadata: {}, user_metadata: {}, identities: [], created_at: now(), updated_at: now() },
          })
        }
        return reply(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' })
      }
      if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS })
      if (path === '/auth/v1/user') return isAdmin ? reply(200, { id: ADMIN.id, aud: 'authenticated', email: ADMIN.email, app_metadata: {}, user_metadata: {}, created_at: now() }) : reply(401, { code: 401, msg: 'invalid JWT' })

      // ───────── Edge Functions của bé ─────────
      if (path.startsWith('/functions/v1/')) {
        const fn = path.replace('/functions/v1/', '')
        const token = headers['x-child-session'] ?? ''
        // Mô phỏng admin-create-group / admin-reset-group-code / admin-get-group-code (hợp đồng + hành vi, KHÔNG phải mã hóa thật: xem codeVault.test.ts).
        // Nhóm có `vault: true` = có bản mã (xem lại được); `vault: false` = nhóm cũ (not_stored). Lỗi tiêm: st.faults[fn] = { status, delayMs }.
        if (fn.startsWith('admin-')) {
          st.calls.push({ method, path, name: fn, body })
          if (!isAdmin) return reply(401, { error: 'unauthorized' })
          const f = hit(fn)
          if (f?.delayMs) await new Promise((resolve) => setTimeout(resolve, f.delayMs))
          if (f === 'network') return route.abort('failed')
          if (f?.status) return reply(f.status, { error: 'server_error' })
          // vaultKeyMissing = chưa đặt khóa; vaultKeyInvalid = đã đặt nhưng không hợp lệ (cả hai: không lưu được bản mã)
          const stored = !st.faults.vaultKeyMissing && !st.faults.vaultKeyInvalid
          const storeProblem = stored ? {} : { storeProblem: st.faults.vaultKeyInvalid ? 'invalid_key' : 'not_configured' }
          if (fn === 'admin-create-group') {
            const name = String(body?.name ?? '').trim()
            if (name.length < 1 || name.length > 100) return reply(400, { error: 'invalid_name' })
            if (st.groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) return reply(409, { error: 'name_taken' })
            const code = newCode()
            const g = { id: uuid(), name, code, status: 'active', storyAccess: 'all', vault: stored, codeVersion: 1, createdAt: now(), codeUpdatedAt: now() }
            st.groups.push(g)
            return reply(201, { group: { id: g.id, name: g.name, status: g.status, codeVersion: 1, createdAt: g.createdAt }, code: dashed(code), stored, ...storeProblem })
          }
          const g = st.groups.find((x) => x.id === body?.groupId)
          if (fn === 'admin-reset-group-code') {
            if (!g) return reply(404, { error: 'not_found' })
            g.code = newCode() // mã cũ hết hiệu lực ngay: create-child-session so với g.code
            g.vault = stored
            g.codeVersion = (g.codeVersion ?? 1) + 1
            g.codeUpdatedAt = now()
            for (const [tok, id] of st.sessions) if (id === g.id) st.sessions.delete(tok)
            return reply(200, { group: { id: g.id, name: g.name, status: g.status, codeVersion: g.codeVersion }, code: dashed(g.code), stored, ...storeProblem })
          }
          if (fn === 'admin-get-group-code') {
            if (!g) return reply(404, { error: 'not_found' })
            if (!g.vault) return reply(200, { code: null, reason: 'not_stored' })
            if (st.faults.vaultKeyInvalid) return reply(200, { code: null, reason: 'vault_key_invalid' })
            if (st.faults.vaultKeyMissing) return reply(200, { code: null, reason: 'vault_not_configured' })
            // Mô phỏng nhật ký xem mã (fail-closed): ghi TRƯỚC khi trả mã; `faults.auditDown` = không ghi được → 503, KHÔNG trả mã.
            if (st.faults.auditDown) return reply(503, { error: 'audit_unavailable' })
            ;(st.audit ??= []).push({ event: 'code_viewed', actor: ADMIN.id, group: g.id })
            return reply(200, { code: dashed(g.code) })
          }
          return reply(404, { error: 'not_found' })
        }
        const group = st.groups.find((g) => g.id === st.sessions.get(token) && g.status === 'active')
        if (fn === 'create-child-session') {
          const g = st.groups.find((x) => x.status === 'active' && x.code === String(body?.code ?? '').replace(/[\s-]/g, '').toUpperCase())
          if (!g) return reply(401, { error: 'invalid_code' })
          const t = `child${String(++st.counter).padStart(39, '0')}A`.slice(0, 43)
          st.sessions.set(t, g.id)
          return reply(200, { sessionToken: t, expiresAt: new Date(Date.now() + 86400e3).toISOString() })
        }
        if (fn === 'validate-child-session') return group ? reply(200, { valid: true }) : reply(401, { error: 'session_invalid' })
        if (fn === 'revoke-child-session') {
          st.sessions.delete(token)
          return reply(200, { ok: true })
        }
        if (!group) return reply(401, { error: 'session_invalid' })
        const visible = [...st.stories.values()].filter((s) => s.published) // CHỈ bản xuất bản (mô phỏng svc_child_*)
        if (fn === 'child-list-stories') {
          return reply(200, { stories: visible.map((s) => ({ id: s.id, title: s.published.title, description: s.published.description, coverImage: s.cover_image, category: s.category, publishedAt: s.published.at })) })
        }
        if (fn === 'child-get-story') {
          const s = visible.find((x) => x.id === body?.id)
          if (!s) return reply(404, { error: 'not_found' })
          return reply(200, {
            story: {
              id: s.id, title: s.published.title, description: s.published.description, coverImage: s.cover_image, category: s.category, publishedAt: s.published.at,
              pages: s.published.pages.map((p, i) => ({ pageNumber: i + 1, blocks: p.blocks.map((b, j) => ({ id: `b${i}-${j}`, type: b.type, content: b.content ?? null, imagePath: b.image_path ?? null, alt: b.alt ?? '', sortOrder: j })) })),
            },
          })
        }
        if (fn === 'issue-story-image-url') {
          // Mô phỏng svc_child_authorize_images: CHỈ ảnh nằm trong khối của bản xuất bản của truyện được xem
          const allowed = new Set(visible.flatMap(publishedPaths))
          const images = (body?.paths ?? []).filter((p) => allowed.has(p) && st.objects['story-images'].has(p))
          st.calls.push({ method, path, name: 'issue-story-image-url', body })
          return reply(200, {
            // `g` = số thứ tự lượt cấp (mỗi URL ký là DUY NHẤT, để phép thử phân biệt "URL cũ" với "URL mới"); `issueTtlMs` chỉnh hạn dùng của URL.
            images: images.map((p) => ({ path: p, url: `${SB}/storage/v1/object/sign/story-images/${p}?token=child&g=${++st.signSeq}`, width: st.images.get(p)?.width ?? 10, height: st.images.get(p)?.height ?? 10, expiresAt: new Date(Date.now() + (st.faults.issueTtlMs ?? 300e3)).toISOString() })),
          })
        }
        return reply(404, { error: 'not_found' })
      }

      // ───────── Storage ─────────
      if (path.startsWith('/storage/v1/object/')) {
        const rest = path.replace('/storage/v1/object/', '')
        // Ký URL (admin)
        if (method === 'POST' && rest.startsWith('sign/')) {
          const [bucket, ...p] = rest.slice(5).split('/')
          const objectPath = decodeURIComponent(p.join('/'))
          record('sign')
          if (!isAdmin) return reply(403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' })
          if (!st.objects[bucket]?.has(objectPath)) return reply(404, { statusCode: '404', error: 'not_found', message: 'Object not found' })
          return reply(200, { signedURL: `/object/sign/${bucket}/${p.join('/')}?token=admin` })
        }
        // Tải xuống bằng URL ký
        if (method === 'GET' && rest.startsWith('sign/')) {
          const [bucket, ...p] = rest.slice(5).split('/')
          const obj = st.objects[bucket]?.get(decodeURIComponent(p.join('/')))
          // Lỗi tiêm cho phép thử preload: { status?, noCors?, delayMs?, match?, times? }. match = chỉ áp dụng cho đường dẫn chứa
          // chuỗi này. noCors = mô phỏng Storage không cho phép fetch chéo origin: yêu cầu loại "fetch" bị hủy như khi
          // trình duyệt chặn CORS (fetch ném TypeError), còn thẻ <img> (no-cors) vẫn tải được. (Không thể chỉ bỏ header CORS khỏi
          // phản hồi: Playwright tự thêm access-control-allow-origin khi fulfill yêu cầu chéo origin.)
          const configured = st.faults.signedDownload
          const fault = configured && (!configured.match || path.includes(configured.match)) ? hit('signedDownload') : null
          if (fault === 'network') return route.abort('failed')
          if (fault?.noCors && req.resourceType() === 'fetch') return route.abort('failed')
          if (fault?.delayMs) await new Promise((resolve) => setTimeout(resolve, fault.delayMs))
          // route.fulfill có thể ném lỗi nếu trình duyệt đã hủy yêu cầu trong lúc chờ (đúng điều phép thử "rời truyện" muốn): bỏ qua
          if (fault?.status) return route.fulfill({ status: fault.status, headers: { ...CORS, 'content-type': 'application/json' }, body: '{"message":"lỗi tải ảnh giả lập"}' }).catch(() => undefined)
          if (!obj) return reply(404, { message: 'not found' })
          const type = obj.type.startsWith('image/') ? obj.type : obj.type
          return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': type }, body: obj.body.length ? obj.body : SMALL_SVG }).catch(() => undefined)
        }
        // Xóa đối tượng
        if (method === 'DELETE') {
          const bucket = rest.split('/')[0]
          record(`storage-remove:${bucket}`)
          const f = hit('removeObject')
          if (f) return reply(f.status ?? 500, { statusCode: String(f.status ?? 500), message: f.message ?? 'lỗi xóa tệp giả lập' })
          if (!isAdmin) return reply(403, { statusCode: '403', message: 'new row violates row-level security policy' })
          const removed = []
          for (const prefix of body?.prefixes ?? []) if (st.objects[bucket]?.delete(prefix)) removed.push({ name: prefix })
          return reply(200, removed)
        }
        // Tải lên
        if (method === 'POST') {
          const [bucket, ...p] = rest.split('/')
          const objectPath = decodeURIComponent(p.join('/'))
          const faultName = bucket === 'story-pdfs' ? 'pdfUpload' : 'imageUpload'
          record(`upload:${bucket}`)
          const f = hit(faultName)
          if (f === 'network') return route.abort('failed')
          if (f) return reply(f.status ?? 500, { statusCode: String(f.status ?? 500), error: 'error', message: f.message ?? 'lỗi tải lên giả lập' })
          if (!isAdmin) return reply(403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' })
          const store = st.objects[bucket]
          if (!store) return reply(404, { statusCode: '404', message: 'Bucket not found' })
          const part = parseMultipart(raw ?? Buffer.alloc(0), ctype).at(-1)
          const type = part?.type ?? ''
          const size = part?.body.length ?? 0
          // Luật của bucket (migration 04 / 07) + khuôn tên (policy INSERT của story-pdfs)
          if (bucket === 'story-pdfs') {
            if (!PDF_PATH.test(objectPath)) return reply(403, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' })
            if (type !== 'application/pdf') return reply(415, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` })
            if (size > 20 * 1024 * 1024) return reply(413, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' })
          } else if (!['image/png', 'image/jpeg', 'image/webp'].includes(type) || size > 10 * 1024 * 1024) {
            return reply(415, { statusCode: '415', error: 'invalid_mime_type', message: `mime type ${type} is not supported` })
          }
          if (store.has(objectPath)) return reply(409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' })
          store.set(objectPath, { type, size, body: part?.body ?? Buffer.alloc(0) })
          return reply(200, { Key: `${bucket}/${objectPath}`, Id: uuid() })
        }
      }

      // ───────── REST (PostgREST) ─────────
      if (path.startsWith('/rest/v1/')) {
        const name = path.replace('/rest/v1/', '')
        if (name === 'rpc/is_admin') return isAdmin ? reply(200, true) : reply(401, { code: '42501', message: 'permission denied for function is_admin' })
        // Trang Tổng quan đọc danh sách nhóm: mock chỉ cần trả về danh sách rỗng (nhóm của bé được mô phỏng riêng ở Edge Function).
        if (name === 'rpc/admin_list_access_groups') {
          if (!isAdmin) return reply(401, { code: '42501', message: 'permission denied' })
          // Mặc định rỗng (các bộ kiểm thử cũ không cần nhóm); bật `backend.state.exposeGroups` để trang Nhóm mã thấy các nhóm của `st.groups`.
          return reply(200, st.exposeGroups ? st.groups.map(groupRow) : [])
        }
        if (!isAdmin) return reply(401, { code: '42501', message: `permission denied for ${name}` })

        // RPC quản trị
        if (name.startsWith('rpc/admin_')) {
          const fn = name.slice(4)
          record(fn)
          const f = hit(fn)
          if (f === 'network') return route.abort('failed')
          if (f) return reply(f.status ?? 500, { code: f.code ?? 'XX000', message: f.message ?? `lỗi ${fn} giả lập` })
          const s = st.stories.get(body?.p_id ?? body?.p_story_id)
          if (fn === 'admin_create_story') {
            if (!STORY_ID.test(body.p_id ?? '') || !CATEGORIES.includes(body.p_category) || !body.p_cover_image) return reply(400, { code: '23514', message: 'check constraint' })
            if (st.stories.has(body.p_id)) return reply(409, { code: '23505', message: 'duplicate key value violates unique constraint "stories_pkey"' })
            st.stories.set(body.p_id, { id: body.p_id, category: body.p_category, cover_image: body.p_cover_image, status: 'processing', created_at: now(), updated_at: now(), draft: { title: String(body.p_title ?? '').trim() || 'Chưa đặt tên', description: body.p_description ?? '', pages: [] }, published: null })
            return route.fulfill({ status: 204, headers: CORS })
          }
          if (!s) return reply(404, { code: 'P0002', message: 'Không tìm thấy truyện này.' })
          if (fn === 'admin_set_story_status') {
            if (!['draft', 'processing', 'review'].includes(body.p_status)) return reply(400, { code: '22023', message: 'Trạng thái không hợp lệ.' })
            if (s.status === 'published' || s.published) return reply(400, { code: 'P0001', message: 'Truyện đang xuất bản: không đổi trạng thái quy trình được.' })
            s.status = body.p_status
          } else if (fn === 'admin_save_draft') {
            if (body.p_title) s.draft.title = body.p_title
            if (body.p_description != null) s.draft.description = body.p_description
            if (body.p_pages) s.draft.pages = body.p_pages.map((pg) => ({ blocks: pg.blocks }))
            s.updated_at = now()
          } else if (fn === 'admin_publish') {
            if (s.draft.pages.every((pg) => pg.blocks.length === 0)) return reply(400, { code: 'P0001', message: 'Không thể xuất bản: truyện chưa có nội dung.' })
            s.published = { ...structuredClone(s.draft), at: now() }
            s.status = 'published'
          } else if (fn === 'admin_unpublish') {
            s.published = null
            if (s.status === 'published') s.status = 'draft'
          } else return reply(404, { message: `mock: không có ${fn}` })
          return route.fulfill({ status: 204, headers: CORS })
        }

        // stories
        if (name === 'stories') {
          if (method === 'GET') {
            const id = param('id')
            if (id) {
              const s = st.stories.get(id)
              if (!s) return wantsObject ? reply(406, { code: 'PGRST116', message: 'The result contains 0 rows' }) : reply(200, [])
              const select = url.searchParams.get('select') ?? ''
              const row = select.includes('story_versions') ? storyRow(s) : { id: s.id, status: s.status, cover_image: s.cover_image }
              return wantsObject ? reply(200, row) : reply(200, [row])
            }
            return reply(200, [...st.stories.values()].map(storyRow))
          }
          if (method === 'PATCH') {
            record('stories-update')
            const f = hit('coverUpdate')
            if (f) return reply(f.status ?? 500, { code: f.code ?? 'XX000', message: f.message ?? 'lỗi đổi bìa giả lập' })
            const s = st.stories.get(param('id'))
            if (!s) return reply(200, [])
            if (body?.cover_image) s.cover_image = body.cover_image
            return reply(200, [{ id: s.id }])
          }
          if (method === 'DELETE') {
            record('stories-delete')
            const s = st.stories.get(param('id'))
            if (!s || s.status === 'published') return reply(200, [])
            st.stories.delete(s.id)
            st.sources.delete(s.id)
            return reply(200, [{ id: s.id }])
          }
        }

        // story_sources
        if (name === 'story_sources') {
          if (method === 'POST') {
            record('story_sources-insert')
            const f = hit('sourceRow')
            if (f) return reply(f.status ?? 500, { code: f.code ?? 'XX000', message: f.message ?? 'lỗi lưu nguồn giả lập' })
            const row = body
            const bad =
              !st.stories.has(row.story_id) || !PDF_PATH.test(row.path ?? '') || !/^[0-9a-f]{64}$/.test(row.sha256 ?? '') || !(row.size_bytes >= 1 && row.size_bytes <= 20971520) ||
              !(row.page_count >= 1 && row.page_count <= 60) || typeof row.extraction !== 'object' || Array.isArray(row.extraction) || JSON.stringify(row.extraction).length > 100000 ||
              !String(row.original_name ?? '').trim() || row.original_name.length > 255
            if (bad) return reply(400, { code: '23514', message: 'violates check constraint (mô phỏng migration 07)' })
            st.sources.set(row.story_id, { ...row, created_at: now() })
            return route.fulfill({ status: 201, headers: CORS })
          }
          if (method === 'GET') {
            const row = st.sources.get(param('story_id'))
            if (!row) return wantsObject ? reply(406, { code: 'PGRST116', message: 'The result contains 0 rows' }) : reply(200, [])
            return wantsObject ? reply(200, row) : reply(200, [row])
          }
        }

        // story_images
        if (name === 'story_images') {
          if (method === 'POST') {
            record('story_images-insert')
            const row = { ...body, created_at: now() }
            if (!IMG_PATH.test(row.path ?? '') || !st.objects['story-images'].has(row.path)) return reply(400, { code: '23514', message: 'path không hợp lệ' })
            st.images.set(row.path, row)
            return reply(201, row)
          }
          if (method === 'GET') {
            const p = param('path')
            if (p) {
              const row = st.images.get(p)
              if (!row) return wantsObject ? reply(406, { code: 'PGRST116', message: 'The result contains 0 rows' }) : reply(200, [])
              return wantsObject ? reply(200, row) : reply(200, [row])
            }
            return reply(200, [...st.images.values()])
          }
          if (method === 'DELETE') {
            record('story_images-delete')
            st.images.delete(param('path'))
            return route.fulfill({ status: 204, headers: CORS })
          }
        }
        if (name === 'story_blocks') {
          // Dùng cho "Dọn ảnh không dùng": mọi khối ảnh của bản nháp VÀ bản xuất bản của mọi truyện (đúng như truy vấn thật).
          const rows = []
          for (const story of st.stories.values()) {
            for (const content of [story.draft, story.published]) {
              for (const page of content?.pages ?? []) {
                for (const block of page.blocks) if (block.type === 'image' && block.image_path) rows.push({ id: `${story.id}-${rows.length}`, image_path: block.image_path })
              }
            }
          }
          return reply(200, rows)
        }
        return reply(404, { message: `mock: không có route ${method} ${path}` })
      }
      return reply(404, { message: `mock: không có route ${path}` })
    })
  }
  return api
}
