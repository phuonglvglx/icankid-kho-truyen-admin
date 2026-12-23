-- Kiểm thử migration 08: bất biến  stories.status = 'published'  ⇔  có story_versions.kind = 'published'.
--
-- CÁCH CHẠY (an toàn): SQL Editor của project DÙNG ĐỂ THỬ (KHÔNG phải production), SAU KHI đã áp dụng migration 02, 03 và 08
-- (migration 07 là tùy chọn: nếu có thì có thêm một mục kiểm tra tương thích). Toàn bộ trong MỘT transaction và ROLLBACK ở cuối;
-- không có COMMIT. Mọi dữ liệu thử có id tiền tố "ps-inv-" hoặc UUID …e1 / …e2; không câu UPDATE/DELETE nào nhắm vào dữ liệu khác.
-- Nếu script dừng giữa chừng vì lỗi, chạy thêm:  rollback;
--
-- VÌ SAO DÙNG "SET CONSTRAINTS … IMMEDIATE": trigger của migration 08 hoãn tới COMMIT, mà test này kết thúc bằng ROLLBACK nên
-- trigger sẽ KHÔNG BAO GIỜ chạy nếu không ép. Lệnh SET CONSTRAINTS IMMEDIATE chạy ĐÚNG hàm trigger đó ngay lập tức, trên đúng các
-- sự kiện đã xếp hàng. Điều KHÔNG được kiểm ở đây là việc Postgres tự gọi trigger khi COMMIT thật (đó là ngữ nghĩa chuẩn của
-- Postgres cho DEFERRABLE INITIALLY DEFERRED, được suy luận từ tài liệu, chưa kiểm bằng COMMIT thật vì test này không commit).
--
-- KIỂM TRA CHỦ ĐỘNG (không dùng ASSERT): mọi điều kiện đi qua pg_temp.ck(điều_kiện, thông_báo), RAISE EXCEPTION khi sai hoặc NULL, nên
-- kết quả KHÔNG phụ thuộc cấu hình plpgsql.check_asserts. Helper nằm trong schema pg_temp và bị ROLLBACK cùng transaction.
-- MỖI phép thử cố tình gây lỗi 23514 nằm trọn trong một khối BEGIN … EXCEPTION (một subtransaction) chứa CẢ câu lệnh gây lỗi LẪN lệnh
-- SET CONSTRAINTS … IMMEDIATE; khi lỗi, subtransaction bị hủy: câu lệnh, các sự kiện trigger đã xếp hàng và thay đổi chế độ ràng buộc đều
-- được hoàn lại. Sau đó test đặt lại DEFERRED và gọi pg_temp.ck_deferred() để CHỨNG MINH chế độ đang là DEFERRED.
-- Mục 14 cần vai trò chạy script (postgres) có quyền SET ROLE service_role (như supabase/tests/child_access.test.sql).
--
-- LƯU Ý: mục 15 chạy ALTER TABLE … DISABLE/ENABLE TRIGGER (DDL, bị ROLLBACK, nhưng khóa bảng tới khi kết thúc): chỉ chạy trên project thử.

begin;

-- ───────────── trợ giúp (schema pg_temp; bị ROLLBACK cùng transaction, không để lại gì) ─────────────
-- pg_temp.ck(điều kiện, thông báo): thay cho ASSERT, KHÔNG phụ thuộc cấu hình plpgsql.check_asserts. Sai HOẶC NULL → RAISE EXCEPTION
-- (mã P0001: không trùng 23514 nên không bị các khối "exception when check_violation" của phép thử âm nuốt mất).
create function pg_temp.ck(p_ok boolean, p_msg text)
returns void
language plpgsql
as $$
begin
  if p_ok is distinct from true then
    raise exception 'KIỂM TRA THẤT BẠI: %', p_msg using errcode = 'P0001';
  end if;
end;
$$;

