-- Kho truyện ICANKid – Bước 5: mã truy cập nhóm cho trẻ em và phiên truy cập.
--
-- MIGRATION MỚI: không sửa các migration 01–04 đã triển khai. Có thể áp dụng độc lập sau 04.
--
-- Mô hình bảo mật:
--  * Trẻ/phụ huynh KHÔNG có tài khoản Supabase Auth. Họ nhập một mã nhóm; Edge Function (giữ "pepper" bí mật) băm mã
--    rồi gọi các hàm svc_* bên dưới bằng service_role. Pepper KHÔNG bao giờ nằm trong database hay frontend.
--  * Các bảng mới KHÔNG cấp quyền gì cho anon/authenticated và không có policy nào: ngay cả hash của mã cũng không
--    đọc được từ trình duyệt. Admin quản lý qua các hàm admin_* (SECURITY DEFINER, tự kiểm tra is_admin()).
--  * Mọi hàm svc_* chỉ service_role mới được EXECUTE. Dữ liệu cho trẻ chỉ đi ra qua các hàm này, sau khi kiểm tra
--    phiên (chưa thu hồi, chưa hết hạn, code_version khớp, nhóm đang active) NGAY TRONG DATABASE.
--  * Giới hạn số lần thử mã nằm ở database (bền vững, đúng khi có nhiều instance), không ở bộ nhớ của Edge Function.

-- ───────────── bảng ─────────────
create table public.access_groups (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 100),
  -- HMAC-SHA256(pepper, mã chuẩn hóa) dạng hex 64 ký tự. Không bao giờ lưu mã gốc.
  code_hash       text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  status          text not null default 'active' check (status in ('active', 'disabled')),
  -- tăng mỗi lần đặt lại mã; phiên mang code_version cũ không còn dùng được
  code_version    integer not null default 1 check (code_version >= 1),
  -- 'all' = mọi truyện ĐÃ XUẤT BẢN; 'selected' = chỉ các truyện trong group_stories
  story_access    text not null default 'all' check (story_access in ('all', 'selected')),
  code_updated_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint access_groups_code_hash_key unique (code_hash)
);
create unique index access_groups_name_key on public.access_groups (lower(btrim(name)));

