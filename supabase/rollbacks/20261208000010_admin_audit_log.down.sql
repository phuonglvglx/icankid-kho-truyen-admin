-- HOÀN TÁC migration 20261208000010_admin_audit_log.sql (nhật ký xem mã).
--
-- File này KHÔNG nằm trong supabase/migrations/ nên Supabase CLI không bao giờ tự áp dụng nó. Chạy TAY, chỉ khi cần.
-- Idempotent (IF EXISTS): chạy lại sau khi đã hoàn tác một phần hoặc toàn bộ là an toàn.
--
-- ⚠️ XÓA bảng admin_audit_log và TOÀN BỘ dấu vết đã ghi. Nếu cần giữ bằng chứng, XUẤT DỮ LIỆU TRƯỚC (ví dụ
--    `\copy (select * from public.admin_audit_log) to 'audit.csv' csv header` hoặc Table Editor → Export).
-- ⚠️ Sau khi chạy file này, Edge Function `admin-get-group-code` bản mới sẽ trả 503 (không ghi được nhật ký) cho tới khi đưa nó về bản cũ
--    (chưa có nhật ký) hoặc áp dụng lại migration 10. Việc tạo/đặt lại mã không bị ảnh hưởng. Không đụng code_hash, code_cipher, phiên hay truyện.
--
-- NẾU ĐÃ ÁP DỤNG BẰNG SUPABASE CLI và cần chạy lại migration 10 sau này: `supabase migration repair --status reverted 20261208000010`.

-- Trong một giao dịch: hoặc hoàn tác hết, hoặc không đổi gì. (Nếu một câu lỗi khi chạy bằng công cụ giữ phiên: `rollback;` rồi chạy lại.)
begin;

drop function if exists public.svc_record_code_view(uuid, uuid);
drop table if exists public.admin_audit_log;

commit;
