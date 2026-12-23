-- KIỂM TOÁN BẢO MẬT – CHỈ ĐỌC (toàn câu SELECT; không tạo, sửa hay xóa bất cứ thứ gì).
--
-- Mục đích: lấy bằng chứng về TRẠNG THÁI THẬT của project (không phải điều mã nguồn "định" làm).
-- Cách chạy: Supabase Dashboard → SQL Editor → dán TỪNG MỤC (hoặc cả file) → Run, rồi xem cột ket_qua.
--   ĐẠT   = đúng kỳ vọng        LỖI = cần sửa ngay        XEM XÉT = cần bạn đọc kỹ và quyết định
-- Gửi kết quả (có thể che email) để được đánh giá.

-- ═════════ 1. RLS đã bật trên MỌI bảng của schema public chưa? ═════════
select c.relname                         as bang,
       c.relrowsecurity                  as rls_bat,
       c.relforcerowsecurity             as rls_force,
       case when c.relrowsecurity then 'ĐẠT' else 'LỖI – RLS CHƯA BẬT (bảng này có thể đọc/ghi công khai nếu role có quyền)' end as ket_qua
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by c.relname;

select 'storage.objects' as bang, relrowsecurity as rls_bat,
       case when relrowsecurity then 'ĐẠT' else 'LỖI – RLS CHƯA BẬT' end as ket_qua
from pg_class where oid = 'storage.objects'::regclass;

-- ═════════ 2. Mọi policy (public + storage): có cho anon / người không phải admin không? ═════════
-- Policy là CỘNG GỘP (OR): chỉ cần MỘT policy rộng là đủ mở dữ liệu, kể cả policy có sẵn từ trước hay tạo bằng Dashboard.
select p.schemaname, p.tablename, p.policyname, p.permissive, p.roles::text as roles, p.cmd,
       p.qual, p.with_check,
       case
         when p.schemaname = 'public' and p.tablename = 'admin_users'
              and p.roles::text = '{authenticated}' and p.cmd = 'SELECT' and p.qual ilike '%auth.uid()%'
           then 'ĐẠT'
         when p.schemaname = 'public' and p.roles::text = '{authenticated}'
              and p.qual ilike '%is_admin()%' and coalesce(p.with_check, p.qual) ilike '%is_admin()%'
           then 'ĐẠT'
         when p.schemaname = 'storage'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%story-images%'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%is_admin()%'
              and p.roles::text = '{authenticated}'
           then 'ĐẠT'
         when p.schemaname = 'storage'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%story-images%'
           then 'LỖI – policy chạm story-images nhưng KHÔNG yêu cầu is_admin() / role sai'
         when p.schemaname = 'storage'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) not ilike '%bucket_id%'
           then 'XEM XÉT – policy áp dụng cho MỌI bucket (có thể mở cả story-images)'
         when p.schemaname = 'storage' then 'bucket khác (không liên quan story-images)'
         else 'XEM XÉT – policy ngoài thiết kế'
       end as ket_qua
from pg_policies p
where p.schemaname in ('public', 'storage')
order by p.schemaname, p.tablename, p.policyname;

-- ═════════ 3. Quyền mức bảng của anon / authenticated trên MỌI bảng public ═════════
-- Kỳ vọng: anon không có quyền gì. authenticated: admin_users chỉ SELECT; các bảng nội dung S/I/U/D,
-- không TRUNCATE/REFERENCES/TRIGGER.
select c.relname as bang, r.rl as vai_tro,
       has_table_privilege(r.rl, c.oid, 'SELECT')     as s,
       has_table_privilege(r.rl, c.oid, 'INSERT')     as i,
       has_table_privilege(r.rl, c.oid, 'UPDATE')     as u,
       has_table_privilege(r.rl, c.oid, 'DELETE')     as d,
       has_table_privilege(r.rl, c.oid, 'TRUNCATE')   as truncate_,
       has_table_privilege(r.rl, c.oid, 'REFERENCES') as references_,
       has_table_privilege(r.rl, c.oid, 'TRIGGER')    as trigger_,
       case
         when r.rl = 'anon' and (has_table_privilege(r.rl, c.oid, 'SELECT') or has_table_privilege(r.rl, c.oid, 'INSERT')
              or has_table_privilege(r.rl, c.oid, 'UPDATE') or has_table_privilege(r.rl, c.oid, 'DELETE')
              or has_table_privilege(r.rl, c.oid, 'TRUNCATE'))
           then 'LỖI – anon có quyền trên bảng (chỉ còn RLS chặn; nên thu hồi)'
         when r.rl = 'anon' then 'ĐẠT'
         when c.relname = 'admin_users' and has_table_privilege(r.rl, c.oid, 'SELECT')
              and not (has_table_privilege(r.rl, c.oid, 'INSERT') or has_table_privilege(r.rl, c.oid, 'UPDATE')
                       or has_table_privilege(r.rl, c.oid, 'DELETE') or has_table_privilege(r.rl, c.oid, 'TRUNCATE'))
           then 'ĐẠT'
         when c.relname = 'admin_users' then 'LỖI – authenticated có quyền GHI admin_users (có thể tự cấp quyền admin nếu RLS sai)'
         when has_table_privilege(r.rl, c.oid, 'TRUNCATE') then 'LỖI – authenticated có TRUNCATE (TRUNCATE KHÔNG bị RLS chặn)'
         else 'XEM XÉT (kỳ vọng S/I/U/D, không TRUNCATE)'
       end as ket_qua
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated')) r(rl)
where n.nspname = 'public' and c.relkind in ('r', 'p')
order by c.relname, r.rl;