create table public.group_stories (
  group_id   uuid not null references public.access_groups (id) on delete cascade,
  story_id   text not null references public.stories (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (group_id, story_id)
);
create index group_stories_story_idx on public.group_stories (story_id);

create table public.child_sessions (
  id             uuid primary key default gen_random_uuid(),
  group_id       uuid not null references public.access_groups (id) on delete cascade,
  -- HMAC-SHA256(pepper, token) dạng hex; token gốc chỉ trả về MỘT lần khi tạo phiên
  token_hash     text not null check (token_hash ~ '^[0-9a-f]{64}$'),
  code_version   integer not null,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  last_seen_at   timestamptz not null default now(),
  revoked_at     timestamptz,
  revoked_reason text check (revoked_reason in ('logout', 'code_reset', 'group_disabled', 'admin')),
  constraint child_sessions_token_hash_key unique (token_hash),
  constraint child_sessions_expiry_after_creation check (expires_at > created_at)
);
create index child_sessions_group_active_idx on public.child_sessions (group_id) where revoked_at is null;
create index child_sessions_expires_idx on public.child_sessions (expires_at);

-- Bộ đếm giới hạn tốc độ. key = 'fail:<hash nguồn>' hoặc 'ok:<hash nguồn>'; nguồn đã được băm, không lưu IP thật.
create table public.rate_limits (
  key           text primary key check (length(key) <= 200),
  window_start  timestamptz not null default now(),
  counter       integer not null default 0,
  strikes       integer not null default 0,
  blocked_until timestamptz,
  updated_at    timestamptz not null default now()
);

create trigger access_groups_set_updated_at before update on public.access_groups
  for each row execute function public.set_updated_at();

-- ───────────── RLS + quyền: mặc định TỪ CHỐI, không policy ─────────────
alter table public.access_groups enable row level security;
alter table public.group_stories enable row level security;
alter table public.child_sessions enable row level security;
alter table public.rate_limits    enable row level security;

revoke all on public.access_groups, public.group_stories, public.child_sessions, public.rate_limits
  from public, anon, authenticated;
-- (service_role bỏ qua RLS và giữ quyền mặc định; chỉ Edge Function dùng khóa đó)

-- ═════════════════════════ HÀM DÀNH CHO EDGE FUNCTION (service_role) ═════════════════════════

-- Người dùng này có phải admin không? (Edge Function xác thực JWT rồi hỏi hàm này.)
create or replace function public.svc_is_admin(p_user_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select exists (select 1 from public.admin_users where user_id = p_user_id);
$$;

-- Ngữ cảnh của một phiên HỢP LỆ (không có dòng nào nếu phiên sai/hết hạn/bị thu hồi/nhóm bị khóa/mã đã đổi).
create or replace function public.svc_child_session_context(p_token_hash text)
returns table (session_id uuid, group_id uuid, story_access text, expires_at timestamptz)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select s.id, s.group_id, g.story_access, s.expires_at
  from public.child_sessions s
  join public.access_groups g on g.id = s.group_id
  where s.token_hash = p_token_hash
    and s.revoked_at is null
    and s.expires_at > now()
    and s.code_version = g.code_version
    and g.status = 'active';
$$;

-- Tạo phiên bằng mã. Mọi lần thất bại trả về CÙNG một lý do 'invalid_code' (mã sai / nhóm bị khóa / không tồn tại)
-- để không lộ nhóm nào tồn tại. Khi nguồn đang bị chặn, trả 'rate_limited' MÀ KHÔNG kiểm tra mã (không thành "oracle").
create or replace function public.svc_create_child_session(
  p_code_hash   text,
  p_token_hash  text,
  p_ip_hash     text,
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  c_max_failures constant integer  := 8;                      -- số lần sai tối đa mỗi cửa sổ
  c_window       constant interval := interval '15 minutes';
  c_max_sessions constant integer  := 60;                     -- số phiên mới tối đa mỗi giờ cho mỗi nguồn
  v_key_fail     text := 'fail:' || p_ip_hash;
  v_key_ok       text := 'ok:'   || p_ip_hash;
  -- bộ đếm thất bại của nguồn này
  f_window       timestamptz;
  f_counter      integer;
  f_strikes      integer;
  f_blocked      timestamptz;
  f_updated      timestamptz;
  -- bộ đếm phiên mới của nguồn này
  o_window       timestamptz;
  o_counter      integer;
  v_group_id     uuid;
  v_group_ver    integer;
  v_expires      timestamptz;
begin
  if p_code_hash !~ '^[0-9a-f]{64}$' or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_ip_hash is null or length(p_ip_hash) not between 1 and 100
     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 2592000 then
    raise exception 'Tham số không hợp lệ.' using errcode = '22023';
  end if;

  -- khóa hàng đếm của nguồn này (tạo nếu chưa có); luôn khóa theo thứ tự fail → ok để tránh deadlock
  insert into public.rate_limits (key) values (v_key_fail), (v_key_ok) on conflict (key) do nothing;
  select window_start, counter, strikes, blocked_until, updated_at
    into f_window, f_counter, f_strikes, f_blocked, f_updated
    from public.rate_limits where key = v_key_fail for update;

  -- đang bị chặn: trả lời NGAY, không kiểm tra mã (không thành "oracle" để dò mã)
  if f_blocked is not null and f_blocked > now() then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited',
                              'retry_after', ceil(extract(epoch from (f_blocked - now())))::integer);
  end if;

  if now() - f_window > c_window then
    f_counter := 0;
    f_window := now();
  end if;
  if now() - f_updated > interval '24 hours' then
    f_strikes := 0; -- im lặng đủ lâu thì xóa "tiền án"
  end if;

  select id, code_version into v_group_id, v_group_ver
    from public.access_groups where code_hash = p_code_hash and status = 'active';

  if found then
    -- giới hạn số phiên mới (chống làm đầy bảng phiên)
    select window_start, counter into o_window, o_counter from public.rate_limits where key = v_key_ok for update;
    if now() - o_window > interval '1 hour' then
      o_counter := 0;
      o_window := now();
    end if;
    if o_counter >= c_max_sessions then
      update public.rate_limits set window_start = o_window, counter = o_counter, updated_at = now() where key = v_key_ok;
      return jsonb_build_object('ok', false, 'reason', 'rate_limited',
                                'retry_after', greatest(60, ceil(extract(epoch from (o_window + interval '1 hour' - now())))::integer));
    end if;
    update public.rate_limits set window_start = o_window, counter = o_counter + 1, updated_at = now() where key = v_key_ok;
    -- KHÔNG xóa bộ đếm sai khi thành công: kẻ tấn công không thể "làm mới" hạn mức bằng một mã đúng xen kẽ.
    update public.rate_limits set window_start = f_window, counter = f_counter, strikes = f_strikes, updated_at = now() where key = v_key_fail;

    v_expires := now() + make_interval(secs => p_ttl_seconds);
    insert into public.child_sessions (group_id, token_hash, code_version, expires_at)
    values (v_group_id, p_token_hash, v_group_ver, v_expires);

    -- dọn dẹp ngẫu nhiên để các bảng không phình mãi
    if random() < 0.02 then
      delete from public.child_sessions where expires_at < now() - interval '7 days' or revoked_at < now() - interval '7 days';
      delete from public.rate_limits where updated_at < now() - interval '2 days';
    end if;
    return jsonb_build_object('ok', true, 'expires_at', v_expires);
  end if;

  -- thất bại: tăng bộ đếm; đủ ngưỡng thì chặn với thời gian chờ tăng dần (1, 2, 4, … tối đa 60 phút)
  f_counter := f_counter + 1;
  if f_counter >= c_max_failures then
    f_strikes := f_strikes + 1;
    f_blocked := now() + least(interval '60 minutes', interval '1 minute' * power(2, least(f_strikes, 12) - 1));
    f_counter := 0;
    f_window := now();
  end if;
  update public.rate_limits
     set window_start = f_window, counter = f_counter, strikes = f_strikes, blocked_until = f_blocked, updated_at = now()
   where key = v_key_fail;
  return jsonb_build_object('ok', false, 'reason', 'invalid_code');
end;
$$;

-- Kiểm tra phiên (và cập nhật last_seen_at, tối đa mỗi phút một lần).
create or replace function public.svc_validate_child_session(p_token_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
begin
  select * into v_ctx from public.svc_child_session_context(p_token_hash);
  if not found then
    return jsonb_build_object('valid', false);
  end if;
  update public.child_sessions set last_seen_at = now()
   where id = v_ctx.session_id and last_seen_at < now() - interval '1 minute';
  return jsonb_build_object('valid', true, 'expires_at', v_ctx.expires_at);
end;
$$;

-- Thoát nhóm: thu hồi MỘT phiên (idempotent).
create or replace function public.svc_revoke_child_session(p_token_hash text)
returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  update public.child_sessions
     set revoked_at = now(), revoked_reason = 'logout'
   where token_hash = p_token_hash and revoked_at is null;
$$;

-- Danh sách truyện trẻ được xem: CHỈ bản đã xuất bản, và chỉ những truyện nhóm được phép.
create or replace function public.svc_child_list_stories(p_token_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ctx record;
  v_list jsonb;
begin
  select * into v_ctx from public.svc_child_session_context(p_token_hash);
  if not found then
    return jsonb_build_object('valid', false);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'title', v.title, 'description', v.description,
           'coverImage', s.cover_image, 'category', s.category, 'publishedAt', v.published_at
         ) order by s.created_at, s.id), '[]'::jsonb)
    into v_list
    from public.stories s
    join public.story_versions v on v.story_id = s.id and v.kind = 'published'
   where v_ctx.story_access = 'all'
      or exists (select 1 from public.group_stories gs where gs.group_id = v_ctx.group_id and gs.story_id = s.id);

  return jsonb_build_object('valid', true, 'stories', v_list);
end;
$$;

-- Nội dung một truyện đã xuất bản. Không tồn tại / chưa xuất bản / nhóm không được phép → CÙNG kết quả story = null.
create or replace function public.svc_child_get_story(p_token_hash text, p_story_id text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ctx   record;
  v_story jsonb;
begin
  select * into v_ctx from public.svc_child_session_context(p_token_hash);
  if not found then
    return jsonb_build_object('valid', false);
  end if;

  select jsonb_build_object(
           'id', s.id, 'title', v.title, 'description', v.description,
           'coverImage', s.cover_image, 'category', s.category, 'publishedAt', v.published_at,
           'pages', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'pageNumber', p.page_number,
                      'blocks', coalesce((
                        select jsonb_agg(jsonb_build_object(
                                 'id', b.id, 'type', b.type, 'content', b.content,
                                 'imagePath', b.image_path, 'alt', b.alt, 'sortOrder', b.sort_order
                               ) order by b.sort_order)
                          from public.story_blocks b where b.page_id = p.id
                      ), '[]'::jsonb)
                    ) order by p.page_number)
               from public.story_pages p where p.version_id = v.id
           ), '[]'::jsonb))
    into v_story
    from public.stories s
    join public.story_versions v on v.story_id = s.id and v.kind = 'published'
   where s.id = p_story_id
     and (v_ctx.story_access = 'all'
          or exists (select 1 from public.group_stories gs where gs.group_id = v_ctx.group_id and gs.story_id = s.id));

  return jsonb_build_object('valid', true, 'story', v_story);
