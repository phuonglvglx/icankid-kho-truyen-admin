-- Kho truyện ICANKid – Bước 6A: bảo vệ bất biến xuất bản ở tầng database.
--
-- BẤT BIẾN:  stories.status = 'published'  KHI VÀ CHỈ KHI  tồn tại story_versions (story_id, kind = 'published').
--
-- Vì sao cần: migration 02 cho admin quyền INSERT/UPDATE/DELETE trực tiếp trên stories và story_versions (grant + chính sách
-- "for all ... is_admin()"), nên một lệnh REST sai hoặc một lỗi code sau này có thể làm lệch hai vế. Hiện chỉ admin_publish
-- (migration 03, dòng 148) và admin_unpublish (dòng 171) giữ bất biến, và chỉ khi được gọi đúng.
--
-- CƠ CHẾ: hai CONSTRAINT TRIGGER "DEFERRABLE INITIALLY DEFERRED" (kiểm tra khi COMMIT, không phải sau từng lệnh):
--   stories_publish_invariant          AFTER INSERT OR UPDATE OF status                       ON public.stories
--   story_versions_publish_invariant   AFTER INSERT OR UPDATE OF kind, story_id OR DELETE     ON public.story_versions
-- Cả hai dùng chung MỘT hàm private.enforce_story_publish_invariant(). Chỉ trạng thái CUỐI của transaction được kiểm tra, nên các
-- thứ tự thao tác hiện có vẫn hợp lệ: admin_publish (xóa bản published cũ → chèn bản mới → đặt status), admin_unpublish (xóa bản
-- published → đặt status), seed.sql (chèn truyện 'published' trước, bản published sau, trong cùng một khối DO).
-- Lệch → ngoại lệ 23514 (check_violation) và toàn bộ transaction bị hủy.
--
-- TƯƠNG THÍCH (đã đọc lại migration 03):
--   admin_save_draft / admin_reset_draft_to_published chỉ chạm bản NHÁP và stories.updated_at (không có status trong SET) nên không
--   làm phát sinh kiểm tra trạng thái; các sự kiện trên dòng nháp nếu có thì vẫn qua vì kiểm tra chỉ xem trạng thái hiện tại.
--
-- THIẾT KẾ QUYỀN:
--   * KHÔNG SECURITY DEFINER: hàm chạy bằng quyền người commit (admin theo RLS migration 02; service_role/postgres bỏ qua RLS).
--   * Hàm trigger KHÔNG gọi hàm nào khác và chỉ đọc public.stories / public.story_versions, nên người ghi KHÔNG cần USAGE trên schema
--     "private" (migration 03 chỉ cấp USAGE đó cho authenticated, không cấp cho service_role) và không cần EXECUTE hàm nào khác.
--   * PUBLIC, anon và authenticated KHÔNG có EXECUTE hàm trigger: migration chạy `revoke all ... from public, anon, authenticated` và
--     không cấp lại. Chủ sở hữu hàm (vai trò chạy migration, thường là postgres) VẪN có EXECUTE theo cơ chế mặc định của PostgreSQL
--     (chủ sở hữu luôn giữ quyền với đối tượng của mình). Migration này không đổi và không kiểm quyền của các vai trò khác (ví dụ
--     service_role). Cấu hình trên đủ vì Postgres chỉ kiểm EXECUTE lúc TẠO trigger, không phải lúc trigger chạy; hàm RETURNS trigger
--     cũng không gọi trực tiếp được bằng SQL. Giả định này được kiểm bằng test (supabase/tests/story_publish_invariant.test.sql);
--     nếu sai trên project của bạn, cách khắc phục: grant execute ... to authenticated.
--   * Không đổi quyền hay RLS của bất kỳ bảng nào; không sửa migration 01–07.
--
-- GIỚI HẠN ĐÃ BIẾT:
--   * Không kiểm tra hồi tố các hàng cũ đang lệch (nếu có): chỉ các thay đổi mới bị kiểm tra (xem NOTICE ở cuối migration).
--   * Chủ bảng/superuser vẫn có thể tắt trigger (ALTER TABLE ... DISABLE TRIGGER, session_replication_role); vai trò authenticated thì không.
--   * Lỗi xuất hiện lúc COMMIT. Người sửa dữ liệu tay phải ghép các lệnh liên quan trong MỘT transaction.
--
-- HOÀN TÁC (chỉ xóa đối tượng của migration 08; chạy theo đúng thứ tự: trigger trước, hàm sau):
--   drop trigger if exists story_versions_publish_invariant on public.story_versions;
--   drop trigger if exists stories_publish_invariant on public.stories;
--   drop function if exists private.enforce_story_publish_invariant();
--   -- (nếu đã áp dụng bằng Supabase CLI: đối chiếu `supabase migration list`, dùng `supabase migration repair --status reverted 20261208000008`;
--   --  kiểm cú pháp bằng `supabase migration repair --help` ở phiên bản CLI của bạn)

