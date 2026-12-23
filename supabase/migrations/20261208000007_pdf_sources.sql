-- Kho truyện ICANKid – Bước 6A: nguồn PDF của truyện.
--
-- Áp dụng SAU 20261208000006. Là migration MỚI, CHỈ THÊM: không sửa, không xóa bất kỳ đối tượng hay dữ liệu nào đang có,
-- không đổi quyền hay RLS của bảng/hàm hiện hữu, không đụng tới luồng đọc của trẻ (các hàm svc_* và Edge Functions).
--
-- Thêm:
--   1. Bucket RIÊNG TƯ "story-pdfs" lưu PDF gốc (≤ 20 MB, chỉ application/pdf). Chỉ admin đọc/ghi/xóa.
--      Trẻ và anon không có chính sách nào → không có đường đọc. (Bucket "story-images" không đổi; nó chỉ nhận ảnh.)
--      Nếu bucket đã tồn tại với cấu hình khác, migration DỪNG với thông báo rõ và KHÔNG tự sửa.
--   2. Bảng public.story_sources: mỗi truyện tối đa MỘT PDF gốc + siêu dữ liệu + báo cáo trích xuất. Chỉ admin.
--      Không có bản sao nội dung truyện: nội dung vẫn nằm ở story_versions / story_pages / story_blocks / story_images.
--   3. Hai hàm cho admin, SECURITY INVOKER (chạy bằng quyền của người gọi, nên RLS của admin vẫn áp dụng; không cần
--      SECURITY DEFINER vì admin đã có quyền ghi các bảng này theo migration 02):
--        admin_create_story(...)      tạo truyện ở trạng thái 'processing' kèm bản nháp rỗng, nguyên tử
--        admin_set_story_status(...)  chuyển 'draft' | 'processing' | 'review'; KHÔNG bao giờ đặt/bỏ 'published'
--
-- Giữ nguyên bất biến: status = 'published' khi và chỉ khi có bản xuất bản (chỉ admin_publish / admin_unpublish đổi được).
--
-- HOÀN TÁC: xem supabase/rollbacks/20261208000007_pdf_sources.down.sql (chạy tay theo đúng thứ tự, idempotent, nguyên tử,
-- chặn nếu bucket "story-pdfs" còn tệp, xóa đủ ba chính sách Storage + hai hàm + bảng).
-- Không xóa bucket "story-images" hay bất kỳ chính sách story_images_objects_* nào.

-- ═════════════ 1. Bucket riêng tư cho PDF gốc ═════════════
-- KHÔNG ghi đè cấu hình có sẵn: chưa có thì tạo mới; đã có thì CHỈ KIỂM TRA, sai cấu hình thì dừng migration với thông báo rõ
-- (không tự sửa, để người vận hành quyết định). Supabase CLI chạy mỗi file migration trong một transaction (bài KB chính thức
-- "Partial migrations and schema inconsistencies from embedded transactions"), nên lỗi ở đây hủy cả migration; vì thế file này
-- KHÔNG được chứa BEGIN/COMMIT riêng. Hành vi của SQL Editor chưa được xác nhận: đừng giả định nó giống CLI.
do $$
declare
  v_public boolean;
  v_limit  bigint;
  v_mimes  text[];
  v_found  boolean;
begin
  select public, file_size_limit, allowed_mime_types, true
    into v_public, v_limit, v_mimes, v_found
    from storage.buckets where id = 'story-pdfs';

  if v_found is null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('story-pdfs', 'story-pdfs', false, 20971520, array['application/pdf']);
  elsif v_public is distinct from false
     or v_limit is distinct from 20971520
     or v_mimes is distinct from array['application/pdf']::text[] then
    raise exception
      'Bucket "story-pdfs" đã tồn tại nhưng cấu hình KHÔNG đúng (public=%, file_size_limit=%, allowed_mime_types=%). Cần: public=false, file_size_limit=20971520, allowed_mime_types={application/pdf}. Migration dừng và KHÔNG tự sửa: hãy kiểm tra bucket (có thể do người khác tạo) rồi sửa tay hoặc đổi tên bucket.',
      v_public, v_limit, v_mimes
      using errcode = 'P0001';
  end if;
end $$;

-- Chỉ admin; không có chính sách UPDATE (PDF gốc bất biến: muốn thay thì xóa rồi tải lại).
-- Tên đối tượng bị ép đúng khuôn "sources/<tên>.pdf": tên bắt đầu bằng chữ/số, chỉ gồm chữ, số, '_' và '-' (tối đa 100 ký tự),
-- đuôi đúng ".pdf" (chữ thường); không có dấu chấm trong tên, không "..", không thư mục con, không khoảng trắng hay ký tự điều khiển.
create policy story_pdfs_objects_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'story-pdfs' and (select public.is_admin()));

create policy story_pdfs_objects_admin_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'story-pdfs'
    and name ~ '^sources/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$'
    and (select public.is_admin())
  );

