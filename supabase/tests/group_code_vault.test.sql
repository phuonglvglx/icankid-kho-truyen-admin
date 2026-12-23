-- Kiểm thử Bước 9: két mã nhóm (cột code_cipher, hàm svc_* ghi/đọc bản mã, quyền, RLS).
--
-- CÁCH CHẠY (an toàn): SQL Editor của project (staging trước), SAU KHI đã áp dụng migration 05, 06 và 09. Toàn bộ trong MỘT transaction và
-- ROLLBACK ở cuối; không có COMMIT. Dữ liệu thử có tiền tố "vt-". Nếu script dừng giữa chừng vì lỗi, chạy thêm:  rollback;
-- KHÔNG kiểm được phần mã hóa AES-GCM (nằm ở Edge Function: xem supabase/functions/_shared/codeVault.test.ts); ở đây chỉ kiểm phần database.

begin;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000d1', 'vt-admin@example.invalid'),
  ('00000000-0000-0000-0000-0000000000d2', 'vt-user@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000d1');

-- ═════════════ 1. Cấu trúc, quyền, RLS ═════════════
do $$
declare
  f text;
begin
  assert exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'access_groups' and column_name = 'code_cipher' and is_nullable = 'YES'),
         'thiếu cột code_cipher (cho phép null để nhóm cũ không bị ảnh hưởng)';
  -- không còn bản 2 tham số chồng với bản 3 tham số (gọi bằng tên sẽ mơ hồ)
  assert (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'svc_create_access_group') = 1, 'svc_create_access_group còn nhiều bản';
  assert (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname = 'svc_reset_group_code') = 1, 'svc_reset_group_code còn nhiều bản';

  foreach f in array array['svc_create_access_group(text,text,text)', 'svc_reset_group_code(uuid,text,text)', 'svc_get_group_code_cipher(uuid)'] loop
    assert not has_function_privilege('anon', 'public.' || f, 'EXECUTE'), format('anon gọi được %s', f);
    assert not has_function_privilege('authenticated', 'public.' || f, 'EXECUTE'), format('authenticated gọi được %s', f);
    assert has_function_privilege('service_role', 'public.' || f, 'EXECUTE'), format('service_role không gọi được %s', f);
  end loop;

  -- cột bản mã không đọc được từ trình duyệt (bảng không cấp quyền cho anon/authenticated, không policy)
  assert not has_column_privilege('anon', 'public.access_groups', 'code_cipher', 'SELECT'), 'anon đọc được code_cipher';
  assert not has_column_privilege('authenticated', 'public.access_groups', 'code_cipher', 'SELECT'), 'authenticated đọc được code_cipher';
  assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'access_groups'), 'access_groups có policy (không được có)';

  -- danh sách nhóm cho giao diện KHÔNG trả bản mã / hash
  assert pg_get_function_result('public.admin_list_access_groups()'::regprocedure) !~* 'cipher|hash',
         'admin_list_access_groups trả cột bản mã/hash';
end $$;

-- ═════════════ 2. Định dạng bản mã ═════════════
do $$
declare
  ok boolean;
  good text := 'v1.' || repeat('A', 16) || '.' || repeat('B', 40);
begin
  perform public.svc_create_access_group('vt-Hợp lệ', encode(sha256('vt-1'::bytea), 'hex'), good);
  assert (select code_cipher from public.access_groups where name = 'vt-Hợp lệ') = good, 'bản mã không được lưu';

  foreach good in array array['mã gốc K7M2PX9QWE', 'v2.' || repeat('A', 16) || '.' || repeat('B', 40), 'v1.abc.def', ''] loop
    ok := false;
    begin
      perform public.svc_create_access_group('vt-Sai ' || md5(good), encode(sha256(good::bytea), 'hex'), good);
    exception when check_violation then ok := true;
    end;
    assert ok, format('chấp nhận bản mã sai định dạng: %L', good);
  end loop;
end $$;

-- ═════════════ 3. Tạo / đặt lại / đọc ═════════════
do $$
declare
  g_new uuid; g_old uuid;
  h1 text := encode(sha256('vt-h1'::bytea), 'hex');
  h2 text := encode(sha256('vt-h2'::bytea), 'hex');
  h3 text := encode(sha256('vt-h3'::bytea), 'hex');
  c1 text := 'v1.' || repeat('C', 16) || '.' || repeat('D', 40);
  c2 text := 'v1.' || repeat('E', 16) || '.' || repeat('F', 40);
  r jsonb;
  ok boolean;
