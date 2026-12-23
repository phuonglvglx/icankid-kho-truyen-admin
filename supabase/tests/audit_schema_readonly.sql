-- KIỂM TOÁN TRẠNG THÁI THẬT CỦA DATABASE – CHỈ ĐỌC (toàn câu SELECT; không tạo/sửa/xóa gì, không gọi hàm có tác dụng phụ).
--
-- Cách chạy: Supabase Dashboard → SQL Editor. Dán TỪNG MỤC (mỗi mục là MỘT câu truy vấn, kết thúc bằng dấu ;) rồi Run.
-- SQL Editor chỉ hiển thị kết quả của câu CUỐI trong phần được chạy, nên đừng dán cả file một lần.
-- Gửi kết quả (che email nếu có) để đối chiếu với mã nguồn. Bổ sung cho supabase/tests/audit_readonly.sql
-- (mục 6 quyền schema, 7 schema phơi ra API, 9 danh sách admin, 10 default ACL nằm ở file đó).
--
-- Mọi cột "ket_qua" là SO SÁNH với kỳ vọng suy ra từ mã nguồn migration 01–06; "ĐÚNG" chỉ có nghĩa là khớp kỳ vọng.

-- ## 0. Bối cảnh (phiên bản, vai trò đang chạy)
select current_user as vai_tro_dang_chay, current_setting('server_version') as phien_ban_postgres, now() as thoi_diem;

-- ## 1. Mọi bảng / view trong schema public: RLS bật hay tắt
select c.relname as ten,
       case c.relkind when 'r' then 'bảng' when 'p' then 'bảng phân vùng' when 'v' then 'VIEW' when 'm' then 'MATVIEW' when 'f' then 'foreign' end as loai,
       c.relrowsecurity as rls_bat,
       c.relforcerowsecurity as rls_force,
       pg_get_userbyid(c.relowner) as chu_so_huu,
       c.reltuples::bigint as so_dong_uoc_tinh,
       case when c.relkind in ('v', 'm', 'f') then 'XEM XÉT – view/matview có thể bỏ qua RLS'
            when c.relrowsecurity then 'ĐÚNG (RLS bật)'
            else 'LỖI – RLS tắt' end as ket_qua
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
order by c.relname;

-- ## 2. Mọi policy RLS trong public (kỳ vọng: admin_users_select_own + *_admin_all cho 5 bảng nội dung; Bước 5 KHÔNG có policy)
select p.tablename, p.policyname, p.permissive, p.roles::text as vai_tro, p.cmd, p.qual as dieu_kien_using, p.with_check,
       case
         when p.tablename = 'admin_users' and p.policyname = 'admin_users_select_own' and p.cmd = 'SELECT' and p.roles::text = '{authenticated}' then 'ĐÚNG'
         when p.tablename in ('stories', 'story_versions', 'story_pages', 'story_blocks', 'story_images')
              and p.policyname = p.tablename || '_admin_all' and p.roles::text = '{authenticated}'
              and p.qual ilike '%is_admin()%' and p.with_check ilike '%is_admin()%' then 'ĐÚNG'
         when p.tablename in ('access_groups', 'group_stories', 'child_sessions', 'rate_limits') then 'LỖI – bảng Bước 5 không được có policy (chỉ service_role truy cập)'
         else 'XEM XÉT – policy ngoài thiết kế (policy cộng gộp kiểu OR: một policy rộng là đủ mở dữ liệu)'
       end as ket_qua
from pg_policies p
where p.schemaname = 'public'
order by p.tablename, p.policyname;