-- ═════════ 4. Quyền EXECUTE của các hàm (RPC) ═════════
-- has_function_privilege đã tính cả quyền PUBLIC mặc định. Kỳ vọng với hàm quản trị: anon = false, authenticated = true.
select n.nspname as schema, p.proname as ham, pg_get_function_identity_arguments(p.oid) as tham_so,
       p.prosecdef as security_definer, p.proconfig as cau_hinh,
       has_function_privilege('anon', p.oid, 'EXECUTE')          as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec,
       case
         when p.proname in ('is_admin', 'admin_save_draft', 'admin_publish', 'admin_unpublish',
                            'admin_reset_draft_to_published', 'copy_version_content') then
           case when not has_function_privilege('anon', p.oid, 'EXECUTE')
                     and has_function_privilege('authenticated', p.oid, 'EXECUTE')
                then 'ĐẠT' else 'LỖI – quyền EXECUTE sai' end
         when p.prosecdef then 'XEM XÉT – SECURITY DEFINER ngoài danh sách'
         when has_function_privilege('anon', p.oid, 'EXECUTE')
           then 'XEM XÉT – anon gọi được (set_updated_at là hàm trigger nên vô hại, nhưng nên thu hồi cho gọn)'
         else 'ok'
       end as ket_qua
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private') and p.prokind = 'f'
order by n.nspname, p.proname;

-- ═════════ 5. Bucket ảnh có riêng tư không? ═════════
select id, name, public, file_size_limit, allowed_mime_types,
       case
         when id = 'story-images' and public = false then 'ĐẠT'
         when id = 'story-images' then 'LỖI – BUCKET ĐANG CÔNG KHAI (ai có link cũng xem được)'
         else 'bucket khác'
       end as ket_qua
from storage.buckets
order by id;

-- ═════════ 6. Quyền mức schema ═════════
select s.sch as schema, r.rl as vai_tro,
       has_schema_privilege(r.rl, s.sch, 'USAGE')  as usage_,
       has_schema_privilege(r.rl, s.sch, 'CREATE') as create_,
       case
         when has_schema_privilege(r.rl, s.sch, 'CREATE') then 'LỖI – được tạo đối tượng trong schema (có thể che khuất hàm)'
         when s.sch = 'private' and r.rl = 'anon' and has_schema_privilege(r.rl, s.sch, 'USAGE') then 'LỖI – anon vào được schema private'
         else 'ĐẠT'
       end as ket_qua
from (values ('public'), ('private')) s(sch)
cross join (values ('anon'), ('authenticated')) r(rl)
order by s.sch, r.rl;

-- ═════════ 7. Schema nào đang được phơi ra Data API? (private KHÔNG được có mặt) ═════════
select r.rolname, c as cau_hinh,
       case when c ~ '(^|[=, ])private([, ]|$)' then 'LỖI – schema private đang bị phơi ra API' else 'ĐẠT' end as ket_qua
from pg_roles r, unnest(r.rolconfig) as c
where r.rolname = 'authenticator' and c like 'pgrst.db_schemas%';
-- (Không có dòng nào = cấu hình nằm ở nơi khác: kiểm tra Dashboard → Settings → API → "Exposed schemas".)

-- ═════════ 8. View / materialized view trong public (view có thể BỎ QUA RLS) ═════════
select 'view' as loai, schemaname, viewname as ten, viewowner as chu_so_huu from pg_views where schemaname = 'public'
union all
select 'matview', schemaname, matviewname, matviewowner from pg_matviews where schemaname = 'public';
-- Kỳ vọng: KHÔNG có dòng nào.

-- ═════════ 9. Quản trị viên hiện có + dữ liệu thử còn sót ═════════
-- (a) Phải đúng những người bạn mong đợi, không hơn.
select a.user_id, u.email, a.note, a.created_at
from public.admin_users a left join auth.users u on u.id = a.user_id
order by a.created_at;

-- (b) Trước/sau khi chạy security_and_rls.test.sql: KỲ VỌNG 0 dòng ở cả ba truy vấn (không trùng id thử, không sót).
select 'auth.users' as noi, count(*) as so_dong from auth.users
 where email like '%@example.invalid' or id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2')
union all
select 'public.stories', count(*) from public.stories where id in ('test-story', 'anon-hack', 'user-hack')
union all
select 'public.admin_users (id thử)', count(*) from public.admin_users
 where user_id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2');

-- ═════════ 10. (Tham khảo) Vì sao đối tượng mới mặc định có quyền cho anon/authenticated ═════════
select defaclrole::regrole as nguoi_tao, defaclnamespace::regnamespace as schema, defaclobjtype as loai, defaclacl as acl_mac_dinh
from pg_default_acl order by 1, 2, 3;