begin
  -- gọi KIỂU CŨ (2 tham số, Edge Function chưa nâng cấp): vẫn chạy, bản mã = null (nhóm "cũ")
  g_old := (public.svc_create_access_group('vt-Nhóm cũ', h1) ->> 'id')::uuid;
  assert (select code_cipher from public.access_groups where id = g_old) is null, 'gọi kiểu cũ phải để bản mã null';
  r := public.svc_get_group_code_cipher(g_old);
  assert r ->> 'codeHash' = h1 and r -> 'codeCipher' = 'null'::jsonb, 'nhóm cũ phải trả codeCipher = null';

  -- tạo nhóm mới có bản mã
  g_new := (public.svc_create_access_group('vt-Nhóm mới', h2, c1) ->> 'id')::uuid;
  r := public.svc_get_group_code_cipher(g_new);
  assert r ->> 'codeHash' = h2 and r ->> 'codeCipher' = c1, 'đọc lại không khớp hash/bản mã';
  assert not (public.svc_create_access_group('vt-Nhóm khác', h3, c2) :: text like '%' || c2 || '%'), 'phản hồi tạo nhóm lộ bản mã';

  -- đặt lại mã: hash VÀ bản mã đổi cùng nhau, code_version tăng, phiên cũ bị thu hồi
  r := public.svc_reset_group_code(g_new, encode(sha256('vt-h2b'::bytea), 'hex'), c2);
  assert (r ->> 'codeVersion')::integer = 2, 'code_version không tăng';
  assert not (r::text like '%' || c2 || '%'), 'phản hồi đặt lại mã lộ bản mã';
  assert (select code_cipher from public.access_groups where id = g_new) = c2, 'bản mã không được thay';
  assert (select code_hash from public.access_groups where id = g_new) = encode(sha256('vt-h2b'::bytea), 'hex'), 'hash không được thay';

  -- đặt lại mã KIỂU CŨ (không truyền bản mã) phải XÓA bản mã cũ: không bao giờ để lại bản mã của mã trước
  perform public.svc_reset_group_code(g_new, encode(sha256('vt-h2c'::bytea), 'hex'));
  assert (select code_cipher from public.access_groups where id = g_new) is null, 'bản mã của mã cũ còn sót sau khi đổi mã';

  -- nhóm không tồn tại → P0002
  ok := false;
  begin perform public.svc_get_group_code_cipher('00000000-0000-0000-0000-00000000ffff'); exception when sqlstate 'P0002' then ok := true; end;
  assert ok, 'đọc bản mã nhóm không tồn tại phải báo P0002';
  ok := false;
  begin perform public.svc_reset_group_code('00000000-0000-0000-0000-00000000ffff', h3, c2); exception when sqlstate 'P0002' then ok := true; end;
  assert ok, 'đặt lại mã nhóm không tồn tại phải báo P0002';
end $$;

-- ═════════════ 4. Người thường / admin KHÔNG gọi được hàm đọc bản mã từ trình duyệt ═════════════
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  ok boolean := false;
begin
  begin perform public.svc_get_group_code_cipher((select id from public.access_groups limit 1)); exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin (authenticated) gọi được svc_get_group_code_cipher từ trình duyệt';
  ok := false;
  begin perform code_cipher from public.access_groups; exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin đọc trực tiếp được code_cipher';
end $$;
reset role;

select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}', true);
set local role authenticated;
do $$
declare
  ok boolean := false;
begin
  begin perform public.svc_get_group_code_cipher((select id from public.access_groups limit 1)); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường gọi được svc_get_group_code_cipher';
  ok := false;
  begin perform code_cipher from public.access_groups; exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường đọc được code_cipher';
end $$;
reset role;

set local role anon;
do $$
declare
  ok boolean := false;
begin
  begin perform public.svc_get_group_code_cipher('00000000-0000-0000-0000-00000000ffff'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được svc_get_group_code_cipher';
end $$;
reset role;

rollback;
select 'TẤT CẢ KIỂM TRA BƯỚC 9 ĐẠT' as ket_qua;