-- pg_temp.ck_deferred(): xác nhận các constraint trigger đang ở chế độ DEFERRED. Thử một UPDATE làm LỆCH truyện 'ps-inv-probe' rồi
-- ép lỗi mẫu 'P0099' để hủy chính UPDATE đó (và sự kiện trigger của nó) trong subtransaction. Nếu chế độ còn IMMEDIATE thì UPDATE bị
-- kiểm ngay → 23514 → báo lỗi rõ ràng. Gọi sau mỗi phép thử âm (sau khi đã SET CONSTRAINTS … DEFERRED).
create function pg_temp.ck_deferred()
returns void
language plpgsql
as $$
declare
  v_rows integer;
begin
  begin
    update public.stories set status = 'published' where id = 'ps-inv-probe';
    get diagnostics v_rows = row_count;
    if v_rows <> 1 then
      raise exception 'ck_deferred: không cập nhật được truyện dò ps-inv-probe (% dòng)', v_rows using errcode = 'P0001';
    end if;
    raise exception 'sentinel' using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then
      null; -- đúng kỳ vọng: UPDATE lệch KHÔNG bị kiểm ngay và đã bị hủy cùng subtransaction
    when check_violation then
      raise exception 'KIỂM TRA THẤT BẠI: chế độ ràng buộc còn IMMEDIATE (chưa được đặt lại DEFERRED): UPDATE dò bị kiểm ngay' using errcode = 'P0001';
  end;
end;
$$;

-- Các vai trò khác (authenticated, service_role) gọi được qua tên có schema; cấp EXECUTE tường minh phòng khi project đổi quyền mặc định.
grant execute on function pg_temp.ck(boolean, text) to public;
grant execute on function pg_temp.ck_deferred() to public;

-- ───────────── dữ liệu thử (quyền postgres) ─────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'ps-inv-admin@example.invalid'),
  ('00000000-0000-0000-0000-0000000000e2', 'ps-inv-user@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000e1');
-- truyện dò cho pg_temp.ck_deferred() (hợp lệ: draft, không có bản xuất bản)
insert into public.stories (id, category, cover_image, status) values ('ps-inv-probe', 'animals', '/x', 'draft');

