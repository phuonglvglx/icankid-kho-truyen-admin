// Sinh supabase/seed.sql từ dữ liệu mẫu (src/features/stories/mock-data.ts).
// Chạy: node scripts/generate-seed-sql.mjs
//
// seed.sql là TÙY CHỌN và IDEMPOTENT: truyện nào đã có trong database thì bị BỎ QUA (không ghi đè, không xóa).
// Truyện mẫu đã xuất bản được nạp cả bản nháp lẫn bản xuất bản (giống nhau); truyện khác chỉ có bản nháp.
// Ảnh dùng đường dẫn tĩnh của ứng dụng ("/illustrations/…"), không cần tải gì lên Storage.
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const { mockStories } = await import('../src/features/stories/mock-data.ts')
const q = (value) => `'${String(value).replace(/'/g, "''")}'`

const blocksSql = (pageVar, blocks) =>
  blocks
    .map((block, index) =>
      block.type === 'text'
        ? `(${pageVar}, ${index}, 'text', ${q(block.content)}, null, '')`
        : `(${pageVar}, ${index}, 'image', null, ${q(block.imageUrl)}, ${q(block.alt)})`,
    )
    .join(',\n        ')

const storySql = (story) => {
  const lines = [
    `  if not exists (select 1 from public.stories where id = ${q(story.id)}) then`,
    `    insert into public.stories (id, category, cover_image, status)`,
    `    values (${q(story.id)}, ${q(story.category)}, ${q(story.coverImage)}, ${q(story.status)});`,
    `    insert into public.story_versions (story_id, kind, title, description)`,
    `    values (${q(story.id)}, 'draft', ${q(story.title)}, ${q(story.description)}) returning id into v_draft;`,
  ]
  for (const page of story.pages) {
    lines.push(
      `    insert into public.story_pages (version_id, page_number) values (v_draft, ${page.pageNumber}) returning id into v_page;`,
    )
    if (page.blocks.length > 0) {
      lines.push(
        `    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt) values`,
        `        ${blocksSql('v_page', [...page.blocks].sort((a, b) => a.sortOrder - b.sortOrder))};`,
      )
    }
  }
  if (story.status === 'published') {
    lines.push(
      `    insert into public.story_versions (story_id, kind, title, description, published_at)`,
      `    values (${q(story.id)}, 'published', ${q(story.title)}, ${q(story.description)}, ${q(story.updatedAt)}) returning id into v_pub;`,
      `    perform private.copy_version_content(v_draft, v_pub);`,
    )
  }
  lines.push('  end if;')
  return lines.join('\n')
}

const sql = `-- TỰ SINH bởi scripts/generate-seed-sql.mjs – đừng sửa tay.
-- Nạp truyện mẫu vào database. Idempotent: truyện đã tồn tại thì bỏ qua, không ghi đè.
-- Chạy SAU khi đã áp dụng đủ các migration. Chạy bằng SQL Editor của Supabase Dashboard (quyền postgres).

do $seed$
declare
  v_draft uuid;
  v_pub   uuid;
  v_page  uuid;
begin
${mockStories.map(storySql).join('\n\n')}
end
$seed$;
`
writeFileSync(fileURLToPath(new URL('../supabase/seed.sql', import.meta.url)), sql)
console.log(`Đã tạo supabase/seed.sql (${mockStories.length} truyện, ${sql.length} ký tự)`)
