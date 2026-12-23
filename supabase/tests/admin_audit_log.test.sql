-- Kiểm thử Bước 10: nhật ký xem mã (bảng admin_audit_log, hàm svc_record_code_view SECURITY DEFINER, quyền, RLS).
--
-- CÁCH CHẠY (an toàn): SQL Editor của project (staging trước), SAU KHI đã áp dụng migration 05, 06, 09 và 10. Toàn bộ trong MỘT transaction và
-- ROLLBACK ở cuối; không có COMMIT. Dữ liệu thử có tiền tố "al-". Nếu script dừng giữa chừng vì lỗi, chạy thêm:  rollback;
--
-- LƯU Ý PHẠM VI: các kiểm tra "service_role" ở đây chứng minh NÓ KHÔNG ghi/đọc/sửa/xóa trực tiếp được bảng và chỉ ghi được QUA HÀM (hàm kiểm admin + nhóm).
-- Chúng KHÔNG chứng minh nhật ký an toàn khi service_role hoặc Edge Function Secrets bị lộ hoàn toàn (kẻ đó vẫn gọi được hàm cho một admin thật + nhóm thật).

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'al-admin@example.invalid'),
  ('00000000-0000-0000-0000-0000000000e2', 'al-user@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000e1');
select public.svc_create_access_group('al-Nhóm', encode(sha256('al-h'::bytea), 'hex'));

-- ═════════════ 1. Cấu trúc, quyền cuối cùng, RLS, chủ sở hữu ═════════════
do $$
declare
  r text;
  p text;
  owner_fn name;
  owner_tbl name;
begin
  assert (select relrowsecurity from pg_class where oid = 'public.admin_audit_log'::regclass), 'admin_audit_log chưa bật RLS';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'admin_audit_log'), 'admin_audit_log có policy (không được có)';
  -- chỉ có đúng các cột này: KHÔNG có mã/hash/bản mã/khóa
  assert (select array_agg(column_name::text order by column_name) from information_schema.columns where table_schema = 'public' and table_name = 'admin_audit_log')
         = array['actor_user_id', 'created_at', 'event', 'group_id', 'id'], 'bảng nhật ký có cột lạ';

  -- KHÔNG vai trò API nào có BẤT KỲ quyền nào trên bảng (kể cả service_role): chỉ chủ sở hữu và hàm SECURITY DEFINER chạm vào bảng
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    foreach p in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
      assert not has_table_privilege(r, 'public.admin_audit_log', p), format('%s có quyền %s trên admin_audit_log', r, p);
    end loop;
  end loop;
  assert not exists (select 1 from pg_class c, aclexplode(c.relacl) a where c.oid = 'public.admin_audit_log'::regclass and a.grantee = 0), 'PUBLIC có quyền trên bảng nhật ký';
  assert not exists (select 1 from pg_attribute a, aclexplode(a.attacl) x where a.attrelid = 'public.admin_audit_log'::regclass and a.attacl is not null), 'có quyền mức cột trên bảng nhật ký';

  -- hàm: SECURITY DEFINER, search_path rỗng, chữ ký không có tham số event/thời điểm, EXECUTE chỉ service_role (không PUBLIC)
  assert (select prosecdef from pg_proc where oid = 'public.svc_record_code_view(uuid,uuid)'::regprocedure), 'svc_record_code_view phải là SECURITY DEFINER';
  assert (select proconfig from pg_proc where oid = 'public.svc_record_code_view(uuid,uuid)'::regprocedure) = array['search_path=""'], 'svc_record_code_view phải có search_path rỗng';
  assert pg_get_function_arguments('public.svc_record_code_view(uuid,uuid)'::regprocedure) = 'p_actor_user_id uuid, p_group_id uuid', 'chữ ký hàm có tham số ngoài actor/group';
  assert not exists (select 1 from pg_proc p, aclexplode(p.proacl) a where p.oid = 'public.svc_record_code_view(uuid,uuid)'::regprocedure and a.grantee = 0), 'PUBLIC được EXECUTE';
  foreach r in array array['anon', 'authenticated'] loop
    assert not has_function_privilege(r, 'public.svc_record_code_view(uuid,uuid)', 'EXECUTE'), format('%s gọi được svc_record_code_view', r);
  end loop;
  assert has_function_privilege('service_role', 'public.svc_record_code_view(uuid,uuid)', 'EXECUTE'), 'service_role không gọi được svc_record_code_view';

  -- chủ sở hữu hàm = chủ sở hữu bảng, và không phải vai trò API (hàm chạy với quyền chủ sở hữu)
  select pg_get_userbyid(proowner) into owner_fn from pg_proc where oid = 'public.svc_record_code_view(uuid,uuid)'::regprocedure;
  select pg_get_userbyid(relowner) into owner_tbl from pg_class where oid = 'public.admin_audit_log'::regclass;
  assert owner_fn = owner_tbl, format('chủ sở hữu hàm (%s) khác chủ sở hữu bảng (%s)', owner_fn, owner_tbl);
  assert owner_fn not in ('anon', 'authenticated', 'service_role', 'public'), format('chủ sở hữu hàm là vai trò API: %s', owner_fn);
