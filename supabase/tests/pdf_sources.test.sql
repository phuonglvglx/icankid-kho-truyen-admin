-- Kiểm thử Bước 6A: nguồn PDF (bucket story-pdfs, bảng story_sources) và hàm admin_create_story / admin_set_story_status.
--
-- CÁCH CHẠY (an toàn): SQL Editor của project DÙNG ĐỂ THỬ, SAU KHI đã áp dụng migration 07. Toàn bộ trong MỘT transaction và
-- ROLLBACK ở cuối; không có COMMIT. Mọi dữ liệu thử có id cố định (tiền tố "ps-") và chỉ nhắm vào chính chúng.
-- Nếu script dừng giữa chừng vì lỗi, chạy thêm:  rollback;
-- Chạy xong không lỗi ASSERT = đạt. Phép thử Storage dương tính qua SQL trực tiếp có thể bị trigger nội bộ của Storage từ chối
-- vì lý do khác policy (chỉ báo NOTICE). Các phép thử ÂM qua chèn trực tiếp vì thế KHÔNG chứng minh được policy (chúng pass cả khi trigger
-- chặn mọi thứ); điều xác định được là phép thử khuôn tên lấy từ định nghĩa chính sách ở trên. Phép thử đáng tin cho Storage là gọi
-- Storage API thật bằng ba loại tài khoản (anon / người dùng thường / admin): chưa có script, cần làm ở Bước C trên project thử.
--
-- FIXTURE STORAGE: postgres chèn một DÒNG thử 'sources/ps-fixture.pdf' vào storage.objects (không có tệp thật; bị ROLLBACK) để các
-- phép thử "anon/người dùng thường không thấy/không xóa được PDF" có ý nghĩa (nếu không có dòng nào thì "đếm = 0" luôn đúng). Nếu
-- Storage chặn chèn trực tiếp thì các phép thử phụ thuộc fixture bị BỎ QUA kèm NOTICE (không tính là thất bại).
-- QUYỀN ĐỌC storage.objects: mỗi truy vấn kiểm tra has_table_privilege(...,'SELECT') trước; vai trò không có quyền SELECT thì
-- không đọc được gì → coi là ĐẠT (kèm NOTICE), không còn thất bại giả vì thiếu quyền.
-- PHẠM VI GHI: mọi INSERT/UPDATE/DELETE chỉ nhắm vào bản ghi có tiền tố "ps-" (id truyện, tên đối tượng Storage) và hai UUID thử …d1/…d2.

begin;

-- ───────────── dữ liệu thử (quyền postgres) ─────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'ps-admin@example.invalid'),
  ('00000000-0000-0000-0000-0000000000d2', 'ps-user@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000d1');

-- một truyện ĐÃ xuất bản (để thử "không đổi trạng thái truyện đang xuất bản") và một truyện nháp
insert into public.stories (id, category, cover_image, status) values
  ('ps-published', 'animals', '/illustrations/s1-cover.svg', 'published'),
  ('ps-draft',     'animals', '/illustrations/s1-cover.svg', 'draft');
insert into public.story_versions (story_id, kind, title, published_at) values
  ('ps-published', 'draft',     'ps nháp',     null),
  ('ps-published', 'published', 'ps xuất bản', now()),
  ('ps-draft',     'draft',     'ps chỉ nháp', null);

-- các truyện có trạng thái LỆCH giữa stories và story_versions (dữ liệu hỏng giả định) + một truyện chưa có bản nháp
insert into public.stories (id, category, cover_image, status) values
  ('ps-bad-a',   'animals', '/x', 'draft'),       -- status nháp nhưng CÓ bản xuất bản
  ('ps-bad-b',   'animals', '/x', 'published'),   -- status published nhưng KHÔNG có bản xuất bản
  ('ps-nodraft', 'animals', '/x', 'processing');  -- chưa có bản nháp nào
insert into public.story_versions (story_id, kind, title, published_at) values
  ('ps-bad-a', 'draft',     'bad a nháp',     null),
  ('ps-bad-a', 'published', 'bad a xuất bản', now()),
  ('ps-bad-b', 'draft',     'bad b nháp',     null);

-- Fixture Storage: một DÒNG thử trong story-pdfs (chỉ hàng trong storage.objects, không có tệp thật; bị ROLLBACK).
do $$
begin
  insert into storage.objects (bucket_id, name) values ('story-pdfs', 'sources/ps-fixture.pdf');
  perform set_config('ps.fixture', '1', true);
