-- Kho truyện ICANKid – Bước 9: lưu mã truy cập nhóm ở dạng ĐÃ MÃ HÓA để admin xem lại được.
--
-- MIGRATION MỚI: không sửa migration 01–08. Áp dụng SAU 08 và TRƯỚC khi triển khai lại các Edge Function (xem supabase/README.md).
--
-- Mô hình:
--  * `code_hash` (HMAC-SHA256 + pepper) vẫn là thứ DUY NHẤT dùng để xác thực mã của bé. Luồng đăng nhập của bé KHÔNG đổi.
--  * `code_cipher` = AES-256-GCM(mã chuẩn hóa) do Edge Function tạo bằng khóa CODE_VAULT_KEY (chỉ nằm trong Edge Function Secrets).
--    Database chỉ giữ bản mã; không có khóa thì không đọc được mã. Không bao giờ lưu mã dạng văn bản thuần.
--  * Bảng access_groups không cấp quyền gì cho anon/authenticated và không có policy: cột mới cũng KHÔNG đọc được từ trình duyệt.
--    admin_list_access_groups (trả danh sách cho giao diện) KHÔNG trả cột này; chỉ service_role (Edge Function) đọc được qua svc_get_group_code_cipher.
--  * Nhóm tạo trước migration này có code_cipher = null: giao diện báo "Mã cũ không thể khôi phục" và cho đặt lại mã.

begin;

alter table public.access_groups
  add column if not exists code_cipher text;

alter table public.access_groups
  drop constraint if exists access_groups_code_cipher_format;
alter table public.access_groups
  add constraint access_groups_code_cipher_format
  check (code_cipher is null or code_cipher ~ '^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,200}$');

-- Thay hai hàm ghi mã: thêm tham số p_code_cipher (mặc định null). Gỡ bản 2 tham số để KHÔNG có hai bản chồng nhau (gọi bằng tên sẽ mơ hồ).
-- Gọi kiểu cũ (2 tham số, Edge Function chưa nâng cấp) vẫn chạy: cipher = null.
drop function if exists public.svc_create_access_group(text, text);
drop function if exists public.svc_reset_group_code(uuid, text);

create or replace function public.svc_create_access_group(p_name text, p_code_hash text, p_code_cipher text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_json jsonb;
begin
  insert into public.access_groups (name, code_hash, code_cipher) values (btrim(p_name), p_code_hash, p_code_cipher)
  returning jsonb_build_object('id', id, 'name', name, 'status', status, 'codeVersion', code_version, 'createdAt', created_at)
       into v_json;
  return v_json;
end;
$$;

-- Đặt lại mã: cập nhật hash VÀ bản mã trong cùng một câu lệnh (mã cũ hết hiệu lực ngay). p_code_cipher = null xóa bản mã cũ,
-- không bao giờ để lại bản mã của mã trước đó.
create or replace function public.svc_reset_group_code(p_group_id uuid, p_code_hash text, p_code_cipher text default null)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_json jsonb;
begin
  update public.access_groups
     set code_hash = p_code_hash, code_cipher = p_code_cipher, code_version = code_version + 1, code_updated_at = now()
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

-- Đọc hash + bản mã của MỘT nhóm (Edge Function giải mã rồi kiểm HMAC trước khi trả cho admin).
create or replace function public.svc_get_group_code_cipher(p_group_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
declare
  v_json jsonb;
begin
  select jsonb_build_object('codeHash', code_hash, 'codeCipher', code_cipher) into v_json
    from public.access_groups where id = p_group_id;
  if v_json is null then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  return v_json;
end;
$$;

-- Quyền: CHỈ service_role. (Supabase cấp EXECUTE cho anon/authenticated với hàm mới nên phải thu hồi rồi cấp lại tối thiểu.)
revoke all on function
  public.svc_create_access_group(text, text, text),
  public.svc_reset_group_code(uuid, text, text),
  public.svc_get_group_code_cipher(uuid)
  from public, anon, authenticated;

grant execute on function
  public.svc_create_access_group(text, text, text),
  public.svc_reset_group_code(uuid, text, text),
  public.svc_get_group_code_cipher(uuid)
  to service_role;

commit;