-- ═════════════ 0. Cấu hình ═════════════
do $$
begin
  perform pg_temp.ck(to_regprocedure('private.enforce_story_publish_invariant()') is not null, 'thiếu hàm enforce_story_publish_invariant');
  perform pg_temp.ck(not (select prosecdef from pg_proc where oid = 'private.enforce_story_publish_invariant()'::regprocedure),
    'hàm trigger không được là SECURITY DEFINER');
  perform pg_temp.ck((select prorettype from pg_proc where oid = 'private.enforce_story_publish_invariant()'::regprocedure) = 'trigger'::regtype,
    'hàm phải RETURNS trigger');
  -- PUBLIC, anon và authenticated KHÔNG có EXECUTE hàm trigger (chủ sở hữu hàm vẫn có theo cơ chế mặc định của PostgreSQL): các mục dưới chứng minh vẫn xuất bản được
  perform pg_temp.ck(not has_function_privilege('anon', 'private.enforce_story_publish_invariant()', 'EXECUTE'), 'anon có EXECUTE hàm trigger');
  perform pg_temp.ck(not has_function_privilege('authenticated', 'private.enforce_story_publish_invariant()', 'EXECUTE'), 'authenticated có EXECUTE hàm trigger');
  perform pg_temp.ck(not exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = 'private.enforce_story_publish_invariant()'::regprocedure and a.grantee = 0
  ), 'PUBLIC có EXECUTE hàm trigger');

  -- schema private: quyền do migration 03 đặt, migration 08 không đổi
  perform pg_temp.ck(not has_schema_privilege('anon', 'private', 'USAGE'), 'anon có USAGE trên schema private');
  perform pg_temp.ck(has_schema_privilege('authenticated', 'private', 'USAGE'), 'authenticated mất USAGE trên schema private (admin_publish cần private.copy_version_content)');
  perform pg_temp.ck(has_function_privilege('authenticated', 'private.copy_version_content(uuid, uuid)', 'EXECUTE'), 'authenticated mất EXECUTE private.copy_version_content');

  -- hai constraint trigger
  perform pg_temp.ck((select count(*) from pg_trigger t
           where t.tgname in ('stories_publish_invariant', 'story_versions_publish_invariant')
             and t.tgconstraint <> 0 and t.tgdeferrable and t.tginitdeferred and t.tgenabled = 'O'
             and t.tgfoid = 'private.enforce_story_publish_invariant()'::regprocedure) = 2,
    'hai constraint trigger phải tồn tại, DEFERRABLE INITIALLY DEFERRED, đang bật, gọi đúng hàm');
  perform pg_temp.ck((select pg_get_triggerdef(oid) from pg_trigger where tgname = 'stories_publish_invariant')
           like '%AFTER INSERT OR UPDATE OF status ON public.stories%', 'stories_publish_invariant sai sự kiện/bảng');
  -- pg_get_triggerdef liệt kê sự kiện theo thứ tự INSERT, DELETE, UPDATE nên kiểm từng thành phần thay vì cả chuỗi
  perform pg_temp.ck((select pg_get_triggerdef(oid) like '%AFTER INSERT OR DELETE OR UPDATE OF kind, story_id ON public.story_versions%'
                 or (pg_get_triggerdef(oid) like '%AFTER INSERT OR UPDATE OF kind, story_id OR DELETE ON public.story_versions%')
            from pg_trigger where tgname = 'story_versions_publish_invariant'), 'story_versions_publish_invariant sai sự kiện/bảng');
  -- các trigger updated_at của migration 01 vẫn còn (không đếm tổng số trigger để không sai khi project có trigger khác)
  perform pg_temp.ck(exists (select 1 from pg_trigger where tgname = 'stories_set_updated_at' and tgrelid = 'public.stories'::regclass), 'mất trigger stories_set_updated_at');
  perform pg_temp.ck(exists (select 1 from pg_trigger where tgname = 'story_versions_set_updated_at' and tgrelid = 'public.story_versions'::regclass), 'mất trigger story_versions_set_updated_at');

  -- quyền và RLS của bảng KHÔNG đổi so với migration 02
  perform pg_temp.ck(has_table_privilege('authenticated', 'public.stories', 'INSERT') and has_table_privilege('authenticated', 'public.stories', 'UPDATE')
     and has_table_privilege('authenticated', 'public.stories', 'DELETE') and has_table_privilege('authenticated', 'public.story_versions', 'UPDATE'),
    'quyền ghi của authenticated trên stories/story_versions đã đổi');
  perform pg_temp.ck(not has_table_privilege('anon', 'public.stories', 'SELECT') and not has_table_privilege('anon', 'public.story_versions', 'SELECT'),
    'anon có quyền đọc stories/story_versions');
  perform pg_temp.ck((select count(*) from pg_policies where schemaname = 'public' and tablename = 'stories' and policyname = 'stories_admin_all') = 1
     and (select count(*) from pg_policies where schemaname = 'public' and tablename = 'story_versions' and policyname = 'story_versions_admin_all') = 1,
    'chính sách admin của stories/story_versions đã đổi');
end $$;

-- ═════════════ 1–6, 8–10. Luồng admin (authenticated, is_admin) ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
do $$
declare
  ok  boolean;
  msg text;
  n   integer;
