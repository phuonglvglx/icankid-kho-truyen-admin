-- Kiểm thử bảo mật & hành vi của database (RLS, quyền, bản nháp/bản xuất bản, Storage).
--
-- AN TOÀN KHI CHẠY TRÊN PROJECT CÓ DỮ LIỆU THẬT:
--  * Không có COMMIT: mọi thứ (kể cả người dùng/truyện thử) bị hủy khi kết thúc hoặc khi có lỗi.
--  * Mọi câu "thử phá" (UPDATE/DELETE/INSERT) chỉ nhắm vào dòng thử có id cố định (test-story, UUID …a1/…a2),
--    KHÔNG BAO GIỜ nhắm vào dữ liệu thật, nên ngay cả khi quyền bị cấu hình sai cũng không chạm được dữ liệu thật.
--  * Nếu script dừng giữa chừng vì lỗi, hãy chạy thêm một lệnh riêng:  rollback;
--  * Nên chạy kiểm tra TRƯỚC khi chạy (xem audit_readonly.sql, mục 9): không có sẵn người dùng/truyện trùng id thử.
--
-- CÁCH CHẠY: dán toàn bộ vào SQL Editor của một project Supabase DÙNG ĐỂ THỬ (khuyến nghị không phải production),
-- sau khi đã áp dụng đủ 4 migration. Toàn bộ chạy trong MỘT transaction và ROLLBACK ở cuối nên không để lại dữ liệu.
-- Nếu một kiểm tra thất bại, script dừng và báo lỗi "ASSERT" kèm mô tả. Chạy xong không lỗi = tất cả đạt.
-- Nếu câu INSERT vào auth.users bên dưới bị từ chối ở phiên bản Supabase của bạn, hãy tạo 2 người dùng bằng
-- Dashboard (Authentication → Users) rồi thay hai UUID bên dưới.

begin;

-- ───────────── dữ liệu thử (quyền postgres) ─────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'admin-test@example.invalid'),
  ('00000000-0000-0000-0000-0000000000a2', 'user-test@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000a1');
insert into public.stories (id, category, cover_image, status)
values ('test-story', 'animals', '/illustrations/s1-cover.svg', 'draft');

do $$
begin
  assert (select public from storage.buckets where id = 'story-images') = false, 'bucket story-images phải RIÊNG TƯ';
  assert (select count(*) from storage.buckets where id = 'story-images') = 1, 'thiếu bucket story-images';
  assert (select relrowsecurity from pg_class where oid = 'public.admin_users'::regclass), 'admin_users chưa bật RLS';
  assert (select relrowsecurity from pg_class where oid = 'public.stories'::regclass), 'stories chưa bật RLS';
  assert (select relrowsecurity from pg_class where oid = 'public.story_versions'::regclass), 'story_versions chưa bật RLS';
  assert (select relrowsecurity from pg_class where oid = 'public.story_pages'::regclass), 'story_pages chưa bật RLS';
  assert (select relrowsecurity from pg_class where oid = 'public.story_blocks'::regclass), 'story_blocks chưa bật RLS';
  assert (select relrowsecurity from pg_class where oid = 'public.story_images'::regclass), 'story_images chưa bật RLS';
end $$;

-- ═════════════ 1. NGƯỜI CHƯA ĐĂNG NHẬP (anon) ═════════════
set local role anon;
do $$
declare
  ok boolean;
  n  bigint;
  t  text;
