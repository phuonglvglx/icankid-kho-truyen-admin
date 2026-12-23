-- Kho truyện ICANKid – Bước 5 (gia cố sau SECURITY REVIEW): giới hạn tốc độ nhập mã + dọn dữ liệu có giới hạn.
--
-- Áp dụng SAU 20261208000005. Là migration MỚI để không phải sửa file đã có thể được áp dụng ở nơi khác; nó THAY hàm
-- svc_create_child_session (đổi chữ ký tham số) và thêm svc_prune_expired. Không sửa, không xóa dữ liệu hiện có.
--
-- Vấn đề được khắc phục:
--  B1. Hàm cũ nhận "p_ip_hash" do Edge Function băm từ header IP. Nếu header giả mạo được, kẻ tấn công đổi giá trị mỗi
--      request để né giới hạn; request thiếu IP thì dồn chung khóa 'unknown'. Nay hàm nhận một BUCKET đã được kiểm tra
--      định dạng: 'ip:<HMAC 64 hex>' (chỉ khi Edge Function có IP từ header đã được cấu hình tin cậy) hoặc 'global'
--      (khi không xác định được IP). Không còn đường nào để bỏ qua giới hạn: không có IP đáng tin → bucket chung, hạn mức
--      rộng hơn (100 lần sai/15 phút, khóa tối đa 10 phút) thay vì không giới hạn.
--  B2. Dọn dữ liệu cũ chỉ chạy ở nhánh thành công (xác suất 2%) nên kẻ chỉ gửi mã sai khiến bảng rate_limits phình mãi, và
--      mỗi request chèn cả dòng 'ok:' không cần thiết. Nay: dòng 'fail:' chỉ được tạo khi có lần sai; dòng 'ok:' chỉ khi
--      tạo phiên thành công; dọn dẹp chạy ở MỌI request (xác suất 5%), mỗi lần tối đa 500 dòng, một người dọn tại một thời
--      điểm, bỏ qua dòng đang bị khóa bởi giao dịch khác.
--
-- Đồng thời: mỗi bucket được tuần tự hóa bằng advisory lock theo giao dịch → nhiều request đồng thời CÙNG bucket không thể
-- vượt hạn mức (không cần dòng đã tồn tại để khóa).

-- ───────────── chỉ mục hỗ trợ dọn dẹp ─────────────
create index if not exists child_sessions_revoked_idx on public.child_sessions (revoked_at) where revoked_at is not null;
create index if not exists rate_limits_updated_idx on public.rate_limits (updated_at);

-- ───────────── dọn dẹp có giới hạn ─────────────
-- Chỉ xóa các dòng đã HẾT Ý NGHĨA: hàm giới hạn coi chúng như chưa tồn tại nên xóa chúng không đổi hành vi, kể cả khi
-- chạy đồng thời với hàm giới hạn (hàm đó ghi giá trị tuyệt đối, không dựa vào việc dòng cũ còn hay không).
--   fail: không chặn, chưa có "tiền án" (strikes = 0), cửa sổ 15 phút đã qua
--   ok:   cửa sổ 1 giờ đã qua
--   mọi dòng: im lặng quá 24 giờ và không còn bị chặn (hết thời hạn nhớ "tiền án")
-- Các hằng số phải khớp với svc_create_child_session bên dưới.
create or replace function public.svc_prune_expired()
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  c_batch constant integer := 500;
  v_limits   integer := 0;
  v_sessions integer := 0;
begin
  -- chỉ một người dọn tại một thời điểm; không giành được khóa thì bỏ qua ngay (không chờ, không chặn request)
  if not pg_try_advisory_xact_lock(hashtextextended('icankid:prune_expired', 0)) then
    return jsonb_build_object('skipped', true);
  end if;

  with doomed as (
    select key
      from public.rate_limits
     where (blocked_until is null or blocked_until <= now())
       and (   (key like 'fail:%' and strikes = 0 and window_start < now() - interval '15 minutes')
            or (key like 'ok:%'   and window_start < now() - interval '1 hour')
            or updated_at < now() - interval '24 hours')
     order by updated_at
     limit c_batch
       for update skip locked
  )
  delete from public.rate_limits r using doomed d where r.key = d.key;
  get diagnostics v_limits = row_count;

  with doomed as (
    select id
      from public.child_sessions
     where expires_at < now() - interval '7 days' or revoked_at < now() - interval '7 days'
     limit c_batch
       for update skip locked
  )
  delete from public.child_sessions s using doomed d where s.id = d.id;
  get diagnostics v_sessions = row_count;

  return jsonb_build_object('skipped', false, 'rate_limits', v_limits, 'child_sessions', v_sessions);
end;
$$;

-- ───────────── tạo phiên bằng mã (thay hàm cũ) ─────────────
drop function if exists public.svc_create_child_session(text, text, text, integer);

