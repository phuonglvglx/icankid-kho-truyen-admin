-- Kho truyện ICANKid – Bước 4: quyền quản trị và Row Level Security.
--
-- Nguyên tắc: MẶC ĐỊNH TỪ CHỐI. Chỉ tài khoản có dòng trong public.admin_users mới đọc/ghi được dữ liệu quản trị.
-- Quyền được kiểm tra ở phía database; ẩn nút hay ẩn route ở frontend KHÔNG phải là biện pháp bảo vệ.
-- Quyền đọc bản xuất bản cho trẻ (qua mã truy cập) được làm ở Bước 5, KHÔNG mở công khai ở đây.

-- ───────────── is_admin() ─────────────
-- SECURITY DEFINER để đọc được admin_users bất kể RLS; search_path rỗng để chống chiếm quyền qua schema giả.
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.admin_users where user_id = auth.uid());
$$;

revoke all on function public.is_admin() from public, anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- ───────────── bật RLS ─────────────
alter table public.admin_users    enable row level security;
alter table public.stories        enable row level security;
alter table public.story_versions enable row level security;
alter table public.story_pages    enable row level security;
alter table public.story_blocks   enable row level security;
alter table public.story_images   enable row level security;

-- ───────────── quyền ở mức bảng (lớp bảo vệ thứ hai bên cạnh RLS) ─────────────
-- Supabase mặc định cấp toàn quyền cho anon/authenticated trên bảng mới: thu hồi hết rồi cấp lại tối thiểu.
revoke all on public.admin_users, public.stories, public.story_versions, public.story_pages,
              public.story_blocks, public.story_images from anon, authenticated;

-- admin_users: chỉ được ĐỌC (và RLS giới hạn ở dòng của chính mình). Không ai qua API ghi được.
grant select on public.admin_users to authenticated;

-- Các bảng nội dung: anon không có quyền gì; authenticated có quyền, nhưng RLS chỉ cho admin thật sự.
grant select, insert, update, delete on
  public.stories, public.story_versions, public.story_pages, public.story_blocks, public.story_images
  to authenticated;

-- ───────────── chính sách ─────────────
-- Người dùng chỉ thấy dòng của chính mình (để giao diện biết mình có phải admin); KHÔNG có chính sách
-- insert/update/delete nào → không ai tự cấp quyền admin được từ trình duyệt.
create policy admin_users_select_own on public.admin_users
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy stories_admin_all on public.stories
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy story_versions_admin_all on public.story_versions
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy story_pages_admin_all on public.story_pages
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy story_blocks_admin_all on public.story_blocks
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy story_images_admin_all on public.story_images
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