exception when others then
  perform set_config('ps.fixture', '0', true);
  raise notice 'Không chèn được đối tượng Storage thử (%): bỏ qua các phép thử RLS đọc/xóa phụ thuộc fixture trên storage.objects', sqlerrm;
end $$;

-- ═════════════ 1. Cấu hình (bucket, RLS, quyền, bất biến) ═════════════
do $$
declare
  f text;
begin
  assert (select count(*) from storage.buckets where id = 'story-pdfs') = 1, 'thiếu bucket story-pdfs';
  assert (select public from storage.buckets where id = 'story-pdfs') = false, 'bucket story-pdfs phải RIÊNG TƯ';
  assert (select file_size_limit from storage.buckets where id = 'story-pdfs') = 20971520, 'giới hạn dung lượng bucket phải là 20 MB';
  assert (select allowed_mime_types from storage.buckets where id = 'story-pdfs') = array['application/pdf'], 'bucket chỉ được nhận application/pdf';
  -- bucket ảnh không bị đổi
  assert (select public from storage.buckets where id = 'story-images') = false, 'bucket story-images phải vẫn RIÊNG TƯ';
  assert (select allowed_mime_types from storage.buckets where id = 'story-images') = array['image/png', 'image/jpeg', 'image/webp'], 'bucket story-images bị đổi loại tệp';

  assert (select relrowsecurity from pg_class where oid = 'public.story_sources'::regclass), 'story_sources chưa bật RLS';
  assert not has_table_privilege('anon', 'public.story_sources', 'SELECT'), 'anon có quyền SELECT story_sources';
  assert not has_table_privilege('anon', 'public.story_sources', 'INSERT'), 'anon có quyền INSERT story_sources';
  assert has_table_privilege('authenticated', 'public.story_sources', 'SELECT'), 'authenticated thiếu SELECT (RLS sẽ lọc theo admin)';
  assert has_table_privilege('authenticated', 'public.story_sources', 'INSERT'), 'authenticated thiếu INSERT';
  assert has_table_privilege('authenticated', 'public.story_sources', 'DELETE'), 'authenticated thiếu DELETE';
  assert not has_table_privilege('authenticated', 'public.story_sources', 'UPDATE'), 'authenticated có quyền UPDATE story_sources (bản ghi phải bất biến)';

  assert not has_table_privilege('authenticated', 'public.story_sources', 'TRUNCATE'), 'authenticated có quyền TRUNCATE story_sources';
  assert not has_table_privilege('authenticated', 'public.story_sources', 'REFERENCES'), 'authenticated có quyền REFERENCES story_sources';
  assert not has_table_privilege('authenticated', 'public.story_sources', 'TRIGGER'), 'authenticated có quyền TRIGGER story_sources';
  assert not has_table_privilege('anon', 'public.story_sources', 'DELETE'), 'anon có quyền DELETE story_sources';
  assert not has_table_privilege('anon', 'public.story_sources', 'TRUNCATE'), 'anon có quyền TRUNCATE story_sources';
  assert not has_any_column_privilege('anon', 'public.story_sources', 'SELECT'), 'anon có quyền SELECT ở mức cột';
  assert not has_any_column_privilege('authenticated', 'public.story_sources', 'UPDATE'), 'authenticated có quyền UPDATE ở mức cột';
  -- chính sách bảng: đúng ba (SELECT / INSERT / DELETE), chỉ cho authenticated, không ALL / UPDATE
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'story_sources') = 3, 'số chính sách của story_sources khác 3';
  assert (select array_agg(cmd order by cmd) from pg_policies where schemaname = 'public' and tablename = 'story_sources') = array['DELETE', 'INSERT', 'SELECT'],
    'story_sources có chính sách ngoài SELECT/INSERT/DELETE';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'story_sources' and roles <> array['authenticated']::name[]),
    'có chính sách story_sources cấp cho vai trò khác authenticated';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'story_sources' and (qual is null and cmd in ('SELECT', 'DELETE'))),
    'có chính sách story_sources không có điều kiện (mở cho mọi authenticated)';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'story_sources' and (coalesce(qual, '') || coalesce(with_check, '')) like '%is_admin%') = 3,
    'một chính sách story_sources không kiểm tra is_admin()';

  -- chỉ có đúng ba chính sách Storage cho story-pdfs (không UPDATE, không chính sách nào cho anon/bé)
  assert (select count(*) from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'story_pdfs_objects_%') = 3,
    'số chính sách Storage của story-pdfs khác 3';
  assert not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname like 'story_pdfs_objects_%' and ('anon' = any (roles) or 'public' = any (roles))),
    'có chính sách Storage story-pdfs cấp cho anon/public';
  assert not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
                      and policyname like 'story_pdfs_objects_%' and cmd in ('UPDATE', 'ALL')),
    'story-pdfs có chính sách UPDATE/ALL';

  -- Chính sách KHÁC có thể mở story-pdfs cho người không phải admin? Chỉ xét điều thực sự cần để bảo vệ story-pdfs:
  --   chỉ chính sách PERMISSIVE (RESTRICTIVE chỉ thu hẹp quyền, không mở thêm), áp dụng cho anon / authenticated / public,
  --   KHÔNG phải của migration 07, và (a) nhắc tới 'story-pdfs' hoặc (b) không giới hạn theo bucket_id (áp dụng cho MỌI bucket).
  -- Bỏ qua: chính sách chỉ cấp cho vai trò khác (service_role, supabase_*…), và chính sách đã giới hạn sang bucket khác (vd 'story-images').
  -- Hạn chế: không bắt được chính sách che bucket qua subquery/hàm; phép thử hành vi bằng fixture ở mục 2–4 bù phần đó.
  assert not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and permissive = 'PERMISSIVE'
       and policyname not like 'story_pdfs_objects_%'
       and (roles && array['anon', 'authenticated', 'public']::name[])
       and ((coalesce(qual, '') || coalesce(with_check, '')) like '%story-pdfs%'
            or (coalesce(qual, '') || coalesce(with_check, '')) not like '%bucket_id%')
  ), 'có chính sách storage.objects (ngoài story_pdfs_objects_*) có thể mở story-pdfs cho anon/authenticated: nhắc tới story-pdfs, hoặc không giới hạn theo bucket';
  assert (select relrowsecurity from pg_class where oid = 'storage.objects'::regclass), 'storage.objects chưa bật RLS';

  foreach f in array array['admin_create_story(text,text,text,text,text)', 'admin_set_story_status(text,text)'] loop
    assert not has_function_privilege('anon', 'public.' || f, 'EXECUTE'), format('anon gọi được %s', f);
    assert has_function_privilege('authenticated', 'public.' || f, 'EXECUTE'), format('authenticated không gọi được %s', f);
    assert not (select prosecdef from pg_proc where oid = ('public.' || f)::regprocedure), format('%s không được là SECURITY DEFINER', f);
  end loop;
