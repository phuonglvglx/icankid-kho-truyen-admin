// Quét secret trong source và bundle. Chạy: node scripts/scan-secrets.mjs [thư mục...]   (mặc định: mã nguồn + dist nếu có)
// Thoát mã 1 nếu tìm thấy thứ không được phép công khai. Khóa "anon" (role=anon) được phép: nó công khai theo thiết kế
// và an toàn nhờ RLS; mọi JWT khác (service_role…) đều là lỗi.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const targets = process.argv.slice(2)
const scan = targets.length ? targets : ['src', 'scripts', 'supabase', 'index.html', 'README.md', '.env.example', 'dist'].filter((t) => existsSync(join(root, t)))

const SKIP_DIRS = new Set(['node_modules', '.git'])
const TEXT_EXT = /\.(ts|tsx|js|mjs|cjs|json|html|css|md|sql|txt|toml|env|example|svg|map)$/i

function* files(path) {
  const full = join(root, path)
  const st = statSync(full)
  if (st.isFile()) return yield full
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue
    const child = join(path, entry.name)
    if (entry.isDirectory()) yield* files(child)
    else if (TEXT_EXT.test(entry.name) || entry.name === '.env.example') yield join(root, child)
  }
}

const jwtRole = (token) => {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    return typeof payload.role === 'string' ? payload.role : null
  } catch {
    return null
  }
}

const findings = []
const notes = []
const add = (list, file, what) => list.push(`${relative(root, file)}: ${what}`)

for (const target of scan) {
  for (const file of files(target)) {
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g)) {
      const role = jwtRole(m[0])
      if (role === 'anon') add(notes, file, 'khóa anon công khai (bình thường, an toàn nhờ RLS)')
      else add(findings, file, `JWT có role "${role ?? 'không rõ'}" – KHÔNG được nằm trong source/bundle`)
    }
    if (/sb_secret_[A-Za-z0-9_-]{16,}/.test(text)) add(findings, file, 'khóa bí mật Supabase (sb_secret_…)')
    if (/postgres(ql)?:\/\/[^/\s:@'"`]+:[^@\s'"`]{3,}@[\w.-]+/i.test(text)) add(findings, file, 'chuỗi kết nối database có mật khẩu')
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(text)) add(findings, file, 'private key')
    if (/(service_role|SERVICE_ROLE)[\w]*\s*[:=]\s*['"`][A-Za-z0-9_.-]{20,}['"`]/.test(text)) add(findings, file, 'gán giá trị cho service_role')
  }
}
for (const name of ['.env', '.env.local', '.env.production']) {
  if (existsSync(join(root, name))) add(notes, join(root, name), 'tệp .env có mặt (đã bị .gitignore, không được commit)')
}

console.log(`Đã quét: ${scan.join(', ')}`)
notes.forEach((n) => console.log('  ℹ', n))
if (findings.length) {
  findings.forEach((f) => console.error('  ✗', f))
  console.error(`\n${findings.length} phát hiện nghiêm trọng.`)
  process.exit(1)
}
console.log('  ✓ Không thấy khóa bí mật, mật khẩu hay chuỗi kết nối nào.')
