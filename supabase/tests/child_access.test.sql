-- Kiểm thử Bước 5: nhóm truy cập, phiên của trẻ, thu hồi, giới hạn tốc độ, quyền xem truyện, quyền hàm/bảng.
--
-- CÁCH CHẠY (an toàn): SQL Editor của project, SAU KHI đã áp dụng migration 05, 06 VÀ 09 (06 thay hàm giới hạn tốc độ; 09 thêm tham số p_code_cipher
-- cho hai hàm tạo nhóm / đặt lại mã và hàm svc_get_group_code_cipher — kiểm thử riêng của két mã: group_code_vault.test.sql). Toàn bộ trong MỘT transaction và
-- ROLLBACK ở cuối; không có COMMIT. Mọi dữ liệu thử có id/tên cố định (tiền tố "ca-"), không chạm dữ liệu thật.
-- Nếu script dừng giữa chừng vì lỗi, chạy thêm:  rollback;
-- Lưu ý: trong một transaction, now() không đổi nên phần "hết hạn" được thử bằng cách đặt expires_at trong quá khứ.
-- Thử bằng thời gian THẬT (chờ hết thời gian chặn…) và qua Edge Function cần chạy scripts/probe-child-access.mjs.

begin;

-- bucket giới hạn tốc độ cho nguồn thử: 'ip:' + 64 hex (đúng định dạng Edge Function gửi lên)
create function pg_temp.bkt(p text) returns text language sql as $$ select 'ip:' || encode(sha256(p::bytea), 'hex') $$;

-- ───────────── dữ liệu thử ─────────────
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'ca-admin@example.invalid'),
  ('00000000-0000-0000-0000-0000000000c2', 'ca-user@example.invalid');
insert into public.admin_users (user_id) values ('00000000-0000-0000-0000-0000000000c1');

insert into public.stories (id, category, cover_image, status) values
  ('ca-pub',   'animals', '/x', 'published'),
  ('ca-other', 'animals', '/x', 'published'),
  ('ca-draft', 'animals', '/x', 'draft');
insert into public.story_versions (story_id, kind, title, published_at) values
  ('ca-pub',   'draft',     'NHAP của ca-pub',       null),
  ('ca-pub',   'published', 'XUAT BAN của ca-pub',   now()),
  ('ca-other', 'published', 'XUAT BAN của ca-other', now()),
  ('ca-draft', 'draft',     'CHI CO NHAP',           null);
insert into public.story_pages (version_id, page_number)
  select id, 1 from public.story_versions where story_id in ('ca-pub', 'ca-other', 'ca-draft');
insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt)
  select p.id, 0, 'text', case when v.kind = 'draft' then 'NOI DUNG NHAP' else 'NOI DUNG XUAT BAN' end, null, ''
    from public.story_pages p join public.story_versions v on v.id = p.version_id
   where v.story_id in ('ca-pub', 'ca-other', 'ca-draft');
-- ảnh: của bản xuất bản ca-pub / chỉ có trong bản NHÁP ca-pub / của ca-other
insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt)
  select p.id, 1, 'image', null,
         case when v.story_id = 'ca-pub' and v.kind = 'published' then 'uploads/ca-allowed.webp'
              when v.story_id = 'ca-pub' and v.kind = 'draft'     then 'uploads/ca-draft-only.webp'
              else 'uploads/ca-other.webp' end, 'hình'
    from public.story_pages p join public.story_versions v on v.id = p.version_id
   where v.story_id in ('ca-pub', 'ca-other');
insert into public.story_images (path, name, mime_type, size_bytes, width, height) values
  ('uploads/ca-allowed.webp',    'a.webp', 'image/webp', 100, 10, 20),
  ('uploads/ca-draft-only.webp', 'b.webp', 'image/webp', 100, 10, 20),
  ('uploads/ca-other.webp',      'c.webp', 'image/webp', 100, 10, 20),
  ('uploads/ca-unused.webp',     'd.webp', 'image/webp', 100, 10, 20);

-- ═════════════ 1. Quyền hàm và bảng (cấu hình) ═════════════
do $$
declare
  f text;
  t text;