-- Mọi lần thất bại trả về CÙNG một lý do 'invalid_code' (mã sai / nhóm bị khóa / không tồn tại). Khi bucket đang bị chặn,
-- trả 'rate_limited' MÀ KHÔNG kiểm tra mã (không thành "oracle"). Nhập đúng KHÔNG xóa bộ đếm sai.
create or replace function public.svc_create_child_session(
  p_code_hash   text,
  p_token_hash  text,
  p_bucket      text,   -- 'ip:<64 hex>' hoặc 'global' (do Edge Function quyết định; xem clientIp.ts)
  p_ttl_seconds integer
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  c_window        constant interval := interval '15 minutes';
  c_session_win   constant interval := interval '1 hour';
  v_max_failures  integer;
  v_block_cap     interval;
  v_max_sessions  integer;
  v_key_fail      text := 'fail:' || coalesce(p_bucket, '');
  v_key_ok        text := 'ok:'   || coalesce(p_bucket, '');
  f_window        timestamptz;
  f_counter       integer;
  f_strikes       integer;
  f_blocked       timestamptz;
  f_updated       timestamptz;
  o_window        timestamptz;
  o_counter       integer;
  v_group_id      uuid;
  v_group_ver     integer;
  v_expires       timestamptz;
begin
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_ttl_seconds is null or p_ttl_seconds not between 60 and 2592000 then
    raise exception 'Tham số không hợp lệ.' using errcode = '22023';
  end if;

  -- Hạn mức theo loại bucket. Giá trị nằm TRONG database (Edge Function/client không thay đổi được).
  if p_bucket = 'global' then
    -- Không xác định được IP: dùng chung một bucket, hạn mức rộng hơn để một lớp học gõ sai vài lần không bị khóa, nhưng vẫn
    -- chặn dò mã. Khóa tối đa 10 phút để kẻ tấn công không khóa vĩnh viễn mọi người.
    v_max_failures := 100;
    v_block_cap    := interval '10 minutes';
    v_max_sessions := 1200;
  elsif p_bucket ~ '^ip:[0-9a-f]{64}$' then
    v_max_failures := 8;
    v_block_cap    := interval '60 minutes';
    v_max_sessions := 60;
  else
    raise exception 'Tham số không hợp lệ.' using errcode = '22023';
  end if;

  -- Dọn dẹp ở MỌI request (không chỉ khi thành công); lỗi dọn dẹp không được làm hỏng việc nhập mã.
  if random() < 0.05 then
    begin
      perform public.svc_prune_expired();
    exception when others then
      null;
    end;
  end if;

  -- Tuần tự hóa các request đồng thời CÙNG bucket (khóa giữ tới hết giao dịch). Bucket khác nhau không chờ nhau.
  perform pg_advisory_xact_lock(hashtextextended('icankid:rl:' || p_bucket, 0));

  select window_start, counter, strikes, blocked_until, updated_at
    into f_window, f_counter, f_strikes, f_blocked, f_updated
    from public.rate_limits where key = v_key_fail;
  if not found then
    f_window := now(); f_counter := 0; f_strikes := 0; f_blocked := null; f_updated := now();
  end if;

  -- đang bị chặn: trả lời NGAY, không kiểm tra mã (không thành "oracle" để dò mã)
  if f_blocked is not null and f_blocked > now() then
    return jsonb_build_object('ok', false, 'reason', 'rate_limited',
                              'retry_after', ceil(extract(epoch from (f_blocked - now())))::integer);
  end if;

  if now() - f_window > c_window then
    f_counter := 0;
    f_window  := now();
  end if;
  if now() - f_updated > interval '24 hours' then
    f_strikes := 0; -- im lặng đủ lâu thì xóa "tiền án"
  end if;

  select id, code_version into v_group_id, v_group_ver
    from public.access_groups where code_hash = p_code_hash and status = 'active';

  if found then
    -- giới hạn số phiên mới trong cửa sổ 1 giờ (chống làm đầy bảng phiên). Dòng 'ok:' chỉ được tạo ở đây, khi thành công.
    select window_start, counter into o_window, o_counter from public.rate_limits where key = v_key_ok;
    if not found or now() - o_window > c_session_win then
      o_window := now(); o_counter := 0;
    end if;
    if o_counter >= v_max_sessions then
      return jsonb_build_object('ok', false, 'reason', 'rate_limited',
                                'retry_after', greatest(60, ceil(extract(epoch from (o_window + c_session_win - now())))::integer));
    end if;
    insert into public.rate_limits (key, window_start, counter, updated_at)
    values (v_key_ok, o_window, o_counter + 1, now())
    on conflict (key) do update set window_start = excluded.window_start, counter = excluded.counter, updated_at = now();
    -- KHÔNG đụng tới dòng 'fail:' khi thành công: nhập đúng không "rửa" được bộ đếm sai.

    v_expires := now() + make_interval(secs => p_ttl_seconds);
    insert into public.child_sessions (group_id, token_hash, code_version, expires_at)
    values (v_group_id, p_token_hash, v_group_ver, v_expires);
    return jsonb_build_object('ok', true, 'expires_at', v_expires);
  end if;

  -- thất bại: tăng bộ đếm; đủ ngưỡng thì chặn với thời gian chờ tăng dần (1, 2, 4, … phút, tối đa v_block_cap)
  f_counter := f_counter + 1;
  if f_counter >= v_max_failures then
    f_strikes := f_strikes + 1;
    f_blocked := now() + least(v_block_cap, interval '1 minute' * power(2, least(f_strikes, 12) - 1));
    f_counter := 0;
    f_window  := now();
  end if;
  insert into public.rate_limits (key, window_start, counter, strikes, blocked_until, updated_at)
  values (v_key_fail, f_window, f_counter, f_strikes, f_blocked, now())
  on conflict (key) do update
    set window_start = excluded.window_start, counter = excluded.counter, strikes = excluded.strikes,
        blocked_until = excluded.blocked_until, updated_at = now();
  return jsonb_build_object('ok', false, 'reason', 'invalid_code');
end;
$$;

-- ───────────── quyền thực thi: chỉ service_role ─────────────
-- (Tạo lại hàm làm Supabase cấp lại EXECUTE mặc định cho anon/authenticated: thu hồi rồi cấp tối thiểu.)
revoke all on function
  public.svc_create_child_session(text, text, text, integer),
  public.svc_prune_expired()
  from public, anon, authenticated;

grant execute on function
  public.svc_create_child_session(text, text, text, integer),
  public.svc_prune_expired()
  to service_role;