begin
  -- ── 1. Tạo truyện hợp lệ ở trạng thái draft và processing ──
  insert into public.stories (id, category, cover_image, status) values
    ('ps-inv-draft', 'animals', '/x', 'draft'),
    ('ps-inv-proc',  'animals', '/x', 'processing');
  insert into public.story_versions (story_id, kind, title) values
    ('ps-inv-draft', 'draft', 'ps nháp'),
    ('ps-inv-proc',  'draft', 'ps xử lý');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'draft', '1: sai status draft');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-proc') = 'processing', '1: sai status processing');

  -- ── 2. Xuất bản lần đầu (admin_save_draft + admin_publish; authenticated KHÔNG có EXECUTE hàm trigger) ──
  perform public.admin_save_draft('ps-inv-draft', 'ps nháp v1', null, '[{"blocks":[{"type":"text","content":"Nội dung v1"}]}]'::jsonb);
  perform public.admin_publish('ps-inv-draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '2: chưa published');
  perform pg_temp.ck((select count(*) from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 1, '2: phải có đúng 1 bản xuất bản');
  perform pg_temp.ck((select title from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 'ps nháp v1', '2: sai tên bản xuất bản');

  -- ── 3. Xuất bản lại (xóa bản cũ → chèn bản mới → đặt status, trong cùng một transaction) ──
  perform public.admin_save_draft('ps-inv-draft', 'ps nháp v2', null, '[{"blocks":[{"type":"text","content":"Nội dung v2"}]}]'::jsonb);
  perform public.admin_publish('ps-inv-draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select count(*) from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 1, '3: xuất bản lại phải vẫn 1 bản');
  perform pg_temp.ck((select title from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 'ps nháp v2', '3: bản xuất bản chưa được thay');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '3: status phải vẫn published');

  -- ── 4. Gỡ xuất bản (xóa bản → published → draft); gỡ lần nữa là no-op hợp lệ ──
  perform public.admin_unpublish('ps-inv-draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'draft', '4: gỡ xuất bản phải về draft');
  perform pg_temp.ck(not exists (select 1 from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published'), '4: còn bản xuất bản');
  perform public.admin_unpublish('ps-inv-draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'draft', '4: gỡ lần hai làm đổi status');

  -- ── 5. Lưu nháp và đặt lại nháp (chỉ chạm bản nháp và updated_at, không đụng status/bản xuất bản) ──
  perform public.admin_publish('ps-inv-draft'); -- nháp hiện là v2
  perform public.admin_save_draft('ps-inv-draft', 'chỉ nháp v3', null, '[{"blocks":[{"type":"text","content":"Nội dung v3"}]}]'::jsonb);
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '5: lưu nháp đã đổi status');
  perform pg_temp.ck((select title from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 'ps nháp v2', '5: lưu nháp đã đổi bản xuất bản');
  perform public.admin_reset_draft_to_published('ps-inv-draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select title from public.story_versions where story_id = 'ps-inv-draft' and kind = 'draft') = 'ps nháp v2', '5: nháp chưa được đặt lại');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '5: đặt lại nháp đã đổi status');
  perform pg_temp.ck((select count(*) from public.story_versions where story_id = 'ps-inv-draft') = 2, '5: phải còn đúng hai phiên bản');
  -- lưu nháp cho truyện đang xử lý: status giữ nguyên
  perform public.admin_save_draft('ps-inv-proc', 'ps xử lý v2', null, null);
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-proc') = 'processing', '5: lưu nháp đổi status processing');

  -- ── 6. Chèn bản ghi theo các thứ tự khác nhau trong CÙNG transaction (chỉ trạng thái cuối được kiểm) ──
  -- (a) truyện 'published' TRƯỚC, rồi bản nháp, rồi bản published (như seed.sql)
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-o1', 'animals', '/x', 'published');
  insert into public.story_versions (story_id, kind, title) values ('ps-inv-o1', 'draft', 'o1 nháp');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-o1', 'published', 'o1 xuất bản', now());
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- (b) truyện 'draft', bản published, RỒI mới đặt status
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-o2', 'animals', '/x', 'draft');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-o2', 'published', 'o2 xuất bản', now());
  update public.stories set status = 'published' where id = 'ps-inv-o2';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- (c) bản published TRƯỚC bản nháp
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-o3', 'animals', '/x', 'published');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-o3', 'published', 'o3 xuất bản', now());
  insert into public.story_versions (story_id, kind, title) values ('ps-inv-o3', 'draft', 'o3 nháp');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- (d) gỡ thủ công theo hai thứ tự ngược nhau
  update public.stories set status = 'draft' where id = 'ps-inv-o1';
  delete from public.story_versions where story_id = 'ps-inv-o1' and kind = 'published';
  delete from public.story_versions where story_id = 'ps-inv-o2' and kind = 'published';
  update public.stories set status = 'review' where id = 'ps-inv-o2';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-o1') = 'draft' and (select status from public.stories where id = 'ps-inv-o2') = 'review',
    '6: trạng thái cuối sai');
  -- giữa chừng được phép LỆCH, miễn cuối transaction hợp lệ: không có lỗi nào trước khi ép kiểm tra
  update public.stories set status = 'published' where id = 'ps-inv-o1'; -- lệch (chưa có bản xuất bản)
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-o1') = 'published', '6: không đọc lại được trạng thái lệch tạm thời');
  update public.stories set status = 'draft' where id = 'ps-inv-o1';     -- sửa lại trước khi kiểm
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;

  -- ── 7 (a-d). Đổi status TRỰC TIẾP qua bảng, sai bất biến → bị từ chối; trạng thái cũ còn nguyên ──
  -- (a) đặt 'published' khi chưa có bản xuất bản
  ok := false; msg := null;
  begin
    update public.stories set status = 'published' where id = 'ps-inv-proc';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '7a: đặt published khi chưa có bản xuất bản KHÔNG bị từ chối');
  perform pg_temp.ck(msg like '%ps-inv-proc%' and msg like '%không khớp%', '7a: thông báo lỗi sai: ' || coalesce(msg, 'NULL'));
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-proc') = 'processing', '7a: trạng thái không được hoàn lại');
  -- (b) đổi về 'draft' trong khi vẫn có bản xuất bản
  ok := false; msg := null;
  begin
    update public.stories set status = 'draft' where id = 'ps-inv-draft';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '7b: gỡ status khi vẫn có bản xuất bản KHÔNG bị từ chối');
  perform pg_temp.ck(msg like '%ps-inv-draft%', '7b: thông báo lỗi sai: ' || coalesce(msg, 'NULL'));
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '7b: trạng thái không được hoàn lại');
  -- (c) các trạng thái quy trình khác trên truyện đang xuất bản
  foreach msg in array array['review', 'processing'] loop
    ok := false;
    begin
      update public.stories set status = msg where id = 'ps-inv-draft';
      set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
    exception when check_violation then ok := true;
    end;
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
    perform pg_temp.ck_deferred();
    perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', '7c: trạng thái không được hoàn lại sau lỗi');
    perform pg_temp.ck(ok, format('7c: đặt "%s" khi vẫn có bản xuất bản KHÔNG bị từ chối', msg));
  end loop;
  -- (d) UPDATE không đổi giá trị nhưng có nhắc status vẫn kiểm: truyện hợp lệ thì qua
  update public.stories set status = status where id = 'ps-inv-draft';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;

  -- ── 8. Xóa TRỰC TIẾP bản published trong khi truyện vẫn 'published' → bị từ chối ──
  ok := false; msg := null;
  begin
    delete from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '8: xóa bản published mà giữ status published KHÔNG bị từ chối');
  perform pg_temp.ck(msg like '%ps-inv-draft%' and msg like '%không có bản xuất bản%', '8: thông báo lỗi sai: ' || coalesce(msg, 'NULL'));
  perform pg_temp.ck((select count(*) from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published') = 1, '8: bản xuất bản không được hoàn lại');

  -- ── 9. Thêm bản published LẺ (truyện không phải published) → bị từ chối ──
  ok := false; msg := null;
  begin
    insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-proc', 'published', 'lẻ', now());
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '9: thêm bản published lẻ KHÔNG bị từ chối');
  perform pg_temp.ck(msg like '%ps-inv-proc%' and msg like '%có bản xuất bản%', '9: thông báo lỗi sai: ' || coalesce(msg, 'NULL'));
  perform pg_temp.ck(not exists (select 1 from public.story_versions where story_id = 'ps-inv-proc' and kind = 'published'), '9: bản lẻ không được hoàn lại');

  -- ── 10. Sửa trạng thái LỆCH thành hợp lệ trong cùng transaction → được chấp nhận ──
  -- (a) đặt status trước, thêm bản published sau
  update public.stories set status = 'published' where id = 'ps-inv-proc';
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-proc', 'published', 'sửa lệch', now());
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-proc') = 'published', '10a: trạng thái cuối sai');
  -- (b) xóa bản published trước, đặt status sau (thứ tự ngược)
  delete from public.story_versions where story_id = 'ps-inv-proc' and kind = 'published';
  update public.stories set status = 'processing' where id = 'ps-inv-proc';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-proc') = 'processing'
     and not exists (select 1 from public.story_versions where story_id = 'ps-inv-proc' and kind = 'published'), '10b: trạng thái cuối sai');
  -- (c) lệch thật sự rồi sửa bằng chính admin_publish / admin_unpublish
  update public.stories set status = 'published' where id = 'ps-inv-o1'; -- lệch (chưa có bản xuất bản)
  perform public.admin_save_draft('ps-inv-o1', null, null, '[{"blocks":[{"type":"text","content":"o1"}]}]'::jsonb);
  perform public.admin_publish('ps-inv-o1');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck((select count(*) from public.story_versions where story_id = 'ps-inv-o1' and kind = 'published') = 1, '10c: admin_publish không sửa được lệch');
  perform public.admin_unpublish('ps-inv-o1');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;

  -- ── 11. UPDATE story_versions.story_id: phải kiểm CẢ truyện CŨ lẫn truyện MỚI ──
  insert into public.stories (id, category, cover_image, status) values
    ('ps-inv-mx', 'animals', '/x', 'draft'),
    ('ps-inv-my', 'animals', '/x', 'draft'),
    ('ps-inv-mp', 'animals', '/x', 'draft'),
    ('ps-inv-mq', 'animals', '/x', 'draft');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- (a) CHỈ truyện MỚI sai: mx (draft) tạm có bản published rồi chuyển sang my (draft) → my lệch, mx hợp lệ
  ok := false; msg := null;
  begin
    insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-mx', 'published', 'di chuyển', now());
    update public.story_versions set story_id = 'ps-inv-my' where story_id = 'ps-inv-mx' and kind = 'published';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '11a: chuyển bản published sang truyện KHÔNG-published (truyện MỚI lệch) KHÔNG bị từ chối');
  perform pg_temp.ck(not exists (select 1 from public.story_versions where story_id in ('ps-inv-mx', 'ps-inv-my') and kind = 'published'),
    '11a: bản published tạm không được hoàn lại (INSERT và UPDATE trong khối lỗi phải bị hủy)');
  perform pg_temp.ck(msg like '%ps-inv-my%' and msg not like '%ps-inv-mx%', '11a: phải báo truyện MỚI (my), nhận: ' || coalesce(msg, 'NULL'));
  -- (b) CHỈ truyện CŨ sai: mp (published, có bản) → chuyển bản sang mq (published tạm, chưa có bản) → mq hợp lệ, mp lệch
  update public.stories set status = 'published' where id = 'ps-inv-mp';
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-mp', 'published', 'mp xuất bản', now());
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  ok := false; msg := null;
  begin
    update public.stories set status = 'published' where id = 'ps-inv-mq';
    update public.story_versions set story_id = 'ps-inv-mq' where story_id = 'ps-inv-mp' and kind = 'published';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true; msg := sqlerrm;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred(); -- chế độ đã về DEFERRED và sự kiện trigger của câu lệnh lỗi đã bị hủy cùng subtransaction
  perform pg_temp.ck(ok, '11b: chuyển bản published đi khỏi truyện đang published (truyện CŨ lệch) KHÔNG bị từ chối');
  perform pg_temp.ck(msg like '%ps-inv-mp%' and msg not like '%ps-inv-mq%', '11b: phải báo truyện CŨ (mp), nhận: ' || coalesce(msg, 'NULL'));
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-mq') = 'draft', '11b: status mq không được hoàn lại sau lỗi');
  perform pg_temp.ck(not exists (select 1 from public.story_versions where story_id = 'ps-inv-mq' and kind = 'published'), '11b: bản published không được hoàn lại về mp');
  perform pg_temp.ck(exists (select 1 from public.story_versions where story_id = 'ps-inv-mp' and kind = 'published'), '11b: bản xuất bản không được hoàn lại cho mp');
  -- (c) chuyển hợp lệ ở CẢ HAI phía: mp về draft, mq published, bản published chuyển từ mp sang mq
  update public.stories set status = 'draft' where id = 'ps-inv-mp';
  update public.stories set status = 'published' where id = 'ps-inv-mq';
  update public.story_versions set story_id = 'ps-inv-mq' where story_id = 'ps-inv-mp' and kind = 'published';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck(exists (select 1 from public.story_versions where story_id = 'ps-inv-mq' and kind = 'published')
     and not exists (select 1 from public.story_versions where story_id = 'ps-inv-mp' and kind = 'published'), '11c: bản published không nằm đúng truyện');

  -- ── 12. Xóa cả truyện (các phiên bản bị xóa kéo theo) → hợp lệ, không báo lỗi ──
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-del', 'animals', '/x', 'published');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-del', 'published', 'del xuất bản', now());
  insert into public.story_versions (story_id, kind, title) values ('ps-inv-del', 'draft', 'del nháp');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  delete from public.stories where id = 'ps-inv-del';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck(not exists (select 1 from public.stories where id = 'ps-inv-del'), '12: truyện chưa bị xóa');
  perform pg_temp.ck(not exists (select 1 from public.story_versions where story_id = 'ps-inv-del'), '12: phiên bản chưa bị xóa kéo theo');
  -- tạo rồi xóa trong CÙNG transaction (sự kiện xếp hàng nhưng truyện đã biến mất)
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-del2', 'animals', '/x', 'published');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-del2', 'published', 'del2', now());
  delete from public.stories where id = 'ps-inv-del2';
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;

  -- ── 13. Tương thích với migration 07 (nếu đã áp dụng) ──
  if to_regprocedure('public.admin_create_story(text,text,text,text,text)') is not null then
    perform public.admin_create_story('ps-inv-07', 'animals', 'ps 07', '', '/x');
    perform public.admin_set_story_status('ps-inv-07', 'review');
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
    perform public.admin_save_draft('ps-inv-07', null, null, '[{"blocks":[{"type":"text","content":"07"}]}]'::jsonb);
    perform public.admin_publish('ps-inv-07');
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
    perform public.admin_unpublish('ps-inv-07');
    perform public.admin_set_story_status('ps-inv-07', 'review');
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
    perform pg_temp.ck((select status from public.stories where id = 'ps-inv-07') = 'review', '13: sai trạng thái cuối');
  else
    raise notice 'Migration 07 chưa áp dụng: bỏ qua mục 13 (tương thích với admin_create_story / admin_set_story_status).';
  end if;

  -- số truyện thử còn lại (không dùng để khẳng định gì ngoài việc dữ liệu thử đang nằm trong transaction này)
  select count(*) into n from public.stories where id like 'ps-inv-%';
  raise notice 'Mục 1–13 xong: % truyện thử trong transaction (sẽ bị ROLLBACK)', n;