begin
  foreach f in array array[
    'svc_is_admin(uuid)', 'svc_child_session_context(text)', 'svc_create_child_session(text,text,text,integer)',
    'svc_validate_child_session(text)', 'svc_revoke_child_session(text)', 'svc_child_list_stories(text)',
    'svc_child_get_story(text,text)', 'svc_child_authorize_images(text,text[])',
    'svc_create_access_group(text,text,text)', 'svc_reset_group_code(uuid,text,text)', 'svc_get_group_code_cipher(uuid)', 'svc_prune_expired()'] loop
    assert not has_function_privilege('anon', 'public.' || f, 'EXECUTE'), format('anon gọi được %s', f);
    assert not has_function_privilege('authenticated', 'public.' || f, 'EXECUTE'), format('authenticated gọi được %s', f);
    assert has_function_privilege('service_role', 'public.' || f, 'EXECUTE'), format('service_role không gọi được %s', f);
  end loop;

  foreach f in array array[
    'admin_list_access_groups()', 'admin_rename_access_group(uuid,text)', 'admin_set_access_group_status(uuid,text)',
    'admin_revoke_group_sessions(uuid)', 'admin_list_group_sessions(uuid)', 'admin_revoke_child_session(uuid)',
    'admin_delete_access_group(uuid)', 'admin_get_group_stories(uuid)', 'admin_set_group_stories(uuid,text,text[])'] loop
    assert not has_function_privilege('anon', 'public.' || f, 'EXECUTE'), format('anon gọi được %s', f);
    assert has_function_privilege('authenticated', 'public.' || f, 'EXECUTE'), format('authenticated không gọi được %s', f);
  end loop;

  foreach t in array array['access_groups', 'group_stories', 'child_sessions', 'rate_limits'] loop
    assert (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), format('%s chưa bật RLS', t);
    assert not has_table_privilege('anon', 'public.' || t, 'SELECT'), format('anon đọc được %s', t);
    assert not has_table_privilege('authenticated', 'public.' || t, 'SELECT'), format('authenticated đọc được %s', t);
    assert not has_table_privilege('anon', 'public.' || t, 'INSERT') and not has_table_privilege('authenticated', 'public.' || t, 'INSERT'),
           format('có quyền ghi %s', t);
    assert not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t), format('%s có policy (không được có)', t);
  end loop;

  -- danh sách nhóm cho admin KHÔNG chứa hash/mã
  assert pg_get_function_result('public.admin_list_access_groups()'::regprocedure) !~* 'hash|code_hash|pepper',
         'admin_list_access_groups trả cột chứa hash';
end $$;

-- ═════════════ 2. Luồng nhóm / phiên / thu hồi / quyền xem truyện ═════════════
-- Chạy bằng quyền postgres; các hàm admin_* nhận diện admin qua request.jwt.claims (is_admin dùng auth.uid()).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);

do $$
declare
  hash_a  text := encode(sha256('ma-nhom-a'::bytea), 'hex');
  hash_b  text := encode(sha256('ma-nhom-b'::bytea), 'hex');
  hash_a2 text := encode(sha256('ma-nhom-a-moi'::bytea), 'hex');
  tok_a1  text := encode(sha256('token-a1'::bytea), 'hex');
  tok_a2  text := encode(sha256('token-a2'::bytea), 'hex');
  tok_a3  text := encode(sha256('token-a3'::bytea), 'hex');
  tok_b1  text := encode(sha256('token-b1'::bytea), 'hex');
  tok_b2  text := encode(sha256('token-b2'::bytea), 'hex');
  tok_b3  text := encode(sha256('token-b3'::bytea), 'hex');
  tok_b4  text := encode(sha256('token-b4'::bytea), 'hex');
  tok_b5  text := encode(sha256('token-b5'::bytea), 'hex');
  ga uuid;
  gb uuid;
  r  jsonb;
  n  integer;
