-- Kho truyện ICANKid – Bước 4: các thao tác NGUYÊN TỬ trên bản nháp / bản xuất bản.
--
-- Mỗi hàm chạy trong MỘT transaction: hoặc xong hết hoặc không đổi gì, nên bản xuất bản không bao giờ ở trạng
-- thái nửa vời. Chạy bằng quyền của người gọi (SECURITY INVOKER) nên RLS vẫn áp dụng; ngoài ra mỗi hàm tự kiểm tra
-- is_admin() lần nữa. Lưu bản nháp (admin_save_draft) KHÔNG BAO GIỜ đụng tới bản xuất bản.

-- Schema nội bộ, không được PostgREST phơi ra API.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- Sao chép toàn bộ trang + khối của một phiên bản sang phiên bản khác.
create or replace function private.copy_version_content(p_from uuid, p_to uuid)
returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  with src_pages as (
    select id, page_number from public.story_pages where version_id = p_from
  ), new_pages as (
    insert into public.story_pages (version_id, page_number)
    select p_to, page_number from src_pages
    returning id, page_number
  )
  insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt)
  select np.id, b.sort_order, b.type, b.content, b.image_path, b.alt
  from public.story_blocks b
  join src_pages sp on sp.id = b.page_id
  join new_pages np on np.page_number = sp.page_number;
$$;

revoke all on function private.copy_version_content(uuid, uuid) from public, anon, authenticated;
grant execute on function private.copy_version_content(uuid, uuid) to authenticated;