begin
  foreach t in array array['admin_users', 'stories', 'story_versions', 'story_pages', 'story_blocks', 'story_images'] loop
    ok := false;
    begin
      execute format('select count(*) from public.%I', t);
    exception when insufficient_privilege then ok := true;
    end;
    assert ok, format('anon đọc được bảng %s', t);
  end loop;

  ok := false;
  begin
    insert into public.stories (id, category, cover_image) values ('anon-hack', 'animals', '/x');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'anon ghi được vào stories';

  ok := false;
  begin perform public.is_admin(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được is_admin()';

  ok := false;
  begin perform public.admin_publish('test-story'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được admin_publish';

  ok := false;
  begin perform public.admin_save_draft('test-story', 'hack', null, null); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được admin_save_draft';

  -- Storage: không thấy, không ghi được
  begin
    select count(*) into n from storage.objects where bucket_id = 'story-images';
  exception when insufficient_privilege then n := 0;
  end;
  assert n = 0, 'anon thấy đối tượng trong bucket riêng tư';
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('story-images', 'uploads/anon-hack.webp');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'anon tải lên được bucket riêng tư';
end $$;
reset role;

-- ═════════════ 2. NGƯỜI ĐÃ ĐĂNG NHẬP NHƯNG KHÔNG PHẢI ADMIN ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a2","role":"authenticated"}', true);
do $$
declare
  ok boolean;
  n  bigint;
  t  text;
begin
  assert public.is_admin() = false, 'người dùng thường bị coi là admin';

  foreach t in array array['admin_users', 'stories', 'story_versions', 'story_pages', 'story_blocks', 'story_images'] loop
    execute format('select count(*) from public.%I', t) into n;
    assert n = 0, format('người dùng thường thấy %s dòng trong %s', n, t);
  end loop;

  ok := false;
  begin
    insert into public.stories (id, category, cover_image) values ('user-hack', 'animals', '/x');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'người dùng thường thêm được truyện';

  update public.stories set status = 'published' where id = 'test-story';
  get diagnostics n = row_count;
  assert n = 0, 'người dùng thường sửa được truyện';

  delete from public.stories where id = 'test-story';
  get diagnostics n = row_count;
  assert n = 0, 'người dùng thường xóa được truyện';

  -- tự cấp quyền admin: PHẢI thất bại
  ok := false;
  begin
    insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000a2');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'người dùng thường TỰ CẤP quyền admin được!';

  ok := false;
  begin
    update public.admin_users set note = 'x' where user_id = '00000000-0000-0000-0000-0000000000a2';
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'người dùng thường sửa được admin_users';

  ok := false;
  begin
    delete from public.admin_users where user_id = '00000000-0000-0000-0000-0000000000a2';
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'người dùng thường xóa được admin_users';

  ok := false;
  begin perform public.admin_publish('test-story'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường xuất bản được';

  ok := false;
  begin perform public.admin_save_draft('test-story', 'hack', null, null); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường lưu nháp được';

  -- Storage
  select count(*) into n from storage.objects where bucket_id = 'story-images';
  assert n = 0, 'người dùng thường thấy ảnh riêng tư';
  ok := false;
  begin
    insert into storage.objects (bucket_id, name) values ('story-images', 'uploads/user-hack.webp');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'người dùng thường tải lên được bucket riêng tư';
end $$;
reset role;

-- ═════════════ 3. ADMIN HỢP LỆ ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}', true);
do $$
declare
  ok boolean;
  n  bigint;
begin
  assert public.is_admin() = true, 'admin không được nhận ra';
  assert (select count(*) from public.admin_users) = 1, 'admin chỉ được thấy dòng của chính mình';

  -- ngay cả admin cũng KHÔNG ghi được admin_users qua API
  ok := false;
  begin
    insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000a2');
  exception when insufficient_privilege then ok := true;
  end;
  assert ok, 'admin thêm được admin khác qua API';

  -- lưu bản nháp lần đầu
  perform public.admin_save_draft(
    'test-story', 'Tên nháp', 'Mô tả nháp',
    '[{"blocks":[{"type":"text","content":"Đoạn A"},{"type":"image","image_path":"/illustrations/s1-1.svg","alt":"hình 1"}]},{"blocks":[{"type":"text","content":"Đoạn B"}]}]'::jsonb
  );
  assert (select count(*) from public.story_versions where story_id = 'test-story' and kind = 'draft') = 1, 'thiếu bản nháp';
  assert (select count(*) from public.story_versions where story_id = 'test-story' and kind = 'published') = 0, 'chưa xuất bản mà đã có bản xuất bản';
  assert (select count(*) from public.story_pages p join public.story_versions v on v.id = p.version_id
          where v.story_id = 'test-story' and v.kind = 'draft') = 2, 'số trang nháp sai';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'draft') = 3, 'số khối nháp sai';

  -- xuất bản
  perform public.admin_publish('test-story');
  assert (select status from public.stories where id = 'test-story') = 'published', 'status chưa là published';
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'published') = 'Tên nháp', 'tên xuất bản sai';
  assert (select published_at is not null from public.story_versions where story_id = 'test-story' and kind = 'published'), 'thiếu published_at';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'published') = 3, 'số khối xuất bản sai';

  -- LƯU NHÁP KHÔNG ĐỤNG BẢN XUẤT BẢN
  perform public.admin_save_draft('test-story', 'Tên nháp 2', null, '[{"blocks":[{"type":"text","content":"Chỉ còn đoạn C"}]}]'::jsonb);
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'draft') = 'Tên nháp 2', 'bản nháp chưa đổi';
  assert (select description from public.story_versions where story_id = 'test-story' and kind = 'draft') = 'Mô tả nháp', 'mô tả (NULL = giữ nguyên) bị đổi';
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'published') = 'Tên nháp', 'LƯU NHÁP ĐÃ ĐỔI TÊN BẢN XUẤT BẢN';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'published') = 3, 'LƯU NHÁP ĐÃ ĐỔI NỘI DUNG BẢN XUẤT BẢN';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'published'
          and b.content = 'Đoạn A') = 1, 'nội dung xuất bản bị mất';
  assert (select status from public.stories where id = 'test-story') = 'published', 'LƯU NHÁP ĐÃ ĐỔI TRẠNG THÁI';

  -- CHUYỂN VỀ NHÁP: nháp = xuất bản, xuất bản không đổi
  perform public.admin_reset_draft_to_published('test-story');
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'draft') = 'Tên nháp', 'nháp chưa được đặt lại';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'draft') = 3, 'khối nháp sau đặt lại sai';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'published') = 3, 'đặt lại nháp làm mất bản xuất bản';

  -- xuất bản lại THAY THẾ nhất quán (vẫn chỉ 1 bản xuất bản)
  perform public.admin_save_draft('test-story', 'Tên mới', null, '[{"blocks":[{"type":"text","content":"Mới"}]}]'::jsonb);
  perform public.admin_publish('test-story');
  assert (select count(*) from public.story_versions where story_id = 'test-story' and kind = 'published') = 1, 'có nhiều hơn 1 bản xuất bản';
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'published') = 'Tên mới', 'xuất bản lại chưa thay nội dung';
  assert (select count(*) from public.story_blocks b join public.story_pages p on p.id = b.page_id
          join public.story_versions v on v.id = p.version_id where v.story_id = 'test-story' and v.kind = 'published') = 1, 'khối xuất bản cũ còn sót';

  -- ràng buộc dữ liệu
  ok := false;
  begin
    perform public.admin_save_draft('test-story', null, null, '[{"blocks":[{"type":"image"}]}]'::jsonb);
  exception when check_violation then ok := true;
  end;
  assert ok, 'khối ảnh không có image_path được chấp nhận';

  -- xuất bản truyện rỗng bị từ chối và KHÔNG đổi gì
  perform public.admin_save_draft('test-story', null, null, '[{"blocks":[]}]'::jsonb);
  ok := false;
  begin perform public.admin_publish('test-story'); exception when raise_exception then ok := true; end;
  assert ok, 'xuất bản được truyện rỗng';
  assert (select title from public.story_versions where story_id = 'test-story' and kind = 'published') = 'Tên mới', 'xuất bản lỗi vẫn làm đổi bản xuất bản';

  -- truyện không tồn tại
  ok := false;
  begin perform public.admin_publish('khong-ton-tai'); exception when no_data_found then ok := true; end;
  assert ok, 'không báo lỗi khi truyện không tồn tại';

  -- gỡ xuất bản: nháp còn, bé không đọc được
  perform public.admin_unpublish('test-story');
  assert (select count(*) from public.story_versions where story_id = 'test-story' and kind = 'published') = 0, 'còn bản xuất bản sau khi gỡ';
  assert (select count(*) from public.story_versions where story_id = 'test-story' and kind = 'draft') = 1, 'mất bản nháp khi gỡ xuất bản';
  assert (select status from public.stories where id = 'test-story') = 'draft', 'status sau khi gỡ phải là draft';

  -- đặt lại nháp khi chưa từng xuất bản bị từ chối
  ok := false;
  begin perform public.admin_reset_draft_to_published('test-story'); exception when raise_exception then ok := true; end;
  assert ok, 'đặt lại nháp được khi không có bản xuất bản';

  -- Storage: admin ghi/đọc/xóa được. LƯU Ý: chèn trực tiếp vào storage.objects có thể bị trigger nội bộ của Storage
  -- từ chối vì lý do khác policy; trường hợp đó chỉ báo NOTICE (không phải lỗi bảo mật: chặn nhầm admin là an toàn).
  -- Phép thử đáng tin cho Storage là gọi Storage API thật (scripts/probe-rls.mjs).
  begin
    insert into storage.objects (bucket_id, name) values ('story-images', 'uploads/admin-ok.webp');
    select count(*) into n from storage.objects where bucket_id = 'story-images' and name = 'uploads/admin-ok.webp';
    assert n = 1, 'admin không thấy ảnh vừa tải lên';
    -- Storage mới chặn DELETE trực tiếp trừ khi bật cờ này (chỉ trong transaction thử; không ảnh hưởng nơi khác)
    perform set_config('storage.allow_delete_query', 'true', true);
    delete from storage.objects where bucket_id = 'story-images' and name = 'uploads/admin-ok.webp';
    get diagnostics n = row_count;
    assert n = 1, 'admin không xóa được ảnh';
  exception when others then
    raise notice 'BỎ QUA kiểm tra Storage dương tính của admin qua SQL trực tiếp: %', sqlerrm;
  end;

  -- siêu dữ liệu ảnh
  insert into public.story_images (path, name, mime_type, size_bytes, width, height)
  values ('uploads/admin-ok.webp', 'a.webp', 'image/webp', 100, 10, 10);
  ok := false;
  begin
    insert into public.story_images (path, name, mime_type, size_bytes, width, height)
    values ('../../etc/passwd', 'x', 'image/webp', 1, 1, 1);
  exception when check_violation then ok := true;
  end;
  assert ok, 'đường dẫn ảnh không hợp lệ được chấp nhận';
end $$;
reset role;

-- hoàn tác toàn bộ dữ liệu thử
rollback;
select 'TẤT CẢ KIỂM TRA BẢO MẬT ĐẠT' as ket_qua;