end $$;
reset role;

-- ═════════════ 7e. Người dùng thường (authenticated, KHÔNG phải admin): RLS của migration 02 vẫn chặn ghi ═════════════
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e2","role":"authenticated"}', true);
do $$
declare
  n integer;
begin
  update public.stories set status = 'draft' where id = 'ps-inv-draft';
  get diagnostics n = row_count;
  perform pg_temp.ck(n = 0, 'người dùng thường sửa được stories');
  delete from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published';
  get diagnostics n = row_count;
  perform pg_temp.ck(n = 0, 'người dùng thường xóa được story_versions');
end $$;
reset role;
do $$
begin
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-draft') = 'published', 'dữ liệu bị đổi bởi người dùng thường');
  perform pg_temp.ck(exists (select 1 from public.story_versions where story_id = 'ps-inv-draft' and kind = 'published'), 'bản xuất bản bị xóa bởi người dùng thường');
end $$;

-- ═════════════ 14. service_role: ghi được mà KHÔNG cần USAGE trên schema private (vì sao hàm trigger không gọi hàm lồng) ═════════════
-- Đổi role Ở NGOÀI khối DO (cùng khuôn child_access.test.sql): SET LOCAL ROLE ở cấp cao nhất có hiệu lực tới hết transaction hoặc tới
-- RESET ROLE, không phụ thuộc cách PL/pgSQL xử lý đổi role bên trong khối. Yêu cầu: vai trò chạy script (postgres) có quyền SET ROLE service_role.
do $$
begin
  if has_schema_privilege('service_role', 'private', 'USAGE') then
    raise notice 'service_role CÓ USAGE trên schema private trên project này: mục 14 không còn chứng minh được tính độc lập (vẫn chạy).';
  end if;