-- ───────────── Lưu BẢN NHÁP ─────────────
-- p_title / p_description / p_pages = NULL nghĩa là giữ nguyên.
-- p_pages: [{ "blocks": [{ "type": "text|image", "content": "…", "image_path": "…", "alt": "…" }] }]
--   page_number = vị trí trong mảng (từ 1); sort_order = vị trí của khối trong trang (từ 0).
create or replace function public.admin_save_draft(
  p_story_id    text,
  p_title       text,
  p_description text,
  p_pages       jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_draft uuid;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;
  if p_pages is not null and jsonb_typeof(p_pages) <> 'array' then
    raise exception 'Dữ liệu trang không hợp lệ.' using errcode = '22023';
  end if;

  -- khóa dòng truyện: các thao tác trên cùng một truyện được xếp hàng, không xen kẽ
  perform 1 from public.stories where id = p_story_id for update;
  if not found then
    raise exception 'Không tìm thấy truyện này.' using errcode = 'P0002';
  end if;

  select id into v_draft from public.story_versions where story_id = p_story_id and kind = 'draft';
  if v_draft is null then
    insert into public.story_versions (story_id, kind, title, description)
    values (p_story_id, 'draft', coalesce(nullif(btrim(p_title), ''), 'Chưa đặt tên'), coalesce(p_description, ''))
    returning id into v_draft;
  else
    update public.story_versions
       set title       = coalesce(nullif(btrim(p_title), ''), title),
           description = coalesce(p_description, description)
     where id = v_draft;
  end if;

  if p_pages is not null then
    delete from public.story_pages where version_id = v_draft; -- xóa luôn các khối (ON DELETE CASCADE)
    with pages as (
      select t.ord::integer as page_number, t.elem
      from jsonb_array_elements(p_pages) with ordinality as t(elem, ord)
    ), new_pages as (
      insert into public.story_pages (version_id, page_number)
      select v_draft, page_number from pages
      returning id, page_number
    )
    insert into public.story_blocks (page_id, sort_order, type, content, image_path, alt)
    select np.id,
           (b.ord - 1)::integer,
           b.elem ->> 'type',
           b.elem ->> 'content',
           b.elem ->> 'image_path',
           coalesce(b.elem ->> 'alt', '')
    from new_pages np
    join pages p on p.page_number = np.page_number
    cross join lateral jsonb_array_elements(coalesce(p.elem -> 'blocks', '[]'::jsonb)) with ordinality as b(elem, ord);
  end if;

  update public.stories set updated_at = now() where id = p_story_id;
end;
$$;

-- ───────────── XUẤT BẢN: thay bản xuất bản bằng bản sao của bản nháp ─────────────
create or replace function public.admin_publish(p_story_id text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_draft  uuid;
  v_pub    uuid;
  v_blocks integer;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;

  perform 1 from public.stories where id = p_story_id for update;
  if not found then
    raise exception 'Không tìm thấy truyện này.' using errcode = 'P0002';
  end if;

  select id into v_draft from public.story_versions where story_id = p_story_id and kind = 'draft';
  if v_draft is null then
    raise exception 'Truyện chưa có bản nháp để xuất bản.' using errcode = 'P0001';
  end if;

  select count(*) into v_blocks
  from public.story_blocks b join public.story_pages p on p.id = b.page_id
  where p.version_id = v_draft;
  if v_blocks = 0 then
    raise exception 'Không thể xuất bản: truyện chưa có nội dung.' using errcode = 'P0001';
  end if;

  -- thay thế nhất quán: xóa bản cũ rồi dựng bản mới, tất cả trong một transaction
  delete from public.story_versions where story_id = p_story_id and kind = 'published';

  insert into public.story_versions (story_id, kind, title, description, published_at)
  select story_id, 'published', title, description, now()
  from public.story_versions where id = v_draft
  returning id into v_pub;

  perform private.copy_version_content(v_draft, v_pub);

  update public.stories set status = 'published', updated_at = now() where id = p_story_id;
end;
$$;

-- ───────────── GỠ XUẤT BẢN: bé không đọc được nữa, bản nháp giữ nguyên ─────────────
create or replace function public.admin_unpublish(p_story_id text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;

  perform 1 from public.stories where id = p_story_id for update;
  if not found then
    raise exception 'Không tìm thấy truyện này.' using errcode = 'P0002';
  end if;

  delete from public.story_versions where story_id = p_story_id and kind = 'published';
  update public.stories
     set status = case when status = 'published' then 'draft' else status end,
         updated_at = now()
   where id = p_story_id;
end;
$$;

-- ───────────── CHUYỂN VỀ NHÁP: bản nháp = bản sao của bản xuất bản (bản xuất bản không đổi) ─────────────
create or replace function public.admin_reset_draft_to_published(p_story_id text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_pub   uuid;
  v_draft uuid;
begin
  if not public.is_admin() then
    raise exception 'Bạn không có quyền quản trị.' using errcode = '42501';
  end if;

  perform 1 from public.stories where id = p_story_id for update;
  if not found then
    raise exception 'Không tìm thấy truyện này.' using errcode = 'P0002';
  end if;

  select id into v_pub from public.story_versions where story_id = p_story_id and kind = 'published';
  if v_pub is null then
    raise exception 'Truyện này chưa từng xuất bản nên không có bản để lấy lại.' using errcode = 'P0001';
  end if;

  delete from public.story_versions where story_id = p_story_id and kind = 'draft';

  insert into public.story_versions (story_id, kind, title, description)
  select story_id, 'draft', title, description
  from public.story_versions where id = v_pub
  returning id into v_draft;

  perform private.copy_version_content(v_pub, v_draft);

  update public.stories set updated_at = now() where id = p_story_id;
end;
$$;

-- ───────────── quyền thực thi: chỉ người đã đăng nhập (và is_admin() kiểm tra tiếp bên trong) ─────────────
revoke all on function public.admin_save_draft(text, text, text, jsonb)  from public, anon, authenticated;
revoke all on function public.admin_publish(text)                        from public, anon, authenticated;
revoke all on function public.admin_unpublish(text)                      from public, anon, authenticated;
revoke all on function public.admin_reset_draft_to_published(text)       from public, anon, authenticated;

grant execute on function public.admin_save_draft(text, text, text, jsonb) to authenticated;
grant execute on function public.admin_publish(text)                       to authenticated;
grant execute on function public.admin_unpublish(text)                     to authenticated;
grant execute on function public.admin_reset_draft_to_published(text)      to authenticated;