end;
$$;

-- Trong số các đường dẫn ảnh được hỏi, CHỈ trả về những ảnh thuộc bản ĐÃ XUẤT BẢN của truyện nhóm được phép xem.
-- (Edge Function chỉ ký URL cho các đường dẫn này.)
create or replace function public.svc_child_authorize_images(p_token_hash text, p_paths text[])
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ctx    record;
  v_images jsonb;
begin
  if p_paths is null or cardinality(p_paths) > 50 then
    raise exception 'Tham số không hợp lệ.' using errcode = '22023';
  end if;
  select * into v_ctx from public.svc_child_session_context(p_token_hash);
  if not found then
    return jsonb_build_object('valid', false);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('path', i.path, 'width', i.width, 'height', i.height)), '[]'::jsonb)
    into v_images
    from public.story_images i
   where i.path = any (p_paths)
     and exists (
       select 1
         from public.story_blocks b
         join public.story_pages pg on pg.id = b.page_id
         join public.story_versions v on v.id = pg.version_id and v.kind = 'published'
        where b.type = 'image' and b.image_path = i.path
          and (v_ctx.story_access = 'all'
               or exists (select 1 from public.group_stories gs where gs.group_id = v_ctx.group_id and gs.story_id = v.story_id))
     );

  return jsonb_build_object('valid', true, 'images', v_images);