-- ## 3a. Quyền mức BẢNG của anon / authenticated / service_role trên mọi bảng public (đã tính cả quyền thừa kế qua PUBLIC)
select c.relname as ten, r.rl as vai_tro,
       coalesce((select string_agg(pv, ',' order by pv)
                   from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) pv
                  where has_table_privilege(r.rl, c.oid, pv)), '(không có quyền nào)') as quyen_thuc_te,
       case
         when r.rl = 'anon' then
           case when has_table_privilege(r.rl, c.oid, 'SELECT') or has_table_privilege(r.rl, c.oid, 'INSERT') or has_table_privilege(r.rl, c.oid, 'UPDATE')
                     or has_table_privilege(r.rl, c.oid, 'DELETE') or has_table_privilege(r.rl, c.oid, 'TRUNCATE')
                then 'LỖI – anon có quyền trên bảng' else 'ĐÚNG (anon không có quyền)' end
         when r.rl = 'authenticated' and c.relname in ('access_groups', 'group_stories', 'child_sessions', 'rate_limits') then
           case when has_table_privilege(r.rl, c.oid, 'SELECT') or has_table_privilege(r.rl, c.oid, 'INSERT') or has_table_privilege(r.rl, c.oid, 'UPDATE')
                     or has_table_privilege(r.rl, c.oid, 'DELETE') or has_table_privilege(r.rl, c.oid, 'TRUNCATE')
                then 'LỖI – authenticated có quyền trên bảng Bước 5' else 'ĐÚNG (không có quyền)' end
         when r.rl = 'authenticated' and c.relname = 'admin_users' then
           case when has_table_privilege(r.rl, c.oid, 'SELECT') and not (has_table_privilege(r.rl, c.oid, 'INSERT') or has_table_privilege(r.rl, c.oid, 'UPDATE')
                     or has_table_privilege(r.rl, c.oid, 'DELETE') or has_table_privilege(r.rl, c.oid, 'TRUNCATE'))
                then 'ĐÚNG (chỉ SELECT)' else 'LỖI – kỳ vọng chỉ SELECT' end
         when r.rl = 'authenticated' then
           case when has_table_privilege(r.rl, c.oid, 'TRUNCATE') then 'LỖI – có TRUNCATE (không bị RLS chặn)'
                when has_table_privilege(r.rl, c.oid, 'SELECT') and has_table_privilege(r.rl, c.oid, 'INSERT')
                     and has_table_privilege(r.rl, c.oid, 'UPDATE') and has_table_privilege(r.rl, c.oid, 'DELETE') then 'ĐÚNG (S/I/U/D, RLS giới hạn ở admin)'
                else 'XEM XÉT' end
         else 'service_role: bỏ qua RLS, giữ quyền mặc định – không có kỳ vọng ràng buộc'
       end as ket_qua
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated'), ('service_role')) r(rl)
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
order by c.relname, r.rl;

-- ## 3b. ACL thô của từng bảng (xem chính xác ai được cấp gì, kể cả vai trò lạ)
select c.relname as ten, c.relacl::text as acl
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
order by c.relname;

-- ## 3c. Quyền mức CỘT được cấp riêng (kỳ vọng: không có dòng nào)
select c.relname as bang, a.attname as cot, a.attacl::text as acl_cot
from pg_attribute a
join pg_class c on c.oid = a.attrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped and a.attacl is not null
order by c.relname, a.attname;

-- ## 3d. Quyền trên SEQUENCE trong public của anon / authenticated / service_role
select c.relname as sequence, r.rl as vai_tro,
       has_sequence_privilege(r.rl, c.oid, 'USAGE') as usage_,
       has_sequence_privilege(r.rl, c.oid, 'SELECT') as select_,
       has_sequence_privilege(r.rl, c.oid, 'UPDATE') as update_,
       case when r.rl = 'anon' and (has_sequence_privilege(r.rl, c.oid, 'USAGE') or has_sequence_privilege(r.rl, c.oid, 'UPDATE'))
            then 'XEM XÉT – anon có quyền sequence' else 'ok' end as ket_qua
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated'), ('service_role')) r(rl)
where n.nspname = 'public' and c.relkind = 'S'
order by c.relname, r.rl;
-- (Không có dòng nào = schema public không có sequence: các bảng dự án dùng uuid/text, không dùng serial → bình thường.)

-- ## 4. Bucket story-images có tồn tại không, có riêng tư không
select b.id, b.name, b.public as cong_khai, b.file_size_limit, b.allowed_mime_types, b.created_at,
       case when b.public = false and b.file_size_limit = 10485760
                 and b.allowed_mime_types @> array['image/png', 'image/jpeg', 'image/webp'] and cardinality(b.allowed_mime_types) = 3 then 'ĐÚNG (riêng tư, 10 MB, png/jpeg/webp)'
            when b.public then 'LỖI – BUCKET CÔNG KHAI'
            else 'XEM XÉT – riêng tư nhưng giới hạn khác thiết kế' end as ket_qua