begin
  ga := (public.svc_create_access_group('ca-Nhóm A', hash_a) ->> 'id')::uuid;
  gb := (public.svc_create_access_group('ca-Nhóm B', hash_b) ->> 'id')::uuid;
  assert (select code_hash from public.access_groups where id = ga) = hash_a, 'hash không được lưu đúng';
  assert not exists (select 1 from public.access_groups where code_hash = 'ma-nhom-a'), 'mã gốc bị lưu';

  begin
    perform public.svc_create_access_group('  CA-NHÓM A ', encode(sha256('khac'::bytea), 'hex'));
    assert false, 'tạo được nhóm trùng tên';
  exception when unique_violation then null;
  end;

  -- ── mã sai / đúng ──
  r := public.svc_create_child_session(encode(sha256('sai'::bytea), 'hex'), tok_a1, pg_temp.bkt('ip-ca-1'), 3600);
  assert (r ->> 'ok')::boolean = false and r ->> 'reason' = 'invalid_code', 'mã sai phải bị từ chối';
  assert (public.svc_create_child_session(hash_a, tok_a1, pg_temp.bkt('ip-ca-2'), 3600) ->> 'ok')::boolean, 'mã đúng phải tạo được phiên';
  perform public.svc_create_child_session(hash_a, tok_a2, pg_temp.bkt('ip-ca-2'), 3600);
  perform public.svc_create_child_session(hash_b, tok_b1, pg_temp.bkt('ip-ca-3'), 3600);
  perform public.svc_create_child_session(hash_b, tok_b2, pg_temp.bkt('ip-ca-3'), 3600);
  assert (select count(*) from public.child_sessions where group_id = ga) = 2, 'số phiên nhóm A sai';
  assert not exists (select 1 from public.child_sessions where token_hash in ('token-a1', 'token-b1')), 'token gốc bị lưu';

  -- ── phiên hợp lệ / lạ / hết hạn / thu hồi ──
  assert (public.svc_validate_child_session(tok_a1) ->> 'valid')::boolean, 'phiên hợp lệ bị từ chối';
  assert not (public.svc_validate_child_session(encode(sha256('khong-co'::bytea), 'hex')) ->> 'valid')::boolean, 'token lạ được chấp nhận';
  update public.child_sessions set expires_at = now() - interval '1 second', created_at = now() - interval '2 hours' where token_hash = tok_a2;
  assert not (public.svc_validate_child_session(tok_a2) ->> 'valid')::boolean, 'phiên hết hạn vẫn dùng được';
  perform public.svc_revoke_child_session(tok_b1);
  assert not (public.svc_validate_child_session(tok_b1) ->> 'valid')::boolean, 'phiên đã thu hồi vẫn dùng được';
  assert (public.svc_validate_child_session(tok_b2) ->> 'valid')::boolean, 'thu hồi một phiên làm hỏng phiên khác';

  -- ── ĐẶT LẠI MÃ nhóm A: phiên cũ A hết hiệu lực, nhóm B vẫn chạy ──
  r := public.svc_reset_group_code(ga, hash_a2);
  assert (r ->> 'codeVersion')::integer = 2, 'code_version không tăng';
  assert not (public.svc_validate_child_session(tok_a1) ->> 'valid')::boolean, 'phiên cũ nhóm A còn dùng được sau đặt lại mã';
  assert (public.svc_validate_child_session(tok_b2) ->> 'valid')::boolean, 'đặt lại mã nhóm A làm hỏng phiên nhóm B';
  assert not (public.svc_create_child_session(hash_a, tok_a3, pg_temp.bkt('ip-ca-4'), 3600) ->> 'ok')::boolean, 'mã CŨ vẫn tạo được phiên';
  assert (public.svc_create_child_session(hash_a2, tok_a3, pg_temp.bkt('ip-ca-4'), 3600) ->> 'ok')::boolean, 'mã mới không tạo được phiên';
  update public.child_sessions set revoked_at = null where token_hash = tok_a1; -- cố "hồi sinh": code_version lệch vẫn chặn
  assert not (public.svc_validate_child_session(tok_a1) ->> 'valid')::boolean, 'code_version lệch mà phiên vẫn dùng được';

  -- ── KHÓA nhóm B: mọi phiên bị từ chối, không tạo phiên mới; mở khóa KHÔNG khôi phục phiên cũ ──
  n := public.admin_set_access_group_status(gb, 'disabled');
  assert n >= 1, 'khóa nhóm không thu hồi phiên';
  assert not (public.svc_validate_child_session(tok_b2) ->> 'valid')::boolean, 'phiên của nhóm bị khóa vẫn dùng được';
  r := public.svc_create_child_session(hash_b, tok_b3, pg_temp.bkt('ip-ca-5'), 3600);
  assert (r ->> 'ok')::boolean = false and r ->> 'reason' = 'invalid_code', 'nhóm bị khóa phải trả CÙNG lý do với mã sai';
  perform public.admin_set_access_group_status(gb, 'active');
  assert not (public.svc_validate_child_session(tok_b2) ->> 'valid')::boolean, 'mở khóa đã khôi phục phiên cũ';
  assert (public.svc_create_child_session(hash_b, tok_b3, pg_temp.bkt('ip-ca-5'), 3600) ->> 'ok')::boolean, 'sau mở khóa phải tạo được phiên mới';

  -- ── số phiên hoạt động chính xác, thu hồi theo nhóm / từng phiên ──
  assert (select active_sessions from public.admin_list_access_groups() where id = gb) = 1, 'active_sessions sai';
  assert (select count(*) from public.admin_list_group_sessions(gb)) = 1, 'danh sách phiên sai';
  assert public.admin_revoke_child_session((select s.id from public.child_sessions s where s.token_hash = tok_b3)), 'không thu hồi được phiên lẻ';
  assert not (public.svc_validate_child_session(tok_b3) ->> 'valid')::boolean, 'phiên lẻ đã thu hồi vẫn dùng được';
  perform public.svc_create_child_session(hash_b, tok_b5, pg_temp.bkt('ip-ca-6'), 3600);
  assert public.admin_revoke_group_sessions(gb) >= 1, 'không thu hồi được phiên của nhóm';
  assert not (public.svc_validate_child_session(tok_b5) ->> 'valid')::boolean, 'phiên nhóm đã thu hồi vẫn dùng được';

  -- ── QUYỀN XEM TRUYỆN: chỉ bản ĐÃ XUẤT BẢN ──
  perform public.svc_create_child_session(hash_b, tok_b4, pg_temp.bkt('ip-ca-7'), 3600);
  r := public.svc_child_list_stories(tok_b4);
  assert (r ->> 'valid')::boolean, 'phiên hợp lệ không liệt kê được truyện';
  assert exists (select 1 from jsonb_array_elements(r -> 'stories') e where e ->> 'id' = 'ca-pub' and e ->> 'title' = 'XUAT BAN của ca-pub'), 'thiếu truyện đã xuất bản / sai tiêu đề';
  assert not exists (select 1 from jsonb_array_elements(r -> 'stories') e where e ->> 'id' = 'ca-draft'), 'LỘ truyện chưa xuất bản';
  assert not (public.svc_child_list_stories(encode(sha256('khong-co'::bytea), 'hex')) ->> 'valid')::boolean, 'phiên lạ liệt kê được truyện';

  r := public.svc_child_get_story(tok_b4, 'ca-pub');
  assert r -> 'story' ->> 'title' = 'XUAT BAN của ca-pub', 'tiêu đề không phải bản xuất bản';
  assert r::text like '%NOI DUNG XUAT BAN%' and r::text not like '%NOI DUNG NHAP%' and r::text not like '%NHAP của ca-pub%', 'LỘ nội dung bản nháp';
  assert (public.svc_child_get_story(tok_b4, 'ca-draft') -> 'story') = 'null'::jsonb, 'đọc được truyện chưa xuất bản';
  assert (public.svc_child_get_story(tok_b4, 'khong-ton-tai') -> 'story') = 'null'::jsonb, 'truyện không tồn tại phải trả null';
  assert not (public.svc_child_get_story(encode(sha256('khong-co'::bytea), 'hex'), 'ca-pub') ->> 'valid')::boolean, 'phiên lạ đọc được truyện';

  -- nhóm "chọn từng truyện"
  perform public.admin_set_group_stories(gb, 'selected', array['ca-pub', 'ca-draft', 'khong-ton-tai']);
  assert (select count(*) from public.group_stories where group_id = gb) = 2, 'chỉ truyện tồn tại mới được gán';
  r := public.svc_child_list_stories(tok_b4);
  assert exists (select 1 from jsonb_array_elements(r -> 'stories') e where e ->> 'id' = 'ca-pub'), 'thiếu truyện được chọn';
  assert not exists (select 1 from jsonb_array_elements(r -> 'stories') e where e ->> 'id' = 'ca-other'), 'LỘ truyện không được chọn';
  assert not exists (select 1 from jsonb_array_elements(r -> 'stories') e where e ->> 'id' = 'ca-draft'), 'LỘ truyện chưa xuất bản dù được gán';
  assert (public.svc_child_get_story(tok_b4, 'ca-other') -> 'story') = 'null'::jsonb, 'đọc được truyện không được phép';

  -- ── ẢNH: chỉ ảnh thuộc bản xuất bản của truyện được phép ──
  r := public.svc_child_authorize_images(tok_b4, array['uploads/ca-allowed.webp', 'uploads/ca-draft-only.webp', 'uploads/ca-other.webp', 'uploads/ca-unused.webp']);
  assert jsonb_array_length(r -> 'images') = 1 and r -> 'images' -> 0 ->> 'path' = 'uploads/ca-allowed.webp', 'chỉ được cấp ảnh của bản xuất bản + truyện được phép';
  perform public.admin_set_group_stories(gb, 'all', null);
  assert (select count(*) from public.group_stories where group_id = gb) = 0, 'đổi sang all phải xóa danh sách chọn';
  r := public.svc_child_authorize_images(tok_b4, array['uploads/ca-allowed.webp', 'uploads/ca-draft-only.webp', 'uploads/ca-other.webp', 'uploads/ca-unused.webp']);
  assert jsonb_array_length(r -> 'images') = 2, 'với "all" phải cấp ảnh của MỌI truyện đã xuất bản (và không cấp ảnh nháp/không dùng)';
  assert not (public.svc_child_authorize_images(encode(sha256('khong-co'::bytea), 'hex'), array['uploads/ca-allowed.webp']) ->> 'valid')::boolean, 'phiên lạ được cấp ảnh';

  -- ── XÓA nhóm: phiên/gán truyện bị xóa theo; truyện và nhóm khác còn nguyên ──
  perform public.admin_set_group_stories(ga, 'selected', array['ca-pub']);
  perform public.admin_delete_access_group(ga);
  assert not exists (select 1 from public.child_sessions where group_id = ga), 'phiên của nhóm đã xóa còn sót';
  assert not exists (select 1 from public.group_stories where group_id = ga), 'quan hệ truyện của nhóm đã xóa còn sót';
  assert (select count(*) from public.stories where id in ('ca-pub', 'ca-other', 'ca-draft')) = 3, 'xóa nhóm làm mất truyện';
  assert exists (select 1 from public.access_groups where id = gb), 'xóa nhóm A làm mất nhóm B';
  assert (public.svc_validate_child_session(tok_b4) ->> 'valid')::boolean, 'xóa nhóm A làm hỏng phiên nhóm B';
  assert not (public.svc_validate_child_session(tok_a3) ->> 'valid')::boolean, 'phiên của nhóm đã xóa còn dùng được';

  -- ── GIỚI HẠN TỐC ĐỘ ──
  for n in 1..8 loop
    r := public.svc_create_child_session(encode(sha256(('sai-' || n)::bytea), 'hex'), encode(sha256(('tk-' || n)::bytea), 'hex'), pg_temp.bkt('ip-ca-rl'), 3600);
    assert r ->> 'reason' = 'invalid_code', format('lần sai %s phải là invalid_code', n);
  end loop;
  r := public.svc_create_child_session(hash_b, encode(sha256('tk-rl'::bytea), 'hex'), pg_temp.bkt('ip-ca-rl'), 3600);
  assert (r ->> 'ok')::boolean = false and r ->> 'reason' = 'rate_limited', 'sau 8 lần sai phải bị chặn, KỂ CẢ khi dùng mã đúng';
  assert (r ->> 'retry_after')::integer between 1 and 3600, 'retry_after không hợp lý';
  assert (public.svc_create_child_session(hash_b, encode(sha256('tk-rl2'::bytea), 'hex'), pg_temp.bkt('ip-ca-khac'), 3600) ->> 'ok')::boolean, 'chặn một nguồn làm hỏng nguồn khác';

  -- mã đúng xen kẽ KHÔNG được làm mới hạn mức
  for n in 1..7 loop
    perform public.svc_create_child_session(encode(sha256(('sai2-' || n)::bytea), 'hex'), encode(sha256(('tk2-' || n)::bytea), 'hex'), pg_temp.bkt('ip-ca-rl2'), 3600);
  end loop;
  assert (public.svc_create_child_session(hash_b, encode(sha256('tk-xen-ke'::bytea), 'hex'), pg_temp.bkt('ip-ca-rl2'), 3600) ->> 'ok')::boolean, 'mã đúng trước ngưỡng phải vào được';
  perform public.svc_create_child_session(encode(sha256('sai2-8'::bytea), 'hex'), encode(sha256('tk2-8'::bytea), 'hex'), pg_temp.bkt('ip-ca-rl2'), 3600);
  assert public.svc_create_child_session(hash_b, encode(sha256('tk-xen-ke2'::bytea), 'hex'), pg_temp.bkt('ip-ca-rl2'), 3600) ->> 'reason' = 'rate_limited',
         'mã đúng xen kẽ đã làm mới hạn mức thử sai';

  -- tham số sai bị từ chối rõ ràng
  begin
    perform public.svc_create_child_session('khong-phai-hex', 'x', 'ip', 3600);
    assert false, 'chấp nhận hash sai định dạng';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- ═════════════ 2b. Giới hạn tốc độ (thiết kế mới, migration 06) ═════════════
