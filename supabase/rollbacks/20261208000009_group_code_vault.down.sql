-- HOÀN TÁC migration 20261208000009_group_code_vault.sql (lưu mã nhóm dạng mã hóa).
--
-- File này KHÔNG nằm trong supabase/migrations/ nên Supabase CLI không bao giờ tự áp dụng nó. Chạy TAY, chỉ khi cần.
-- Idempotent (IF EXISTS / CREATE OR REPLACE): chạy lại sau khi đã hoàn tác một phần hoặc toàn bộ là an toàn.
--
-- Hậu quả: XÓA cột code_cipher (mọi bản mã) — admin không còn xem lại được mã; từ đó chỉ còn code_hash như trước migration 09.
-- KHÔNG đụng code_hash, nên mã của bé vẫn đăng nhập bình thường. Phải đưa Edge Function về bản cũ (không gọi tham số p_code_cipher) TRƯỚC
-- hoặc NGAY SAU khi chạy file này, nếu không admin-create-group / admin-reset-group-code sẽ lỗi do hàm 3 tham số không còn.
--
-- NẾU ĐÃ ÁP DỤNG BẰNG SUPABASE CLI và cần chạy lại migration 09 sau này: `supabase migration repair --status reverted 20261208000009`.

drop function if exists public.svc_get_group_code_cipher(uuid);
drop function if exists public.svc_create_access_group(text, text, text);
drop function if exists public.svc_reset_group_code(uuid, text, text);

-- Khôi phục đúng hai hàm 2 tham số của migration 05.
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

revoke all on function public.svc_create_access_group(text, text), public.svc_reset_group_code(uuid, text) from public, anon, authenticated;
grant execute on function public.svc_create_access_group(text, text), public.svc_reset_group_code(uuid, text) to service_role;

alter table public.access_groups drop constraint if exists access_groups_code_cipher_format;
alter table public.access_groups drop column if exists code_cipher;