from storage.buckets b
where b.id = 'story-images'
union all
select 'story-images', null, null, null, null, null, 'LỖI/THIẾU – bucket story-images KHÔNG tồn tại (migration 04 chưa áp dụng?)'
where not exists (select 1 from storage.buckets where id = 'story-images');

-- ## 5a. Mọi policy của storage.objects (và storage.buckets): chạm story-images, hay áp dụng cho MỌI bucket?
select p.tablename, p.policyname, p.permissive, p.roles::text as vai_tro, p.cmd, p.qual as dieu_kien_using, p.with_check,
       case
         when p.policyname in ('story_images_objects_admin_select', 'story_images_objects_admin_insert', 'story_images_objects_admin_update', 'story_images_objects_admin_delete')
              and p.tablename = 'objects' and p.roles::text = '{authenticated}'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%story-images%'
              and (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%is_admin()%' then 'ĐÚNG (policy thiết kế, admin-only)'
         when (coalesce(p.qual, '') || coalesce(p.with_check, '')) ilike '%story-images%' then 'LỖI/XEM XÉT – chạm story-images nhưng không giống policy thiết kế'
         when (coalesce(p.qual, '') || coalesce(p.with_check, '')) not ilike '%bucket_id%' then 'XEM XÉT – áp dụng cho MỌI bucket (có thể mở cả story-images)'
         else 'bucket khác (không liên quan)'
       end as ket_qua
from pg_policies p
where p.schemaname = 'storage'
order by p.tablename, p.policyname;

-- ## 5b. Kỳ vọng đủ 4 policy admin cho story-images: select, insert, update, delete (cột co_khong = 'CÓ' hoặc 'THIẾU')
select e.policyname, case when exists (select 1 from pg_policies p where p.schemaname = 'storage' and p.tablename = 'objects' and p.policyname = e.policyname)
                          then 'CÓ' else 'THIẾU' end as co_khong
from (values ('story_images_objects_admin_select'), ('story_images_objects_admin_insert'),
             ('story_images_objects_admin_update'), ('story_images_objects_admin_delete')) e(policyname);

-- ## 5c. RLS và quyền của anon/authenticated trên storage.objects / storage.buckets
select c.relname as bang, c.relrowsecurity as rls_bat, r.rl as vai_tro,
       coalesce((select string_agg(pv, ',' order by pv)
                   from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) pv
                  where has_table_privilege(r.rl, c.oid, pv)), '(không có)') as quyen_thuc_te
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join (values ('anon'), ('authenticated')) r(rl)
where n.nspname = 'storage' and c.relname in ('objects', 'buckets')
order by c.relname, r.rl;
-- (Quyền mức bảng của Storage do nền tảng Supabase quản lý nên anon/authenticated thường có sẵn; việc chặn dựa vào RLS + policy ở 5a.)