end $$;

-- ═════════════ 2. Ghi nhật ký (qua hàm, bằng chủ sở hữu) ═════════════
do $$
declare
  g uuid := (select id from public.access_groups where name = 'al-Nhóm');
  admin_id uuid := '00000000-0000-0000-0000-0000000000e1';
  user_id uuid := '00000000-0000-0000-0000-0000000000e2';
  ok boolean;
  row_ record;
begin
  assert public.svc_record_code_view(admin_id, g) = true, 'admin hợp lệ phải ghi được và hàm trả true';
  select * into row_ from public.admin_audit_log;
  assert row_.event = 'code_viewed' and row_.actor_user_id = admin_id and row_.group_id = g, 'sự kiện ghi sai nội dung';
  assert row_.created_at between now() - interval '1 minute' and now() + interval '1 minute', 'thời điểm không do database đặt';
  assert (select count(*) from public.admin_audit_log) = 1, 'ghi nhiều hơn một dòng';
  perform public.svc_record_code_view(admin_id, g);
  assert (select count(*) from public.admin_audit_log) = 2, 'mỗi lần xem phải là một sự kiện';

  -- người không phải admin KHÔNG ghi được (không thể tạo sự kiện giả mạo)
  ok := false;
  begin perform public.svc_record_code_view(user_id, g); exception when insufficient_privilege then ok := true; end;
  assert ok, 'ghi được sự kiện cho người không phải admin';
  ok := false;
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-00000000ffff', g); exception when insufficient_privilege then ok := true; end;
  assert ok, 'ghi được sự kiện cho user id không tồn tại';
  -- nhóm không tồn tại
  ok := false;
  begin perform public.svc_record_code_view(admin_id, '00000000-0000-0000-0000-00000000ffff'); exception when sqlstate 'P0002' then ok := true; end;
  assert ok, 'ghi được sự kiện cho nhóm không tồn tại';
  -- tham số null
  ok := false;
  begin perform public.svc_record_code_view(null, g); exception when sqlstate '22023' then ok := true; end;
  assert ok, 'chấp nhận actor null';
  ok := false;
  begin perform public.svc_record_code_view(admin_id, null); exception when sqlstate '22023' then ok := true; end;
  assert ok, 'chấp nhận group null';
  assert (select count(*) from public.admin_audit_log) = 2, 'các lần bị từ chối vẫn để lại dòng nhật ký';

  -- event ngoài danh sách bị CHECK chặn (kể cả với chủ sở hữu)
  ok := false;
  begin insert into public.admin_audit_log (event, actor_user_id, group_id) values ('code_leaked', admin_id, g); exception when check_violation then ok := true; end;
  assert ok, 'chấp nhận event lạ';

  -- xóa nhóm KHÔNG xóa dấu vết
  delete from public.access_groups where id = g;
  assert (select count(*) from public.admin_audit_log where group_id = g) = 2, 'xóa nhóm làm mất nhật ký';
end $$;