do $$
declare
  hash_g text := encode(sha256('ma-nhom-g'::bytea), 'hex');
  wrong  text;
  b      text;
  r      jsonb;
  n      integer;
  before_ok integer;
begin
  perform public.svc_create_access_group('ca-Nhóm G', hash_g);

  -- (a) bucket không hợp lệ bị từ chối rõ ràng: không có đường "nguồn tùy ý" hay "unknown"
  foreach b in array array['', 'unknown', 'ip-chua-bam', 'ip:abc', 'IP:' || repeat('a', 64), 'ip:' || repeat('g', 64), 'ip:' || repeat('a', 65), 'global ', 'GLOBAL'] loop
    begin
      perform public.svc_create_child_session(hash_g, encode(sha256('tk-bad'::bytea), 'hex'), b, 3600);
      assert false, format('chấp nhận bucket không hợp lệ %L', b);
    exception when invalid_parameter_value then null;
    end;
  end loop;
  begin
    perform public.svc_create_child_session(hash_g, encode(sha256('tk-bad'::bytea), 'hex'), null, 3600);
    assert false, 'chấp nhận bucket NULL';
  exception when invalid_parameter_value then null;
  end;

  -- (b) KHÔNG insert dòng thừa: thất bại chỉ tạo dòng 'fail:'; thành công chỉ tạo dòng 'ok:'
  b := pg_temp.bkt('ip-ca-b1');
  perform public.svc_create_child_session(encode(sha256('sai-b1'::bytea), 'hex'), encode(sha256('tk-b1'::bytea), 'hex'), b, 3600);
  assert exists (select 1 from public.rate_limits where key = 'fail:' || b), 'thất bại không tạo dòng fail:';
  assert not exists (select 1 from public.rate_limits where key = 'ok:' || b), 'thất bại tạo dòng ok: không cần thiết';
  b := pg_temp.bkt('ip-ca-b2');
  assert (public.svc_create_child_session(hash_g, encode(sha256('tk-b2'::bytea), 'hex'), b, 3600) ->> 'ok')::boolean, 'mã đúng phải vào được';
  assert exists (select 1 from public.rate_limits where key = 'ok:' || b), 'thành công không tạo dòng ok:';
  assert not exists (select 1 from public.rate_limits where key = 'fail:' || b), 'thành công tạo dòng fail: không cần thiết';
  -- mỗi bucket được tuần tự hóa bằng advisory lock theo giao dịch (nền tảng cho "đồng thời không vượt hạn mức")
  -- (khóa advisory 64-bit hiển thị trong pg_locks dưới dạng classid:objid = 32 bit cao : 32 bit thấp)
  assert exists (select 1 from pg_locks
                  where locktype = 'advisory' and pid = pg_backend_pid()
                    and ((classid::bigint << 32) | objid::bigint) = hashtextextended('icankid:rl:' || b, 0)),
         'không thấy advisory lock của ĐÚNG bucket này';

  -- (c) bucket 'global' (không có IP đáng tin): hạn mức 100 lần sai; vượt thì chặn KỂ CẢ mã đúng; bucket ip độc lập
  for n in 1..99 loop
    r := public.svc_create_child_session(encode(sha256(('g-sai-' || n)::bytea), 'hex'), encode(sha256(('g-tk-' || n)::bytea), 'hex'), 'global', 3600);
    assert r ->> 'reason' = 'invalid_code', format('global: lần sai %s phải là invalid_code', n);
  end loop;
  assert (public.svc_create_child_session(hash_g, encode(sha256('g-tk-ok'::bytea), 'hex'), 'global', 3600) ->> 'ok')::boolean,
         'global: 99 lần sai chưa đủ ngưỡng, mã đúng phải vào được (không khóa nhầm người dùng sớm)';
  r := public.svc_create_child_session(encode(sha256('g-sai-100'::bytea), 'hex'), encode(sha256('g-tk-100'::bytea), 'hex'), 'global', 3600);
  assert r ->> 'reason' = 'invalid_code', 'global: lần sai thứ 100 trả invalid_code (và kích hoạt chặn)';
  r := public.svc_create_child_session(hash_g, encode(sha256('g-tk-blocked'::bytea), 'hex'), 'global', 3600);
  assert r ->> 'reason' = 'rate_limited' and (r ->> 'ok')::boolean = false, 'global: sau 100 lần sai phải bị chặn, KỂ CẢ khi dùng mã đúng';
  assert (r ->> 'retry_after')::integer between 1 and 600, 'global: retry_after phải ≤ 10 phút';
  assert (public.svc_create_child_session(hash_g, encode(sha256('g-tk-ip'::bytea), 'hex'), pg_temp.bkt('ip-ca-g1'), 3600) ->> 'ok')::boolean,
         'bucket global bị chặn làm hỏng bucket ip';

  -- (d) trần thời gian chặn: global ≤ 10 phút, ip ≤ 60 phút, dù "tiền án" rất nhiều
  update public.rate_limits set blocked_until = null, counter = 99, strikes = 12 where key = 'fail:global';
  perform public.svc_create_child_session(encode(sha256('g-sai-cap'::bytea), 'hex'), encode(sha256('g-tk-cap'::bytea), 'hex'), 'global', 3600);
  r := public.svc_create_child_session(hash_g, encode(sha256('g-tk-cap2'::bytea), 'hex'), 'global', 3600);
  assert (r ->> 'retry_after')::integer = 600, format('global: trần chặn phải là 600 giây, thực tế %s', r ->> 'retry_after');
  b := pg_temp.bkt('ip-ca-cap');
  for n in 1..8 loop
    perform public.svc_create_child_session(encode(sha256(('cap-sai-' || n)::bytea), 'hex'), encode(sha256(('cap-tk-' || n)::bytea), 'hex'), b, 3600);
  end loop;
  update public.rate_limits set blocked_until = null, counter = 7, strikes = 12 where key = 'fail:' || b;
  perform public.svc_create_child_session(encode(sha256('cap-sai-x'::bytea), 'hex'), encode(sha256('cap-tk-x'::bytea), 'hex'), b, 3600);
  r := public.svc_create_child_session(hash_g, encode(sha256('cap-tk-y'::bytea), 'hex'), b, 3600);
  assert (r ->> 'retry_after')::integer = 3600, format('ip: trần chặn phải là 3600 giây, thực tế %s', r ->> 'retry_after');

  -- (e) giới hạn số phiên mới: 60/giờ cho mỗi bucket ip (chỉ tính phiên thành công)
  b := pg_temp.bkt('ip-ca-sess');
  for n in 1..60 loop
    assert (public.svc_create_child_session(hash_g, encode(sha256(('sess-' || n)::bytea), 'hex'), b, 3600) ->> 'ok')::boolean, format('phiên %s phải tạo được', n);
  end loop;
  r := public.svc_create_child_session(hash_g, encode(sha256('sess-61'::bytea), 'hex'), b, 3600);
  assert r ->> 'reason' = 'rate_limited', 'phiên thứ 61 trong 1 giờ phải bị giới hạn';
  assert not exists (select 1 from public.rate_limits where key = 'fail:' || b), 'tạo phiên thành công không được ghi bộ đếm sai';

  -- (f) DỌN DẸP: chỉ xóa dòng đã hết ý nghĩa; giữ dòng còn hiệu lực
  insert into public.rate_limits (key, window_start, counter, strikes, blocked_until, updated_at) values
    ('fail:ca-p-expired',      now() - interval '20 minutes', 3, 0, null,                         now() - interval '20 minutes'),
    ('fail:ca-p-active',       now() - interval '5 minutes',  3, 0, null,                         now() - interval '5 minutes'),
    ('fail:ca-p-strikes',      now() - interval '20 minutes', 0, 2, null,                         now() - interval '1 hour'),
    ('fail:ca-p-strikes-old',  now() - interval '30 hours',   0, 2, null,                         now() - interval '25 hours'),
    ('fail:ca-p-blocked',      now() - interval '30 hours',   0, 3, now() + interval '10 minutes', now() - interval '30 hours'),
    ('ok:ca-p-recent',         now() - interval '30 minutes', 5, 0, null,                         now() - interval '30 minutes'),
    ('ok:ca-p-old',            now() - interval '2 hours',    5, 0, null,                         now() - interval '2 hours');
  insert into public.child_sessions (group_id, token_hash, code_version, created_at, expires_at, revoked_at, revoked_reason)
    select g.id, encode(sha256('p-old'::bytea), 'hex'), 1, now() - interval '10 days', now() - interval '8 days', null, null from public.access_groups g where g.name = 'ca-Nhóm G'
    union all
    select g.id, encode(sha256('p-revoked-old'::bytea), 'hex'), 1, now() - interval '10 days', now() + interval '1 day', now() - interval '8 days', 'admin' from public.access_groups g where g.name = 'ca-Nhóm G'
    union all
    select g.id, encode(sha256('p-recent'::bytea), 'hex'), 1, now() - interval '1 day', now() + interval '1 day', null, null from public.access_groups g where g.name = 'ca-Nhóm G';
  r := public.svc_prune_expired();
  assert (r ->> 'skipped')::boolean = false, 'dọn dẹp bị bỏ qua dù không có ai khác';
  assert not exists (select 1 from public.rate_limits where key in ('fail:ca-p-expired', 'fail:ca-p-strikes-old', 'ok:ca-p-old')), 'dòng hết ý nghĩa chưa được xóa';
  assert (select count(*) from public.rate_limits where key in ('fail:ca-p-active', 'fail:ca-p-strikes', 'fail:ca-p-blocked', 'ok:ca-p-recent')) = 4,
         'dọn dẹp xóa nhầm dòng còn hiệu lực (đang chặn / còn tiền án / còn trong cửa sổ)';
  assert not exists (select 1 from public.child_sessions where token_hash in (encode(sha256('p-old'::bytea), 'hex'), encode(sha256('p-revoked-old'::bytea), 'hex'))), 'phiên cũ chưa được dọn';
  assert exists (select 1 from public.child_sessions where token_hash = encode(sha256('p-recent'::bytea), 'hex')), 'dọn dẹp xóa nhầm phiên còn mới';

  -- (g) dọn dẹp có GIỚI HẠN mỗi lần (500 dòng), không quét cả bảng một lúc
  insert into public.rate_limits (key, window_start, counter, strikes, updated_at)
    select 'fail:ca-bulk-' || i, now() - interval '3 days', 1, 0, now() - interval '3 days' from generate_series(1, 1200) i;
  r := public.svc_prune_expired();
  assert (r ->> 'rate_limits')::integer = 500, format('mỗi lần dọn tối đa 500 dòng, thực tế %s', r ->> 'rate_limits');
  assert (select count(*) from public.rate_limits where key like 'fail:ca-bulk-%') = 700, 'số dòng còn lại sau lần dọn đầu không đúng';
  perform public.svc_prune_expired();
  perform public.svc_prune_expired();
  assert (select count(*) from public.rate_limits where key like 'fail:ca-bulk-%') = 0, 'dọn dần không hết các dòng hết hạn';

  -- (h) kẻ CHỈ gửi mã sai (không bao giờ thành công) vẫn kích hoạt dọn dẹp: bảng không phình mãi
  --     (xác suất dọn 5% mỗi request; 400 request ⇒ xác suất không lần nào ≈ 1,2e-9)
  insert into public.rate_limits (key, window_start, counter, strikes, updated_at)
    select 'fail:ca-flood-' || i, now() - interval '3 days', 1, 0, now() - interval '3 days' from generate_series(1, 800) i;
  select count(*) into before_ok from public.rate_limits where key like 'ok:%';
  for n in 1..400 loop
    perform public.svc_create_child_session(encode(sha256(('flood-sai-' || n)::bytea), 'hex'), encode(sha256(('flood-tk-' || n)::bytea), 'hex'),
                                            pg_temp.bkt('ip-ca-flood-' || n), 3600);
  end loop;
  assert (select count(*) from public.rate_limits where key like 'fail:ca-flood-%') < 800, 'chỉ gửi mã sai mà không kích hoạt dọn dẹp';
  assert (select count(*) from public.rate_limits where key like 'ok:%') = before_ok, 'request thất bại tạo thêm dòng ok:';