-- ## 6a. Hàm của dự án: tồn tại không + quyền EXECUTE từng vai trò, so với kỳ vọng từ migration 01–06
-- exp_* : true/false = kỳ vọng; null = không ràng buộc (service_role giữ quyền mặc định với hàm admin_*).
with expected(signature, buoc, exp_anon, exp_auth, exp_svc) as (
  values
    ('public.is_admin()',                                           '02', false, true,  null::boolean),
    ('public.admin_save_draft(text,text,text,jsonb)',               '03', false, true,  null),
    ('public.admin_publish(text)',                                  '03', false, true,  null),
    ('public.admin_unpublish(text)',                                '03', false, true,  null),
    ('public.admin_reset_draft_to_published(text)',                 '03', false, true,  null),
    ('private.copy_version_content(uuid,uuid)',                     '03', false, true,  null),
    ('public.svc_is_admin(uuid)',                                   '05', false, false, true),
    ('public.svc_child_session_context(text)',                      '05', false, false, true),
    ('public.svc_create_child_session(text,text,text,integer)',     '05/06', false, false, true),
    ('public.svc_validate_child_session(text)',                      '05', false, false, true),
    ('public.svc_revoke_child_session(text)',                       '05', false, false, true),
    ('public.svc_child_list_stories(text)',                          '05', false, false, true),
    ('public.svc_child_get_story(text,text)',                       '05', false, false, true),
    ('public.svc_child_authorize_images(text,text[])',              '05', false, false, true),
    ('public.svc_create_access_group(text,text)',                   '05', false, false, true),
    ('public.svc_reset_group_code(uuid,text)',                      '05', false, false, true),
    ('public.admin_list_access_groups()',                           '05', false, true,  null),
    ('public.admin_rename_access_group(uuid,text)',                 '05', false, true,  null),
    ('public.admin_set_access_group_status(uuid,text)',             '05', false, true,  null),
    ('public.admin_revoke_group_sessions(uuid)',                    '05', false, true,  null),
    ('public.admin_list_group_sessions(uuid)',                      '05', false, true,  null),
    ('public.admin_revoke_child_session(uuid)',                     '05', false, true,  null),
    ('public.admin_delete_access_group(uuid)',                      '05', false, true,  null),
    ('public.admin_get_group_stories(uuid)',                        '05', false, true,  null),
    ('public.admin_set_group_stories(uuid,text,text[])',            '05', false, true,  null),
    ('public.svc_prune_expired()',                                  '06', false, false, true)
)
select e.signature as ham, e.buoc as migration,
       (to_regprocedure(e.signature) is not null) as ton_tai,
       p.prosecdef as security_definer,
       p.proconfig::text as cau_hinh_search_path,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_exec,
       p.proacl::text as acl_tho,
       case
         when p.oid is null then 'THIẾU – hàm chưa tồn tại'
         when has_function_privilege('anon', p.oid, 'EXECUTE') <> e.exp_anon
           or has_function_privilege('authenticated', p.oid, 'EXECUTE') <> e.exp_auth
           or (e.exp_svc is not null and has_function_privilege('service_role', p.oid, 'EXECUTE') <> e.exp_svc) then 'LỖI – quyền EXECUTE khác kỳ vọng'
         else 'ĐÚNG'
       end as ket_qua
from expected e
left join pg_proc p on p.oid = to_regprocedure(e.signature)
order by e.buoc, e.signature;

-- ## 6b. Mọi hàm KHÁC trong public/private không nằm trong danh sách trên (kể cả quá tải/chữ ký cũ còn sót, ví dụ bản cũ có p_ip_hash)
select n.nspname as schema, p.proname as ham, pg_get_function_identity_arguments(p.oid) as tham_so, p.prosecdef as security_definer,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_exec,
       case when has_function_privilege('anon', p.oid, 'EXECUTE') and p.prosecdef then 'LỖI – SECURITY DEFINER mà anon gọi được'
            when has_function_privilege('anon', p.oid, 'EXECUTE') then 'XEM XÉT – anon gọi được (set_updated_at là hàm trigger nên vô hại)'
            else 'ok' end as ket_qua
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private') and p.prokind = 'f'
  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  and (n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')') not in (
    'public.is_admin()', 'public.admin_save_draft(p_story_id text, p_title text, p_description text, p_pages jsonb)',
    'public.admin_publish(p_story_id text)', 'public.admin_unpublish(p_story_id text)',
    'public.admin_reset_draft_to_published(p_story_id text)', 'private.copy_version_content(p_from uuid, p_to uuid)')
  and p.proname not like 'svc\_%' and p.proname not like 'admin\_%'
order by n.nspname, p.proname;
-- (Dòng nào hiện ở đây là hàm ngoài thiết kế Bước 4–6; set_updated_at là hàm trigger của migration 01 nên được phép có mặt.)

-- ## 6c. Các hàm svc_* / admin_* thực tế (theo TÊN, kể cả chữ ký lạ) – để thấy cả bản cũ của svc_create_child_session nếu còn
select n.nspname as schema, p.proname as ham, pg_get_function_identity_arguments(p.oid) as tham_so,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role_exec,
       case when count(*) over (partition by n.nspname, p.proname) > 1
            then 'XEM XÉT – có NHIỀU chữ ký cùng tên (có thể là bản cũ còn sót; kiểm tra quyền của từng bản)'
            else 'ok' end as ket_qua
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'private') and (p.proname like 'svc\_%' or p.proname like 'admin\_%' or p.proname = 'is_admin')
order by p.proname, 3;