create or replace function private.enforce_story_publish_invariant()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ids       text[] := '{}';
  v_id        text;
  v_status    text;
  v_published boolean;
begin
  if tg_table_schema <> 'public' then
    raise exception 'enforce_story_publish_invariant: chỉ dùng cho bảng trong schema public (nhận: %.%)', tg_table_schema, tg_table_name
      using errcode = 'P0001';
  end if;

  -- Các truyện bị ảnh hưởng. Dùng IF (không dùng CASE) để không bao giờ chạm vào NEW trong DELETE hay OLD trong INSERT.
  if tg_table_name = 'stories' then
    v_ids := array[new.id];
  elsif tg_table_name = 'story_versions' then
    if tg_op in ('INSERT', 'UPDATE') then
      v_ids := v_ids || new.story_id;
    end if;
    if tg_op in ('DELETE', 'UPDATE') then
      v_ids := v_ids || old.story_id; -- UPDATE đổi story_id: kiểm cả truyện CŨ lẫn truyện MỚI
    end if;
  else
    raise exception 'enforce_story_publish_invariant: bảng không được hỗ trợ: %', tg_table_name using errcode = 'P0001';
  end if;

  foreach v_id in array v_ids loop
    select status into v_status from public.stories where id = v_id;
    if not found then
      continue; -- truyện đã bị xóa (các phiên bản bị xóa kéo theo): không còn gì để kiểm
    end if;
    select exists (select 1 from public.story_versions where story_id = v_id and kind = 'published') into v_published;
    if (v_status = 'published') is distinct from v_published then
      raise exception 'Truyện "%": trạng thái "%" không khớp với việc %có bản xuất bản. Hãy dùng admin_publish / admin_unpublish.',
        v_id, v_status, case when v_published then '' else 'không ' end
        using errcode = '23514';
    end if;
  end loop;

  return null; -- AFTER trigger: giá trị trả về bị bỏ qua
end;
$$;

-- PUBLIC, anon và authenticated không có EXECUTE (chủ sở hữu hàm vẫn có theo cơ chế mặc định của PostgreSQL; xem "THIẾT KẾ QUYỀN").
-- Không cấp lại cho vai trò nào.
revoke all on function private.enforce_story_publish_invariant() from public, anon, authenticated;

create constraint trigger stories_publish_invariant
  after insert or update of status on public.stories
  deferrable initially deferred
  for each row execute function private.enforce_story_publish_invariant();

create constraint trigger story_versions_publish_invariant
  after insert or update of kind, story_id or delete on public.story_versions
  deferrable initially deferred
  for each row execute function private.enforce_story_publish_invariant();

-- ───────────── Tự kiểm tra cấu hình (lỗi → migration dừng; dưới Supabase CLI là hủy cả migration) ─────────────
-- Dùng IF ... RAISE thay vì ASSERT để không phụ thuộc cấu hình plpgsql.check_asserts.
do $$
declare
  v_lech integer;