end $$;
set local role service_role;
do $$
declare
  ok boolean;
begin
  if not (has_table_privilege(current_user, 'public.stories', 'INSERT') and has_table_privilege(current_user, 'public.stories', 'UPDATE')
          and has_table_privilege(current_user, 'public.story_versions', 'INSERT')) then
    raise notice '% không có quyền ghi stories/story_versions trên project này: bỏ qua mục 14.', current_user;
    return;
  end if;
  insert into public.stories (id, category, cover_image, status) values ('ps-inv-svc', 'animals', '/x', 'published');
  insert into public.story_versions (story_id, kind, title, published_at) values ('ps-inv-svc', 'published', 'svc', now());
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- và vẫn bị chặn khi sai
  ok := false;
  begin
    update public.stories set status = 'draft' where id = 'ps-inv-svc';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred();
  perform pg_temp.ck(ok, '14: service_role đặt status sai mà KHÔNG bị từ chối');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-svc') = 'published', '14: status không được hoàn lại sau lỗi');
end $$;
-- Trả về vai trò postgres NGAY SAU khối service_role (lệnh cấp cao nhất, không nằm trong DO): mục 15, 16 và các lệnh cuối file chạy dưới postgres.
reset role;

-- ═════════════ 15. Hàng ĐANG lệch từ trước (không bị kiểm hồi tố) và cách sửa ═════════════
-- Tạo trạng thái lệch KHÔNG qua trigger (tắt tạm trong transaction này, rồi bật lại): mô phỏng dữ liệu cũ.
-- Postgres từ chối ALTER TABLE khi bảng còn sự kiện trigger đang chờ trong transaction: "xả" hàng đợi trước (không còn gì để kiểm, chỉ để chắc chắn).
set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
alter table public.stories disable trigger stories_publish_invariant;
alter table public.story_versions disable trigger story_versions_publish_invariant;
insert into public.stories (id, category, cover_image, status) values ('ps-inv-legacy', 'animals', '/x', 'published'); -- published nhưng KHÔNG có bản xuất bản
insert into public.story_versions (story_id, kind, title) values ('ps-inv-legacy', 'draft', 'legacy nháp');
alter table public.stories enable trigger stories_publish_invariant;
alter table public.story_versions enable trigger story_versions_publish_invariant;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
do $$
declare
  ok boolean;