-- ## 7. Bảng Bước 4 và Bước 5: tồn tại không, RLS bật không
select e.bang, e.buoc,
       (to_regclass('public.' || e.bang) is not null) as ton_tai,
       c.relrowsecurity as rls_bat,
       case when c.oid is null then 'THIẾU – bảng chưa tồn tại'
            when c.relrowsecurity then 'ĐÚNG (tồn tại, RLS bật)'
            else 'LỖI – tồn tại nhưng RLS tắt' end as ket_qua
from (values ('admin_users', '01-02'), ('stories', '01-02'), ('story_versions', '01-02'), ('story_pages', '01-02'),
             ('story_blocks', '01-02'), ('story_images', '01-02'),
             ('access_groups', '05'), ('group_stories', '05'), ('child_sessions', '05'), ('rate_limits', '05')) e(bang, buoc)
left join pg_class c on c.oid = to_regclass('public.' || e.bang)
order by e.buoc, e.bang;

-- ## 8a. TIỀN ĐIỀU KIỆN của migration 05/06: phụ thuộc có sẵn không
select 'hàm public.set_updated_at() (05 cần cho trigger)' as dieu_kien, (to_regprocedure('public.set_updated_at()') is not null) as dap_ung
union all
select 'bảng public.stories (05 tham chiếu khóa ngoại)', (to_regclass('public.stories') is not null)
union all
select 'stories.id kiểu text (khớp group_stories.story_id text)',
       exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'stories' and column_name = 'id' and data_type = 'text')
union all
select 'gen_random_uuid() dùng được (Postgres ≥ 13 hoặc pgcrypto)', (to_regprocedure('gen_random_uuid()') is not null)
union all
select 'role service_role tồn tại (05/06 cấp EXECUTE cho nó)', exists (select 1 from pg_roles where rolname = 'service_role');

-- ## 8b. XUNG ĐỘT TÊN: đối tượng mà 05/06 sắp tạo có đang tồn tại sẵn không (kỳ vọng: KHÔNG có dòng nào nếu chưa áp dụng 05)
-- 05 dùng "create table/index" KHÔNG có "if not exists": nếu tên đã tồn tại, migration 05 sẽ báo lỗi và (nếu chạy trong 1 giao dịch) không để lại gì.
select 'relation (bảng/index)' as loai, c.relname as ten, c.relkind::text as ky_hieu_loai
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('access_groups', 'group_stories', 'child_sessions', 'rate_limits',
      'group_stories_story_idx', 'child_sessions_group_active_idx', 'child_sessions_expires_idx', 'child_sessions_revoked_idx', 'rate_limits_updated_idx')
union all
select 'trigger', t.tgname, 'public.' || c.relname
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and t.tgname = 'access_groups_set_updated_at' and not t.tgisinternal
union all
select 'hàm svc_/admin_ Bước 5', p.proname, pg_get_function_identity_arguments(p.oid)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and (p.proname like 'svc\_%' or p.proname like 'admin\_%access%' or p.proname like 'admin\_%group%' or p.proname = 'admin_revoke_child_session');

-- ## 8c. Dữ liệu hiện có mà 05/06 KHÔNG được đụng (chỉ đếm; 05/06 không sửa các bảng này)
select 'public.stories' as bang, count(*) as so_dong from public.stories
union all select 'public.story_versions', count(*) from public.story_versions
union all select 'public.story_pages', count(*) from public.story_pages
union all select 'public.story_blocks', count(*) from public.story_blocks
union all select 'public.story_images', count(*) from public.story_images
union all select 'public.admin_users', count(*) from public.admin_users
union all select 'storage.objects (story-images)', count(*) from storage.objects where bucket_id = 'story-images';

-- ## 8d. Lịch sử migration (chỉ có nếu bạn từng dùng Supabase CLI). Bước 1: xem có bảng lịch sử không.
select to_regclass('supabase_migrations.schema_migrations') as bang_lich_su_migration;
-- Nếu kết quả KHÔNG null, chạy tiếp câu dưới (bỏ dấu -- ở đầu dòng):
-- select version, name from supabase_migrations.schema_migrations order by version;

-- ## 8e. Giao dịch/ khóa đang chạy (để chọn thời điểm áp dụng migration; migration 05/06 chỉ tạo đối tượng mới nên khóa rất ngắn)
select count(*) filter (where state = 'active') as dang_chay, count(*) filter (where state = 'idle in transaction') as giao_dich_treo
from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid();