end;
$$;

-- Tạo nhóm (mã đã được Edge Function sinh và băm). Trùng tên → lỗi 23505.
create or replace function public.svc_create_access_group(p_name text, p_code_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_json jsonb;
begin
  insert into public.access_groups (name, code_hash) values (btrim(p_name), p_code_hash)
  returning jsonb_build_object('id', id, 'name', name, 'status', status, 'codeVersion', code_version, 'createdAt', created_at)
       into v_json;
  return v_json;
end;
$$;

-- Đặt lại mã: hash mới + tăng code_version + thu hồi MỌI phiên của nhóm này (nhóm khác không bị ảnh hưởng).
create or replace function public.svc_reset_group_code(p_group_id uuid, p_code_hash text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_json jsonb;
begin
  update public.access_groups
     set code_hash = p_code_hash, code_version = code_version + 1, code_updated_at = now()
   where id = p_group_id
  returning jsonb_build_object('id', id, 'name', name, 'status', status, 'codeVersion', code_version, 'createdAt', created_at)
       into v_json;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  update public.child_sessions set revoked_at = now(), revoked_reason = 'code_reset'
   where group_id = p_group_id and revoked_at is null;
  return v_json;
end;
$$;

-- ═════════════════════════ HÀM DÀNH CHO ADMIN (authenticated + is_admin) ═════════════════════════
-- SECURITY DEFINER vì authenticated không có quyền trực tiếp trên các bảng trên; mỗi hàm tự kiểm tra is_admin().
-- search_path rỗng: mọi tham chiếu đều có tên schema đầy đủ.

create or replace function public.admin_list_access_groups()
returns table (
  id uuid, name text, status text, code_version integer, story_access text,
  selected_story_count integer, active_sessions integer, last_session_at timestamptz,
  code_updated_at timestamptz, created_at timestamptz, updated_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  return query
    select g.id, g.name, g.status, g.code_version, g.story_access,
           (select count(*)::integer from public.group_stories gs where gs.group_id = g.id),
           (select count(*)::integer from public.child_sessions s
             where s.group_id = g.id and s.revoked_at is null and s.expires_at > now() and s.code_version = g.code_version),
           (select max(s.last_seen_at) from public.child_sessions s where s.group_id = g.id),
           g.code_updated_at, g.created_at, g.updated_at
      from public.access_groups g
     order by g.created_at desc, g.id;
end;
$$;

create or replace function public.admin_rename_access_group(p_group_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  update public.access_groups set name = btrim(p_name) where id = p_group_id;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
end;
$$;

-- Khóa nhóm CŨNG thu hồi mọi phiên hiện có: mở khóa sau đó KHÔNG khôi phục các phiên cũ, phải nhập mã để tạo phiên mới.
create or replace function public.admin_set_access_group_status(p_group_id uuid, p_status text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revoked integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  if p_status not in ('active', 'disabled') then
    raise exception 'Trạng thái không hợp lệ.' using errcode = '22023';
  end if;
  update public.access_groups set status = p_status where id = p_group_id;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  if p_status = 'disabled' then
    update public.child_sessions set revoked_at = now(), revoked_reason = 'group_disabled'
     where group_id = p_group_id and revoked_at is null;
    get diagnostics v_revoked = row_count;
  end if;
  return v_revoked;
end;
$$;

create or replace function public.admin_revoke_group_sessions(p_group_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revoked integer;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  perform 1 from public.access_groups where id = p_group_id;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  update public.child_sessions set revoked_at = now(), revoked_reason = 'admin'
   where group_id = p_group_id and revoked_at is null;
  get diagnostics v_revoked = row_count;
  return v_revoked;
end;
$$;

-- Liệt kê phiên đang hoạt động của một nhóm (KHÔNG có token hay hash) và thu hồi từng phiên.
create or replace function public.admin_list_group_sessions(p_group_id uuid)
returns table (id uuid, created_at timestamptz, last_seen_at timestamptz, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  return query
    select s.id, s.created_at, s.last_seen_at, s.expires_at
      from public.child_sessions s
      join public.access_groups g on g.id = s.group_id
     where s.group_id = p_group_id and s.revoked_at is null and s.expires_at > now() and s.code_version = g.code_version
     order by s.last_seen_at desc;
end;
$$;

create or replace function public.admin_revoke_child_session(p_session_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  update public.child_sessions set revoked_at = now(), revoked_reason = 'admin'
   where id = p_session_id and revoked_at is null;
  return found;
end;
$$;

-- Xóa nhóm: phiên và quan hệ group_stories bị xóa theo (ON DELETE CASCADE). KHÔNG đụng tới truyện hay nhóm khác.
create or replace function public.admin_delete_access_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  delete from public.access_groups where id = p_group_id;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
end;
$$;

create or replace function public.admin_get_group_stories(p_group_id uuid)
returns table (story_id text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  return query select gs.story_id from public.group_stories gs where gs.group_id = p_group_id order by gs.story_id;
end;
$$;

-- Đặt quyền xem truyện của nhóm: 'all' (mọi truyện đã xuất bản) hoặc 'selected' kèm danh sách truyện.
create or replace function public.admin_set_group_stories(p_group_id uuid, p_story_access text, p_story_ids text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  if p_story_access not in ('all', 'selected') then
    raise exception 'Chế độ truy cập không hợp lệ.' using errcode = '22023';
  end if;
  update public.access_groups set story_access = p_story_access where id = p_group_id;
  if not found then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  delete from public.group_stories where group_id = p_group_id;
  if p_story_access = 'selected' and p_story_ids is not null then
    insert into public.group_stories (group_id, story_id)
    select p_group_id, s.id from public.stories s where s.id = any (p_story_ids)
    on conflict do nothing;
  end if;
end;
$$;

-- ═════════════════════════ QUYỀN THỰC THI ═════════════════════════
-- Thu hồi mặc định (Supabase cấp EXECUTE cho anon/authenticated với hàm mới), rồi cấp lại tối thiểu.
revoke all on function
  public.svc_is_admin(uuid),
  public.svc_child_session_context(text),
  public.svc_create_child_session(text, text, text, integer),
  public.svc_validate_child_session(text),
  public.svc_revoke_child_session(text),
  public.svc_child_list_stories(text),
  public.svc_child_get_story(text, text),
  public.svc_child_authorize_images(text, text[]),
  public.svc_create_access_group(text, text),
  public.svc_reset_group_code(uuid, text)
  from public, anon, authenticated;

grant execute on function
  public.svc_is_admin(uuid),
  public.svc_child_session_context(text),
  public.svc_create_child_session(text, text, text, integer),
  public.svc_validate_child_session(text),
  public.svc_revoke_child_session(text),
  public.svc_child_list_stories(text),
  public.svc_child_get_story(text, text),
  public.svc_child_authorize_images(text, text[]),
  public.svc_create_access_group(text, text),
  public.svc_reset_group_code(uuid, text)
  to service_role;

revoke all on function
  public.admin_list_access_groups(),
  public.admin_rename_access_group(uuid, text),
  public.admin_set_access_group_status(uuid, text),
  public.admin_revoke_group_sessions(uuid),
  public.admin_list_group_sessions(uuid),
  public.admin_revoke_child_session(uuid),
  public.admin_delete_access_group(uuid),
  public.admin_get_group_stories(uuid),
  public.admin_set_group_stories(uuid, text, text[])
  from public, anon, authenticated;

grant execute on function
  public.admin_list_access_groups(),
  public.admin_rename_access_group(uuid, text),
  public.admin_set_access_group_status(uuid, text),
  public.admin_revoke_group_sessions(uuid),
  public.admin_list_group_sessions(uuid),
  public.admin_revoke_child_session(uuid),
  public.admin_delete_access_group(uuid),
  public.admin_get_group_stories(uuid),
  public.admin_set_group_stories(uuid, text, text[])
  to authenticated;
