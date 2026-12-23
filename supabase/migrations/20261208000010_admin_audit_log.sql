-- Kho truyện ICANKid – Bước 10: nhật ký kiểm toán việc Admin XEM mã truy cập nhóm (event `code_viewed`).
--
-- MIGRATION MỚI: không sửa migration 01–09. Áp dụng SAU 09 và TRƯỚC khi triển khai lại Edge Function `admin-get-group-code`
-- (bản mới ghi nhật ký TRƯỚC khi trả mã; chưa có bảng này thì việc xem mã bị chặn 503 — fail-closed, các chức năng khác không ảnh hưởng).
--
-- Chạy lại được (idempotent): create … if not exists / create or replace, còn khóa quyền luôn được áp dụng lại — nên áp dụng lên môi trường đã có bản nháp cũ của file này
-- (hàm SECURITY INVOKER + service_role có INSERT) sẽ đưa về đúng trạng thái cuối.
--
-- TRANSACTION: toàn bộ file nằm trong BEGIN/COMMIT nên lỗi giữa chừng KHÔNG để lại trạng thái dở dang (không có bảng "trần" chưa khóa quyền).
-- Nếu một câu lỗi khi chạy bằng công cụ giữ phiên (psql không ON_ERROR_STOP, SQL Editor…), giao dịch ở trạng thái "aborted": chạy `rollback;` rồi sửa và chạy lại.
-- Bảng được khóa (RLS + REVOKE) NGAY SAU khi tạo, trước mọi bước khác, để kể cả khi một công cụ chạy từng câu một cũng không có khoảng hở.
--
-- ĐÁNH GIÁ THIẾT KẾ:
--  * Cơ chế log sẵn có của Edge Function (console → Supabase Function Logs) KHÔNG đáp ứng "không trả mã nếu chưa ghi được nhật ký": ghi log không báo lỗi
--    cho người gọi, lưu giữ ngắn, đọc được bởi bất kỳ ai vào Dashboard và không truy vấn được. Cần một nơi ghi mà việc ghi THẤT BẠI phát hiện được.
--  * Bảng chỉ chứa: sự kiện, người xem (uuid), nhóm (uuid), thời điểm do DATABASE đặt. KHÔNG có mã, hash, bản mã hay khóa.
--  * RLS bật, KHÔNG policy; MỌI quyền trên bảng bị thu hồi khỏi public/anon/authenticated/service_role. Không vai trò nào của API (kể cả service_role)
--    INSERT/SELECT/UPDATE/DELETE/TRUNCATE trực tiếp được. Chỉ chủ sở hữu (vai trò chạy migration, thường là postgres) và các hàm do chủ sở hữu định nghĩa chạm vào bảng.
--  * Đường ghi DUY NHẤT: svc_record_code_view — SECURITY DEFINER (chạy bằng quyền chủ sở hữu), search_path rỗng và mọi đối tượng đều có tiền tố schema
--    (không thể bị chiếm bằng schema/bảng giả), chỉ service_role được EXECUTE. Hàm TỰ KIỂM TRA người xem là admin thật và nhóm có thật,
--    cố định event = 'code_viewed' và để database đặt thời điểm: người gọi không chọn được event, thời điểm hay bỏ qua kiểm tra.
--  * Không có khóa ngoại tới auth.users/access_groups: xóa nhóm hay tài khoản KHÔNG xóa dấu vết.
--
-- GIỚI HẠN (nói thẳng): hàm không biết ai là "người dùng thật" — actor do Edge Function truyền vào sau khi xác minh JWT. Ai nắm CẢ khóa service_role
-- lẫn đường gọi RPC vẫn có thể ghi dòng cho một admin thật về một nhóm thật (không thể ghi cho người/nhóm không có thật, và không thể sửa/xóa/đọc dòng đã có).
-- Nhật ký này KHÔNG bảo vệ được khi service_role hoặc Edge Function Secrets bị lộ hoàn toàn (kẻ đó còn đọc được hash+bản mã trực tiếp mà không để lại dấu vết).

-- Xem nhật ký (SQL Editor, vai trò postgres):
--   select created_at, actor_user_id, group_id from public.admin_audit_log where event = 'code_viewed' order by created_at desc limit 100;

begin;

create table if not exists public.admin_audit_log (
  id            uuid primary key default gen_random_uuid(),
  event         text not null check (event in ('code_viewed')),
  actor_user_id uuid not null,
  group_id      uuid not null,
  created_at    timestamptz not null default now()
);
-- khóa NGAY: RLS bật (không policy) và thu hồi mọi quyền (Supabase cấp sẵn quyền mặc định cho anon/authenticated/service_role trên bảng mới)
alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from public, anon, authenticated, service_role;

create index if not exists admin_audit_log_group_idx on public.admin_audit_log (group_id, created_at desc);
create index if not exists admin_audit_log_actor_idx on public.admin_audit_log (actor_user_id, created_at desc);

create or replace function public.svc_record_code_view(p_actor_user_id uuid, p_group_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_actor_user_id is null or p_group_id is null then
    raise exception 'Tham số không hợp lệ.' using errcode = '22023';
  end if;
  -- Chỉ ghi nhận sự kiện của admin THẬT về nhóm THẬT.
  if not exists (select 1 from public.admin_users u where u.user_id = p_actor_user_id) then
    raise exception 'Người xem không phải admin.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.access_groups g where g.id = p_group_id) then
    raise exception 'Không tìm thấy nhóm này.' using errcode = 'P0002';
  end if;
  insert into public.admin_audit_log (event, actor_user_id, group_id) values ('code_viewed', p_actor_user_id, p_group_id);
  return true;
end;
$$;

-- Quyền thực thi: CHỈ service_role. (Supabase cấp EXECUTE cho anon/authenticated với hàm mới nên phải thu hồi rồi cấp lại tối thiểu.)
revoke all on function public.svc_record_code_view(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.svc_record_code_view(uuid, uuid) to service_role;

commit;