begin
  -- hàm: tồn tại, không SECURITY DEFINER; PUBLIC, anon và authenticated không có EXECUTE (chủ sở hữu vẫn có theo cơ chế mặc định)
  if to_regprocedure('private.enforce_story_publish_invariant()') is null then
    raise exception 'Thiếu hàm private.enforce_story_publish_invariant()' using errcode = 'P0001';
  end if;
  if (select prosecdef from pg_proc where oid = 'private.enforce_story_publish_invariant()'::regprocedure) then
    raise exception 'enforce_story_publish_invariant không được là SECURITY DEFINER' using errcode = 'P0001';
  end if;
  if has_function_privilege('anon', 'private.enforce_story_publish_invariant()', 'EXECUTE')
     or has_function_privilege('authenticated', 'private.enforce_story_publish_invariant()', 'EXECUTE') then
    raise exception 'anon/authenticated đang có EXECUTE hàm trigger (đã revoke nhưng quyền mặc định vẫn còn?)' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.oid = 'private.enforce_story_publish_invariant()'::regprocedure and a.grantee = 0
  ) then
    raise exception 'PUBLIC đang có EXECUTE hàm trigger' using errcode = 'P0001';
  end if;

  -- schema private: anon KHÔNG có USAGE (đúng như migration 03); migration này không đổi quyền schema
  if has_schema_privilege('anon', 'private', 'USAGE') then
    raise exception 'anon đang có USAGE trên schema private' using errcode = 'P0001';
  end if;

  -- hai trigger: là constraint trigger, hoãn tới COMMIT, đang bật, gọi đúng hàm, gắn đúng bảng
  if (select count(*) from pg_trigger t
       where t.tgname in ('stories_publish_invariant', 'story_versions_publish_invariant')
         and t.tgconstraint <> 0 and t.tgdeferrable and t.tginitdeferred and t.tgenabled = 'O'
         and t.tgfoid = 'private.enforce_story_publish_invariant()'::regprocedure) <> 2 then
    raise exception 'Hai constraint trigger phải tồn tại, DEFERRABLE INITIALLY DEFERRED, đang bật, gọi đúng hàm' using errcode = 'P0001';
  end if;
  if (select tgrelid from pg_trigger where tgname = 'stories_publish_invariant') is distinct from 'public.stories'::regclass
     or (select tgrelid from pg_trigger where tgname = 'story_versions_publish_invariant') is distinct from 'public.story_versions'::regclass then
    raise exception 'Constraint trigger gắn sai bảng' using errcode = 'P0001';
  end if;

  -- migration này không được đổi quyền/RLS bảng hiện hữu (kiểm trạng thái mà migration 02 đã thiết lập)
  if not has_table_privilege('authenticated', 'public.stories', 'UPDATE')
     or has_table_privilege('anon', 'public.stories', 'SELECT')
     or has_table_privilege('anon', 'public.story_versions', 'SELECT')
     or not (select relrowsecurity from pg_class where oid = 'public.stories'::regclass)
     or not (select relrowsecurity from pg_class where oid = 'public.story_versions'::regclass) then
    raise exception 'Quyền/RLS của stories hoặc story_versions khác với migration 02: dừng để kiểm tra (migration 08 không đổi chúng)' using errcode = 'P0001';
  end if;

  -- THÔNG BÁO (không chặn): các hàng ĐANG lệch từ trước, mà trigger sẽ không tự sửa
  select count(*) into v_lech
    from public.stories s
   where (s.status = 'published') <> exists (select 1 from public.story_versions v where v.story_id = s.id and v.kind = 'published');
  if v_lech > 0 then
    raise notice 'CẢNH BÁO: có % truyện ĐANG lệch giữa stories.status và bản xuất bản. Trigger chỉ chặn thay đổi MỚI; hãy xem và sửa các truyện này (admin_publish / admin_unpublish).', v_lech;
  else
    raise notice 'Kiểm kê: không có truyện nào đang lệch giữa stories.status và bản xuất bản.';
  end if;
end $$;