-- ═════════════ 3. anon / authenticated ═════════════
set local role anon;
do $$
declare ok boolean := false;
begin
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000ffff'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được svc_record_code_view';
  ok := false;
  begin perform count(*) from public.admin_audit_log; exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon đọc được nhật ký';
  ok := false;
  begin insert into public.admin_audit_log (event, actor_user_id, group_id) values ('code_viewed', gen_random_uuid(), gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon ghi trực tiếp được nhật ký';
end $$;
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare ok boolean := false;
begin
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000ffff'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin (authenticated) gọi được svc_record_code_view từ trình duyệt';
  ok := false;
  begin insert into public.admin_audit_log (event, actor_user_id, group_id) values ('code_viewed', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000ffff'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin ghi trực tiếp được vào nhật ký từ trình duyệt';
  ok := false;
  begin perform count(*) from public.admin_audit_log; exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin đọc được nhật ký từ trình duyệt';
end $$;
reset role;

-- ═════════════ 4. service_role: KHÔNG chạm bảng trực tiếp; ghi được QUA HÀM (có kiểm tra); không chiếm được search_path ═════════════
select public.svc_create_access_group('al-Nhóm 2', encode(sha256('al-h2'::bytea), 'hex'));
set local role service_role;
do $$
declare
  ok boolean;
  g2 uuid := (select id from public.access_groups where name = 'al-Nhóm 2');
  before_n bigint;
begin
  -- 4a. quyền trực tiếp trên bảng: tất cả bị chặn (kể cả INSERT)
  ok := false;
  begin insert into public.admin_audit_log (event, actor_user_id, group_id) values ('code_viewed', gen_random_uuid(), gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role INSERT trực tiếp được vào nhật ký (giả mạo actor/nhóm tùy ý)';
  ok := false;
  begin update public.admin_audit_log set event = 'code_viewed'; exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role sửa được nhật ký';
  ok := false;
  begin delete from public.admin_audit_log; exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role xóa được nhật ký';
  ok := false;
  begin truncate public.admin_audit_log; exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role truncate được nhật ký';
  ok := false;
  begin perform count(*) from public.admin_audit_log; exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role đọc lại được nhật ký';

  -- 4b. đường THẬT của Edge Function: gọi hàm với admin thật + nhóm thật → ghi được dù không có quyền nào trên bảng
  assert public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', g2) = true, 'service_role không ghi được nhật ký qua hàm';
  ok := false;
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e2', g2); exception when insufficient_privilege then ok := true; end;
  assert ok, 'service_role ghi được sự kiện cho người không phải admin';
  ok := false;
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000ffff'); exception when sqlstate 'P0002' then ok := true; end;
  assert ok, 'service_role ghi được sự kiện cho nhóm không tồn tại';

  -- 4c. không chiếm được search_path: bảng tạm trùng tên đặt TRƯỚC schema public không đánh lừa được hàm (mọi đối tượng có tiền tố schema)
  create temp table admin_users (user_id uuid);
  insert into pg_temp.admin_users values ('00000000-0000-0000-0000-0000000000e2');   -- "admin" giả
  create temp table access_groups (id uuid);
  insert into pg_temp.access_groups values ('00000000-0000-0000-0000-00000000ffff'); -- nhóm giả
  set local search_path = pg_temp, public;
  ok := false;
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e2', g2); exception when insufficient_privilege then ok := true; end;
  assert ok, 'bảng admin_users giả trong pg_temp đã đánh lừa được hàm (search_path bị chiếm)';
  ok := false;
  begin perform public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-00000000ffff'); exception when sqlstate 'P0002' then ok := true; end;
  assert ok, 'bảng access_groups giả trong pg_temp đã đánh lừa được hàm (search_path bị chiếm)';
  assert public.svc_record_code_view('00000000-0000-0000-0000-0000000000e1', g2) = true, 'hàm không chạy được khi search_path của người gọi bị đổi';
end $$;
reset role;
reset search_path;

-- số dòng và nội dung cuối cùng (đọc bằng chủ sở hữu): chỉ các lần ghi HỢP LỆ, đúng người/nhóm
do $$
declare
  g2 uuid := (select id from public.access_groups where name = 'al-Nhóm 2');
begin
  assert (select count(*) from public.admin_audit_log where group_id = g2) = 2, 'số dòng nhật ký của nhóm thử không đúng (chỉ 2 lần ghi hợp lệ)';
  assert not exists (select 1 from public.admin_audit_log where group_id = g2 and actor_user_id <> '00000000-0000-0000-0000-0000000000e1'), 'có dòng nhật ký của actor không hợp lệ';
  assert not exists (select 1 from public.admin_audit_log where event <> 'code_viewed'), 'có event lạ';
end $$;

rollback;
select 'TẤT CẢ KIỂM TRA BƯỚC 10 ĐẠT' as ket_qua;