create policy story_pdfs_objects_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'story-pdfs' and (select public.is_admin()));

-- ═════════════ 2. Bảng nguồn PDF ═════════════
create table public.story_sources (
  story_id      text primary key references public.stories (id) on delete cascade,
  -- đường dẫn trong bucket story-pdfs; không bao giờ là URL
  path          text not null unique check (path ~ '^sources/[A-Za-z0-9][A-Za-z0-9_-]{0,99}\.pdf$'),
  original_name text not null check (length(btrim(original_name)) between 1 and 255),
  size_bytes    bigint not null check (size_bytes between 1 and 20971520),
  page_count    integer not null check (page_count between 1 and 60),
  -- dấu vân tay của tệp (hex thường) để biết hai lần tải có cùng một tệp không
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- báo cáo trích xuất (số trang có chữ / là ảnh quét / lỗi…): chỉ SỐ LIỆU và cảnh báo, không chứa nội dung truyện
  extraction    jsonb not null default '{}'::jsonb
                check (jsonb_typeof(extraction) = 'object' and length(extraction::text) <= 100000),
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now()
);

alter table public.story_sources enable row level security;

-- Mặc định Supabase cấp toàn quyền cho anon/authenticated trên bảng mới: thu hồi hết rồi cấp lại tối thiểu.
-- Không có UPDATE: bản ghi nguồn bất biến (thay thế = xóa rồi thêm). anon không có quyền nào.
revoke all on public.story_sources from public, anon, authenticated;
grant select, insert, delete on public.story_sources to authenticated;

create policy story_sources_admin_select on public.story_sources
  for select to authenticated using ((select public.is_admin()));
create policy story_sources_admin_insert on public.story_sources
  for insert to authenticated with check ((select public.is_admin()));
create policy story_sources_admin_delete on public.story_sources
  for delete to authenticated using ((select public.is_admin()));

-- ═════════════ 3. Hàm quản trị (SECURITY INVOKER) ═════════════
-- Tạo truyện mới: một transaction duy nhất (truyện + bản nháp rỗng). Trùng id → lỗi 23505; dữ liệu sai → 23514.
-- Ảnh bìa là đường dẫn ảnh tĩnh ("/illustrations/…") hoặc "uploads/…" (xem migration 01); có thể đổi sau.
create or replace function public.admin_create_story(
  p_id          text,
  p_category    text,
  p_title       text,
  p_description text,
  p_cover_image text
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;

  insert into public.stories (id, category, cover_image, status)
  values (p_id, p_category, p_cover_image, 'processing');

  insert into public.story_versions (story_id, kind, title, description)
  values (p_id, 'draft', coalesce(nullif(btrim(p_title), ''), 'Chưa đặt tên'), coalesce(p_description, ''));
end;
$$;

-- Chuyển trạng thái quy trình của BẢN NHÁP. Không đổi được truyện đang xuất bản và không thể đặt 'published'
-- (việc đó chỉ do admin_publish / admin_unpublish làm để giữ bất biến).
create or replace function public.admin_set_story_status(p_story_id text, p_status text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_current   text;
  v_published boolean;
  v_has_draft boolean;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('draft', 'processing', 'review') then
    raise exception 'Trạng thái không hợp lệ.' using errcode = '22023';
  end if;

  select status into v_current from public.stories where id = p_story_id for update;
  if not found then
    raise exception 'Không tìm thấy truyện này.' using errcode = 'P0002';
  end if;

  select exists (select 1 from public.story_versions where story_id = p_story_id and kind = 'published'),
         exists (select 1 from public.story_versions where story_id = p_story_id and kind = 'draft')
    into v_published, v_has_draft;

  -- Bất biến "status = 'published' khi và chỉ khi có bản xuất bản": nếu một trong hai vế đang thể hiện là đã xuất bản thì
  -- KHÔNG đổi gì (kể cả khi hai vế đang lệch nhau, để không làm lệch thêm / che giấu lỗi dữ liệu).
  if v_current = 'published' or v_published then
    raise exception 'Truyện đang xuất bản: không đổi trạng thái quy trình được. Hãy gỡ xuất bản trước.' using errcode = 'P0001';
  end if;
  if p_status = 'review' and not v_has_draft then
    raise exception 'Truyện chưa có bản nháp nên không thể chuyển sang "chờ duyệt".' using errcode = 'P0001';
  end if;

  update public.stories set status = p_status where id = p_story_id;
end;
$$;

-- Quyền thực thi: chỉ người đã đăng nhập (is_admin() kiểm tra tiếp bên trong); anon không gọi được.
revoke all on function public.admin_create_story(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.admin_set_story_status(text, text)               from public, anon, authenticated;
grant execute on function public.admin_create_story(text, text, text, text, text) to authenticated;
grant execute on function public.admin_set_story_status(text, text)               to authenticated;
