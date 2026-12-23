-- Kho truyện ICANKid – Bước 4: bucket ảnh RIÊNG TƯ và chính sách truy cập.
--
-- - Bucket KHÔNG công khai: không có URL cố định, không lưu URL trong database (chỉ lưu đường dẫn).
-- - Chỉ admin đọc/ghi/xóa được. Ảnh cho bé xem sẽ đi qua cơ chế ký URL ngắn hạn ở Bước 5.
-- - Tải lên bị giới hạn loại và dung lượng ngay ở phía server.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-images', 'story-images', false, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public             = false,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy story_images_objects_admin_select on storage.objects
  for select to authenticated
  using (bucket_id = 'story-images' and (select public.is_admin()));

create policy story_images_objects_admin_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'story-images' and (select public.is_admin()));

create policy story_images_objects_admin_update on storage.objects
  for update to authenticated
  using (bucket_id = 'story-images' and (select public.is_admin()))
  with check (bucket_id = 'story-images' and (select public.is_admin()));

create policy story_images_objects_admin_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'story-images' and (select public.is_admin()));