begin
  -- thay đổi KHÔNG nhắc status (updated_at, ảnh bìa, lưu nháp) không bị chặn bởi hàng lệch cũ
  update public.stories set cover_image = '/y', updated_at = now() where id = 'ps-inv-legacy';
  perform public.admin_save_draft('ps-inv-legacy', 'legacy nháp 2', null, '[{"blocks":[{"type":"text","content":"legacy"}]}]'::jsonb);
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  -- nhưng chạm vào status của nó thì bị kiểm (và bị từ chối vì đang lệch)
  ok := false;
  begin
    update public.stories set status = status where id = 'ps-inv-legacy';
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred();
  perform pg_temp.ck(ok, '15: chạm status của truyện đang lệch phải bị kiểm');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-legacy') = 'published', '15: status truyện lệch không được thay đổi sau lỗi');
  -- admin_publish sửa được hàng lệch
  perform public.admin_publish('ps-inv-legacy');
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck(exists (select 1 from public.story_versions where story_id = 'ps-inv-legacy' and kind = 'published'), '15: admin_publish không sửa được hàng lệch');
end $$;
reset role;

-- ═════════════ 16. Postgres (SQL Editor): trigger cũng áp dụng ═════════════
do $$
declare
  ok boolean := false;
begin
  begin
    update public.stories set status = 'draft' where id = 'ps-inv-legacy'; -- đang có bản xuất bản
    set constraints public.stories_publish_invariant, public.story_versions_publish_invariant immediate;
  exception when check_violation then ok := true;
  end;
  set constraints public.stories_publish_invariant, public.story_versions_publish_invariant deferred;
  perform pg_temp.ck_deferred();
  perform pg_temp.ck(ok, '16: postgres đặt status sai mà KHÔNG bị từ chối');
  perform pg_temp.ck((select status from public.stories where id = 'ps-inv-legacy') = 'published', '16: status không được hoàn lại sau lỗi');
end $$;

rollback;
select 'TẤT CẢ KIỂM TRA MIGRATION 08 ĐẠT' as ket_qua;