end $$;

-- ═════════════ 3. Vai trò: anon / người dùng thường / admin / service_role ═════════════
set local role anon;
do $$
declare
  t  text;
  ok boolean;
begin
  foreach t in array array['access_groups', 'group_stories', 'child_sessions', 'rate_limits'] loop
    ok := false;
    begin execute format('select count(*) from public.%I', t); exception when insufficient_privilege then ok := true; end;
    assert ok, format('anon đọc được %s', t);
  end loop;
  ok := false;
  begin perform public.svc_validate_child_session(repeat('a', 64)); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được svc_validate_child_session';
  ok := false;
  begin perform public.svc_create_child_session(repeat('a', 64), repeat('b', 64), 'ip', 3600); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được svc_create_child_session (không qua Edge Function)';
  ok := false;
  begin perform public.admin_list_access_groups(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'anon gọi được admin_list_access_groups';
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}', true);
do $$
declare
  t  text;
  ok boolean;
begin
  foreach t in array array['access_groups', 'group_stories', 'child_sessions', 'rate_limits'] loop
    ok := false;
    begin execute format('select count(*) from public.%I', t); exception when insufficient_privilege then ok := true; end;
    assert ok, format('người dùng thường đọc được %s', t);
  end loop;
  ok := false;
  begin perform public.admin_list_access_groups(); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường gọi được admin_list_access_groups';
  ok := false;
  begin perform public.admin_delete_access_group(gen_random_uuid()); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường xóa được nhóm';
  ok := false;
  begin perform public.admin_set_access_group_status(gen_random_uuid(), 'disabled'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường khóa được nhóm';
  ok := false;
  begin perform public.svc_validate_child_session(repeat('a', 64)); exception when insufficient_privilege then ok := true; end;
  assert ok, 'người dùng thường gọi được hàm svc_*';
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}', true);
do $$
declare
  ok boolean;
begin
  assert (select count(*) from public.admin_list_access_groups()) >= 1, 'admin không liệt kê được nhóm';
  -- ngay cả admin cũng KHÔNG đọc trực tiếp được bảng (hash và phiên không bao giờ ra trình duyệt)
  ok := false;
  begin perform count(*) from public.access_groups; exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin đọc trực tiếp được access_groups (lộ hash)';
  ok := false;
  begin perform count(*) from public.child_sessions; exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin đọc trực tiếp được child_sessions';
  ok := false;
  begin perform public.svc_validate_child_session(repeat('a', 64)); exception when insufficient_privilege then ok := true; end;
  assert ok, 'admin gọi được hàm svc_* từ trình duyệt';
end $$;
reset role;

set local role service_role;
do $$
begin
  assert (public.svc_validate_child_session(repeat('a', 64)) ->> 'valid')::boolean = false, 'service_role không gọi được hàm svc_*';
  assert (select count(*) from public.access_groups) >= 1, 'service_role không đọc được bảng';
end $$;
reset role;

rollback;
select 'TẤT CẢ KIỂM TRA BƯỚC 5 ĐẠT' as ket_qua;
