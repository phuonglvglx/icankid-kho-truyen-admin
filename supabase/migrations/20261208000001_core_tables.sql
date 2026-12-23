-- Kho truyện ICANKid – Bước 4: bảng dữ liệu cốt lõi.
--
-- Mô hình giữ nguyên hành vi Bước 3: mỗi truyện có MỘT bản nháp và (tùy chọn) MỘT bản xuất bản, tách biệt.
--   stories ──< story_versions (kind = 'draft' | 'published', tối đa 1 mỗi loại)
--                  └──< story_pages ──< story_blocks
-- Chưa bật RLS ở file này: xem 20261208000002_admin_and_rls.sql (cả hai phải được áp dụng cùng nhau).

-- ───────────── tiện ích: tự cập nhật updated_at ─────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ───────────── quản trị viên ─────────────
-- Danh sách tài khoản (trong auth.users) được phép quản trị. Chỉ thêm/xóa được từ Dashboard hoặc SQL Editor,
-- KHÔNG có đường nào từ trình duyệt (xem RLS và GRANT ở file 02).
create table public.admin_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

-- ───────────── truyện ─────────────
create table public.stories (
  -- slug dùng trực tiếp trong URL (/story/:id), giữ nguyên định dạng của dữ liệu demo
  id          text primary key check (id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  category    text not null check (category in ('animals', 'lessons', 'adventure', 'fairy-tale')),
  -- đường dẫn ảnh bìa: ảnh tĩnh của ứng dụng ("/illustrations/…") hoặc đường dẫn trong bucket story-images
  cover_image text not null check (length(cover_image) between 1 and 500),
  -- 'published' khi và chỉ khi có bản xuất bản (do các hàm admin_publish / admin_unpublish giữ nhất quán)
  status      text not null default 'draft' check (status in ('draft', 'processing', 'review', 'published')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index stories_status_idx on public.stories (status);

-- ───────────── phiên bản nội dung: bản nháp / bản xuất bản ─────────────
create table public.story_versions (
  id           uuid primary key default gen_random_uuid(),
  story_id     text not null references public.stories (id) on delete cascade,
  kind         text not null check (kind in ('draft', 'published')),
  title        text not null check (length(btrim(title)) > 0 and length(title) <= 200),
  description  text not null default '' check (length(description) <= 2000),
  -- chỉ bản xuất bản có thời điểm xuất bản
  published_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- tối đa một bản nháp và một bản xuất bản cho mỗi truyện
  constraint story_versions_one_per_kind unique (story_id, kind),
  constraint story_versions_published_at_matches_kind check ((kind = 'published') = (published_at is not null))
);

create table public.story_pages (
  id          uuid primary key default gen_random_uuid(),
  version_id  uuid not null references public.story_versions (id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint story_pages_unique_number unique (version_id, page_number)
);

create table public.story_blocks (
  id         uuid primary key default gen_random_uuid(),
  page_id    uuid not null references public.story_pages (id) on delete cascade,
  sort_order integer not null check (sort_order >= 0),
  type       text not null check (type in ('text', 'image')),
  content    text check (length(content) <= 20000),
  -- ĐƯỜNG DẪN lưu trữ, không bao giờ là URL công khai:
  --   bắt đầu bằng "/"  → ảnh tĩnh của ứng dụng (ví dụ "/illustrations/s1-1.svg")
  --   ngược lại         → đối tượng trong bucket riêng tư story-images (ví dụ "uploads/<uuid>.webp")
  image_path text check (length(image_path) <= 500),
  alt        text not null default '' check (length(alt) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_blocks_unique_order unique (page_id, sort_order),
  constraint story_blocks_shape check (
    (type = 'text'  and content is not null and image_path is null) or
    (type = 'image' and content is null and image_path is not null and length(btrim(image_path)) > 0)
  )
);
-- tra cứu "ảnh nào đang được dùng" khi dọn ảnh
create index story_blocks_image_path_idx on public.story_blocks (image_path) where type = 'image';

-- ───────────── ảnh do admin tải lên (siêu dữ liệu của đối tượng trong Storage) ─────────────
create table public.story_images (
  path       text primary key check (path ~ '^uploads/[A-Za-z0-9._-]+$'),
  name       text not null check (length(name) between 1 and 255),
  mime_type  text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp')),
  size_bytes bigint not null check (size_bytes > 0),
  width      integer not null check (width > 0),
  height     integer not null check (height > 0),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index story_images_created_at_idx on public.story_images (created_at desc);

-- ───────────── trigger updated_at ─────────────
create trigger stories_set_updated_at        before update on public.stories        for each row execute function public.set_updated_at();
create trigger story_versions_set_updated_at before update on public.story_versions for each row execute function public.set_updated_at();
create trigger story_pages_set_updated_at    before update on public.story_pages    for each row execute function public.set_updated_at();
create trigger story_blocks_set_updated_at   before update on public.story_blocks   for each row execute function public.set_updated_at();