end $$;

-- Khuôn tên tệp của chính sách INSERT Storage: lấy từ định nghĩa chính sách ĐANG CÓ trong database (không chép lại khuôn ở đây)
-- rồi thử với tên bất thường. Phép thử này xác định, không phụ thuộc trigger nội bộ của Storage (khác với chèn trực tiếp).
do $$
declare
  pat  text;
  bad  text;
  good text;
begin
  select (regexp_match(with_check, '~ ''([^'']+)''::text'))[1] into pat
    from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname = 'story_pdfs_objects_admin_insert';
  assert pat is not null, 'không đọc được khuôn tên tệp từ chính sách story_pdfs_objects_admin_insert';
  assert (select with_check like '%story-pdfs%' and with_check like '%is_admin%' from pg_policies
           where schemaname = 'storage' and tablename = 'objects' and policyname = 'story_pdfs_objects_admin_insert'),
    'chính sách INSERT thiếu điều kiện bucket hoặc is_admin()';

  foreach bad in array array[
    'ps-khong-dung-khuon.pdf', 'sources/a/b.pdf', 'sources/.pdf', 'sources/..pdf', 'sources/a.b.pdf', 'sources/.hidden.pdf', 'sources/-a.pdf',
    'sources/a b.pdf', 'sources/A.PDF', 'sources/a.Pdf', 'sources/../a.pdf', 'sources//a.pdf', '/sources/a.pdf', 'sources/a.pdf.exe', 'sources/a.pdf ',
    E'sources/a.pdf\n', E'sources/a\n.pdf', E'sources/a\t.pdf', 'sources/a%2e.pdf', 'sources/a\\b.pdf', 'sources/a:b.pdf', 'sources/ａ.pdf', 'sources/a*.pdf',
    'sources/' || repeat('a', 101) || '.pdf', 'SOURCES/a.pdf', 'sources/', 'sources', ''] loop
    assert not (bad ~ pat), format('khuôn tên của chính sách chấp nhận tên bất thường: %L', left(bad, 40));
  end loop;
  foreach good in array array[
    'sources/0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf', 'sources/a.pdf', 'sources/A_b-9.pdf', 'sources/9.pdf', 'sources/' || repeat('a', 100) || '.pdf'] loop
    assert good ~ pat, format('khuôn tên của chính sách từ chối tên hợp lệ: %L', left(good, 40));
  end loop;

  -- bảng và chính sách phải dùng CÙNG khuôn (đường dẫn trong bảng = tên đối tượng trong bucket)
  assert (select position(pat in pg_get_constraintdef(oid)) > 0 from pg_constraint
           where conrelid = 'public.story_sources'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%sources/%'),
    'khuôn tên ở bảng story_sources khác khuôn ở chính sách Storage';
end $$;

-- ═════════════ 2. anon ═════════════
set local role anon;
do $$
declare
  ok  boolean;
  vis bigint;
begin
  ok := false;
  begin perform count(*) from public.story_sources; exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon đọc được story_sources';
  ok := false;
  begin perform public.admin_create_story('ps-anon', 'animals', 'x', '', '/x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được admin_create_story';
  ok := false;
  begin perform public.admin_set_story_status('ps-draft', 'review'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được admin_set_story_status';
  -- kiểm quyền SELECT TRƯỚC khi truy vấn: không có quyền = không đọc được gì (đạt), không phải lỗi
  if not has_table_privilege(current_user, 'storage.objects', 'SELECT') then
    raise notice '% không có quyền SELECT trên storage.objects: không đọc được PDF (đạt)', current_user;
  else
    select count(*) into vis from storage.objects where bucket_id = 'story-pdfs';
    assert vis = 0, 'anon thấy PDF gốc';
    if coalesce(current_setting('ps.fixture', true), '0') <> '1' then
      raise notice 'Không có fixture Storage: phép thử "anon không thấy PDF" chưa có ý nghĩa đầy đủ (đếm 0 hàng).';
    end if;
  end if;
end $$;
reset role;

-- ═════════════ 3. Người dùng thường (đã đăng nhập, không phải admin) ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
do $$
declare
  ok  boolean;
  vis bigint;
begin
  assert (select count(*) from public.story_sources) = 0, 'người dùng thường thấy nguồn PDF';
  ok := false;
  begin
    insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
    values ('ps-draft', 'sources/ps-user.pdf', 'u.pdf', 10, 1, repeat('a', 64));
  exception when others then ok := true; -- RLS (42501) hoặc từ chối khác; quan trọng là KHÔNG ghi được
  end;
  assert ok, 'người dùng thường ghi được story_sources';
  assert (select count(*) from public.story_sources) = 0, 'người dùng thường đã ghi được story_sources';

  ok := false;
  begin perform public.admin_create_story('ps-user', 'animals', 'x', '', '/x'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường tạo được truyện';
  ok := false;
  begin perform public.admin_set_story_status('ps-draft', 'review'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường đổi được trạng thái truyện';
  if has_table_privilege(current_user, 'storage.objects', 'SELECT') then
    select count(*) into vis from storage.objects where bucket_id = 'story-pdfs';
    assert vis = 0, 'người dùng thường thấy PDF gốc';
  else
    raise notice '% không có quyền SELECT trên storage.objects: không đọc được PDF (đạt)', current_user;
  end if;
  -- thử XÓA dòng fixture (chỉ đúng tên ps-fixture); bật storage.allow_delete_query để RLS, không phải trigger chặn xóa của Storage, là thứ được kiểm
  if coalesce(current_setting('ps.fixture', true), '0') = '1' and has_table_privilege(current_user, 'storage.objects', 'DELETE') then
    perform set_config('storage.allow_delete_query', 'true', true);
    begin
      delete from storage.objects where bucket_id = 'story-pdfs' and name = 'sources/ps-fixture.pdf';
    exception when others then null; -- bị chặn bằng lỗi cũng được: mục tiêu là dòng KHÔNG bị xóa (kiểm ở bước sau)
    end;
  end if;
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('story-pdfs', 'sources/ps-user.pdf');
  exception when others then ok := true; -- policy (42501) hoặc trigger Storage: dù lý do nào, KHÔNG được ghi
  end;
  assert ok, 'người dùng thường tải được PDF lên bucket riêng tư';
end $$;
reset role;
do $$ begin
  assert (select status from public.stories where id = 'ps-draft') = 'draft', 'người dùng thường đã đổi được trạng thái truyện';
  assert not exists (select 1 from public.stories where id = 'ps-user'), 'người dùng thường đã tạo được truyện';
  -- fixture phải CÒN NGUYÊN sau khi người dùng thường thử xóa (RLS DELETE chặn)
  if coalesce(current_setting('ps.fixture', true), '0') = '1' then
    assert exists (select 1 from storage.objects where bucket_id = 'story-pdfs' and name = 'sources/ps-fixture.pdf'),
      'người dùng thường xóa được PDF thử (RLS DELETE không chặn)';
  end if;
end $$;

-- ═════════════ 4. Admin ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
do $$
declare
  ok  boolean;
  n   bigint;
  m   bigint;
  bad text;
  inserted boolean := false;
  deleted  boolean := false;
begin
  -- admin thấy dòng fixture Storage qua chính sách SELECT (nếu có fixture và có quyền SELECT mức bảng)
  if coalesce(current_setting('ps.fixture', true), '0') = '1' then
    if has_table_privilege(current_user, 'storage.objects', 'SELECT') then
      assert (select count(*) from storage.objects where bucket_id = 'story-pdfs' and name = 'sources/ps-fixture.pdf') = 1,
        'admin không thấy PDF thử qua chính sách SELECT';
    else
      raise notice 'authenticated không có quyền SELECT mức bảng trên storage.objects: bỏ qua kiểm tra admin thấy PDF thử.';
    end if;
  end if;

  -- tạo truyện: nguyên tử, trạng thái 'processing', có bản nháp rỗng, KHÔNG có bản xuất bản
  perform public.admin_create_story('ps-new', 'lessons', '  Tên truyện PDF  ', 'Mô tả', '/illustrations/s1-cover.svg');
  assert (select status from public.stories where id = 'ps-new') = 'processing', 'truyện mới phải ở trạng thái processing';
  assert (select category from public.stories where id = 'ps-new') = 'lessons', 'sai danh mục';
  assert (select title from public.story_versions where story_id = 'ps-new' and kind = 'draft') = 'Tên truyện PDF', 'tên chưa được cắt khoảng trắng';
  assert (select count(*) from public.story_versions where story_id = 'ps-new' and kind = 'published') = 0, 'truyện mới có bản xuất bản';
  assert (select count(*) from public.story_pages p join public.story_versions v on v.id = p.version_id where v.story_id = 'ps-new') = 0, 'bản nháp mới phải rỗng';

  -- tên trống → "Chưa đặt tên"
  perform public.admin_create_story('ps-new2', 'animals', '   ', null, '/x');
  assert (select title from public.story_versions where story_id = 'ps-new2' and kind = 'draft') = 'Chưa đặt tên', 'tên trống chưa được thay';
  assert (select description from public.story_versions where story_id = 'ps-new2' and kind = 'draft') = '', 'mô tả null chưa thành rỗng';

  -- id trùng → 23505 và KHÔNG để lại gì thêm
  ok := false;
  begin perform public.admin_create_story('ps-new', 'animals', 'x', '', '/x'); exception when unique_violation then ok := true; end;
  assert ok, 'tạo trùng id không bị từ chối';
  -- id sai định dạng / danh mục sai → check_violation, và giao dịch con không để lại truyện nửa vời
  ok := false;
  begin perform public.admin_create_story('Sai Id!', 'animals', 'x', '', '/x'); exception when check_violation then ok := true; end;
  assert ok, 'id sai định dạng được chấp nhận';
  ok := false;
  begin perform public.admin_create_story('ps-badcat', 'khong-co', 'x', '', '/x'); exception when check_violation then ok := true; end;
  assert ok, 'danh mục sai được chấp nhận';
  assert not exists (select 1 from public.stories where id = 'ps-badcat'), 'để lại truyện nửa vời';
  ok := false;
  begin perform public.admin_create_story('ps-longtitle', 'animals', repeat('a', 201), '', '/x'); exception when check_violation then ok := true; end;
  assert ok, 'tên quá dài được chấp nhận';
  assert not exists (select 1 from public.stories where id = 'ps-longtitle'), 'tên quá dài nhưng vẫn để lại truyện (không nguyên tử)';

  -- thiếu trường bắt buộc → not_null_violation và không để lại gì
  ok := false;
  begin perform public.admin_create_story('ps-nocover', 'animals', 'x', '', null); exception when not_null_violation then ok := true; end;
  assert ok, 'ảnh bìa null được chấp nhận';
  ok := false;
  begin perform public.admin_create_story('ps-nocat', null, 'x', '', '/x'); exception when not_null_violation then ok := true; end;
  assert ok, 'danh mục null được chấp nhận';
  ok := false;
  begin perform public.admin_create_story(null, 'animals', 'x', '', '/x'); exception when not_null_violation then ok := true; end;
  assert ok, 'id null được chấp nhận';
  ok := false;
  begin perform public.admin_create_story('ps-emptycover', 'animals', 'x', '', ''); exception when check_violation then ok := true; end;
  assert ok, 'ảnh bìa rỗng được chấp nhận';
  ok := false;
  begin perform public.admin_create_story('ps-longdesc', 'animals', 'x', repeat('d', 2001), '/x'); exception when check_violation then ok := true; end;
  assert ok, 'mô tả quá dài được chấp nhận';
  assert not exists (select 1 from public.stories where id in ('ps-nocover', 'ps-nocat', 'ps-emptycover', 'ps-longdesc')), 'để lại truyện nửa vời sau lỗi';
  assert not exists (select 1 from public.story_versions where story_id in ('ps-nocover', 'ps-nocat', 'ps-emptycover', 'ps-longdesc')), 'để lại bản nháp mồ côi sau lỗi';
  -- đúng MỘT bản nháp, không xuất bản, trạng thái processing (khớp giữa stories và story_versions)
  assert (select count(*) from public.story_versions where story_id = 'ps-new') = 1, 'truyện mới phải có đúng một phiên bản';
  assert (select kind from public.story_versions where story_id = 'ps-new') = 'draft', 'phiên bản đầu tiên phải là bản nháp';

  -- chuyển trạng thái quy trình
  perform public.admin_set_story_status('ps-new', 'review');
  assert (select status from public.stories where id = 'ps-new') = 'review', 'không chuyển được sang review';
  perform public.admin_set_story_status('ps-new', 'draft');
  assert (select status from public.stories where id = 'ps-new') = 'draft', 'không chuyển được sang draft';
  ok := false;
  begin perform public.admin_set_story_status('ps-new', 'published'); exception when invalid_parameter_value then ok := true; end;
  assert ok, 'đặt được trạng thái published qua admin_set_story_status';
  ok := false;
  begin perform public.admin_set_story_status('ps-new', 'bat-ky'); exception when invalid_parameter_value then ok := true; end;
  assert ok, 'trạng thái lạ được chấp nhận';
  ok := false;
  begin perform public.admin_set_story_status('ps-khong-co', 'review'); exception when no_data_found then ok := true; end;
  assert ok, 'truyện không tồn tại không báo lỗi';
  -- truyện đang xuất bản: không đổi được (giữ bất biến published ⇔ có bản xuất bản)
  ok := false;
  begin perform public.admin_set_story_status('ps-published', 'review'); exception when raise_exception then ok := true; end;
  assert ok, 'đổi được trạng thái truyện đang xuất bản';
  assert (select status from public.stories where id = 'ps-published') = 'published', 'truyện đang xuất bản bị đổi trạng thái';
  -- dữ liệu LỆCH giữa stories và story_versions: từ chối, không đổi gì
  ok := false;
  begin perform public.admin_set_story_status('ps-bad-a', 'review'); exception when raise_exception then ok := true; end;
  assert ok, 'đổi được trạng thái truyện có bản xuất bản nhưng status không phải published';
  assert (select status from public.stories where id = 'ps-bad-a') = 'draft', 'ps-bad-a bị đổi trạng thái';
  ok := false;
  begin perform public.admin_set_story_status('ps-bad-b', 'draft'); exception when raise_exception then ok := true; end;
  assert ok, 'đổi được trạng thái truyện status=published nhưng không có bản xuất bản';
  assert (select status from public.stories where id = 'ps-bad-b') = 'published', 'ps-bad-b bị đổi trạng thái';
  -- chờ duyệt cần có bản nháp
  ok := false;
  begin perform public.admin_set_story_status('ps-nodraft', 'review'); exception when raise_exception then ok := true; end;
  assert ok, 'chuyển sang review được khi chưa có bản nháp';
  perform public.admin_set_story_status('ps-nodraft', 'draft'); -- không cần bản nháp để về "nháp"
  assert (select status from public.stories where id = 'ps-nodraft') = 'draft', 'không về draft được';
  -- p_status null
  ok := false;
  begin perform public.admin_set_story_status('ps-new', null); exception when invalid_parameter_value then ok := true; end;
  assert ok, 'trạng thái null được chấp nhận';

  -- luồng đầy đủ với các hàm có sẵn: lưu nháp → xuất bản (không đổi được trạng thái nữa) → gỡ → đổi lại được
  perform public.admin_set_story_status('ps-new', 'review');
  perform public.admin_save_draft('ps-new', null, null, '[{"blocks":[{"type":"text","content":"Nội dung"}]}]'::jsonb);
  assert (select status from public.stories where id = 'ps-new') = 'review', 'lưu nháp đã đổi trạng thái quy trình';
  perform public.admin_publish('ps-new');
  assert (select status from public.stories where id = 'ps-new') = 'published', 'xuất bản không đặt status published';
  ok := false;
  begin perform public.admin_set_story_status('ps-new', 'draft'); exception when raise_exception then ok := true; end;
  assert ok, 'đổi được trạng thái truyện vừa xuất bản';
  perform public.admin_unpublish('ps-new');
  assert (select status from public.stories where id = 'ps-new') = 'draft', 'gỡ xuất bản phải về draft';
  assert not exists (select 1 from public.story_versions where story_id = 'ps-new' and kind = 'published'), 'gỡ xuất bản còn bản xuất bản';
  perform public.admin_set_story_status('ps-new', 'review');
  assert (select status from public.stories where id = 'ps-new') = 'review', 'không chuyển lại được sang review sau khi gỡ';

  -- nguồn PDF: thêm / đọc / không sửa / xóa
  insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256, extraction)
  values ('ps-new', 'sources/ps-new.pdf', 'truyen.pdf', 12345, 7, repeat('ab', 32), '{"textPages":6,"scanPages":1}'::jsonb);
  assert (select count(*) from public.story_sources where story_id = 'ps-new') = 1, 'admin không đọc được nguồn PDF';
  assert (select created_by from public.story_sources where story_id = 'ps-new') = '00000000-0000-0000-0000-0000000000d1', 'created_by không tự điền';

  ok := false;
  begin update public.story_sources set page_count = 8 where story_id = 'ps-new'; exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin sửa được bản ghi nguồn (phải bất biến)';

  -- mỗi truyện tối đa một nguồn; đường dẫn duy nhất
  ok := false;
  begin
    insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
    values ('ps-new', 'sources/ps-other.pdf', 'b.pdf', 10, 1, repeat('cd', 32));
  exception when unique_violation then ok := true; end;
  assert ok, 'một truyện có hai nguồn PDF';

  -- tên tệp bất thường bị từ chối ở bảng (cùng khuôn với chính sách Storage)
  foreach bad in array array[
    'sources/.pdf', 'sources/..pdf', 'sources/a.b.pdf', 'sources/.hidden.pdf', 'sources/-a.pdf', 'sources/a b.pdf', 'sources/A.PDF', 'sources/a.pdf ',
    E'sources/a.pdf\n', E'sources/a\n.pdf', 'sources/a/b.pdf', 'sources//a.pdf', '/sources/a.pdf', 'sources/../a.pdf', 'other/a.pdf', 'sources/a.pdf.exe',
    'sources/a%2e.pdf', 'sources/' || repeat('a', 101) || '.pdf'] loop
    ok := false;
    begin
      insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
      values ('ps-draft', bad, 'x.pdf', 10, 1, repeat('a', 64));
    exception when check_violation then ok := true;
    end;
    assert ok, format('tên tệp bất thường được chấp nhận: %L', left(bad, 40));
  end loop;
  -- tên hợp lệ (dạng uuid, chữ-số, gạch dưới, đúng 100 ký tự) được nhận; mọi tên thử đều mang tiền tố ps-
  foreach bad in array array['sources/ps-0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf', 'sources/ps-A_b-9.pdf', 'sources/ps' || repeat('a', 98) || '.pdf'] loop
    delete from public.story_sources where story_id = 'ps-draft';
    insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
    values ('ps-draft', bad, 'x.pdf', 10, 1, repeat('a', 64));
  end loop;
  delete from public.story_sources where story_id = 'ps-draft';

  -- các ràng buộc dữ liệu
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('ps-draft', '../../etc/passwd', 'x.pdf', 10, 1, repeat('a', 64)); exception when check_violation then ok := true; end;
  assert ok, 'đường dẫn nguồn không hợp lệ được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('ps-draft', 'sources/a.pdf', 'x.pdf', 20971521, 1, repeat('a', 64)); exception when check_violation then ok := true; end;
  assert ok, 'tệp > 20 MB được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('ps-draft', 'sources/a.pdf', 'x.pdf', 10, 61, repeat('a', 64)); exception when check_violation then ok := true; end;
  assert ok, 'PDF > 60 trang được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('ps-draft', 'sources/a.pdf', 'x.pdf', 10, 0, repeat('a', 64)); exception when check_violation then ok := true; end;
  assert ok, 'PDF 0 trang được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('ps-draft', 'sources/a.pdf', 'x.pdf', 10, 1, 'khong-phai-hex'); exception when check_violation then ok := true; end;
  assert ok, 'sha256 sai định dạng được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256, extraction)
        values ('ps-draft', 'sources/a.pdf', 'x.pdf', 10, 1, repeat('a', 64), '[1,2]'::jsonb); exception when check_violation then ok := true; end;
  assert ok, 'extraction không phải object được chấp nhận';
  ok := false;
  begin insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
        values ('khong-ton-tai', 'sources/a.pdf', 'x.pdf', 10, 1, repeat('a', 64)); exception when foreign_key_violation then ok := true; end;
  assert ok, 'nguồn PDF cho truyện không tồn tại được chấp nhận';

  -- Storage, phép thử ÂM (phải bị từ chối, vì BẤT KỲ lý do gì): tên đối tượng bất thường. Đặt NGOÀI khối chịu lỗi bên dưới để
  -- một lần chấp nhận nhầm làm script dừng ngay.
  foreach bad in array array[
    'ps-khong-dung-khuon.pdf', 'sources/a/b.pdf', 'sources/.pdf', 'sources/..pdf', 'sources/a.b.pdf', 'sources/.hidden.pdf', 'sources/-a.pdf',
    'sources/a b.pdf', 'sources/A.PDF', 'sources/../a.pdf', 'sources//a.pdf', '/sources/a.pdf', 'sources/a.pdf.exe', E'sources/a.pdf\n',
    'sources/' || repeat('a', 101) || '.pdf'] loop
    ok := false;
    begin
      insert into storage.objects (bucket_id, name) values ('story-pdfs', bad);
    exception when others then ok := true;
    end;
    assert ok, format('tên đối tượng bất thường được chấp nhận vào story-pdfs: %L', left(bad, 40));
  end loop;
  -- Storage, phép thử DƯƠNG của admin. Chèn trực tiếp vào storage.objects có thể bị trigger nội bộ của Storage từ chối vì lý do
  -- khác policy (chỉ báo NOTICE). Khối này KHÔNG chứa phép thử âm nào vì lỗi ASSERT trong đây sẽ bị nuốt.
  begin
    insert into storage.objects (bucket_id, name) values ('story-pdfs', 'sources/ps-0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf');
    inserted := true;
    select count(*) into n from storage.objects where bucket_id = 'story-pdfs' and name = 'sources/ps-0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf';
    perform set_config('storage.allow_delete_query', 'true', true);
    delete from storage.objects where bucket_id = 'story-pdfs' and name = 'sources/ps-0b9c7f1e-1c2d-4e5f-8a9b-0c1d2e3f4a5b.pdf';
    get diagnostics m = row_count;
    deleted := true;
  exception when others then
    raise notice 'BỎ QUA một phần kiểm tra Storage dương tính của admin qua SQL trực tiếp (inserted=%, deleted=%): %', inserted, deleted, sqlerrm;
  end;
  -- Kiểm lại NGOÀI khối chịu lỗi, chỉ với những bước ĐÃ chạy xong không lỗi
  if inserted then assert n = 1, 'admin không thấy PDF vừa tải lên'; end if;
  if deleted then assert m = 1, 'admin không xóa được PDF'; end if;

  -- xóa nguồn
  delete from public.story_sources where story_id = 'ps-new';
  get diagnostics n = row_count;
  assert n = 1, 'admin không xóa được nguồn PDF';
end $$;
reset role;

-- ═════════════ 5. Xóa truyện kéo theo nguồn PDF (ON DELETE CASCADE); luồng đọc của trẻ không thấy gì ═════════════
insert into public.story_sources (story_id, path, original_name, size_bytes, page_count, sha256)
values ('ps-draft', 'sources/ps-draft.pdf', 'd.pdf', 10, 1, repeat('e', 64));
do $$
begin
  -- các hàm đọc của trẻ không trả gì liên quan tới nguồn PDF: kiểm tra bằng cấu trúc kết quả
  assert not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'svc\_child\_%' and pg_get_functiondef(p.oid) ilike '%story_sources%'
  ), 'có hàm đọc của trẻ tham chiếu story_sources';
  delete from public.stories where id = 'ps-draft';
  assert not exists (select 1 from public.story_sources where story_id = 'ps-draft'), 'xóa truyện không kéo theo nguồn PDF';
end $$;

rollback;
select 'TẤT CẢ KIỂM TRA BƯỚC 6A ĐẠT' as ket_qua;
