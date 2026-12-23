-- HOÀN TÁC migration 20261208000007_pdf_sources.sql (nguồn PDF của truyện).
--
-- File này KHÔNG nằm trong supabase/migrations/ nên Supabase CLI không bao giờ tự áp dụng nó. Chạy TAY, chỉ khi cần.
--
-- AN TOÀN:
--   * Toàn bộ nằm trong MỘT câu lệnh DO duy nhất → nguyên tử bất kể công cụ chạy xử lý nhiều câu lệnh thế nào: nếu bước chặn
--     (bucket còn tệp) báo lỗi thì KHÔNG có lệnh drop nào được chạy; nếu một drop lỗi thì cả khối bị hủy.
--   * Idempotent: dùng IF EXISTS; chạy lại sau khi đã hoàn tác một phần (hoặc toàn bộ) là an toàn và không báo lỗi.
--   * Chỉ đụng các đối tượng do migration 07 tạo. KHÔNG đụng bucket "story-images", KHÔNG đụng chính sách story_images_objects_*,
--     KHÔNG đụng bất kỳ bảng/hàm nào khác, KHÔNG xóa bất kỳ truyện nào.
--   * KHÔNG xóa bucket "story-pdfs" và KHÔNG xóa tệp (xem bước cuối).
--
-- THỨ TỰ (trong khối DO bên dưới):
--   0. CHẶN nếu bucket "story-pdfs" còn tệp.
--   1. Xóa đủ ba chính sách Storage của story-pdfs (gỡ mọi đường truy cập trước).
--   2. Xóa hai hàm quản trị mới.
--   3. Xóa bảng story_sources (ba chính sách của bảng bị xóa theo bảng).
--
-- NẾU ĐÃ ÁP DỤNG BẰNG SUPABASE CLI và cần chạy lại migration 07 sau này: đối chiếu `supabase migration list`, rồi đánh dấu bằng
-- `supabase migration repair --status reverted 20261208000007` (kiểm cú pháp bằng `supabase migration repair --help` ở phiên bản CLI
-- của bạn trước khi dùng). Nếu đã áp dụng cả migration 08 (bất biến xuất bản): 08 không phụ thuộc 07 nên không bắt buộc gỡ trước,
-- nhưng nên gỡ theo thứ tự ngược (08 rồi 07) nếu cần gỡ cả hai.
--
-- BƯỚC CUỐI (làm TAY sau khi chạy xong khối DO): xóa bucket "story-pdfs" bằng Dashboard (Storage) hoặc Storage API, CHỈ KHI bucket
-- rỗng. Không có lệnh SQL cho bước này vì Storage chặn xóa trực tiếp bảng của nó (và việc xóa hàng trong storage.objects bằng SQL
-- không xóa tệp thật, chỉ để lại tệp mồ côi).

do $$
declare
  v_files integer;
  v_rows  bigint;
begin
  -- 0. CHẶN: bucket còn tệp thì dừng NGAY, chưa xóa gì (xóa bảng/chính sách rồi mới thấy tệp mồ côi thì khó xử lý).
  select count(*) into v_files from storage.objects where bucket_id = 'story-pdfs';
  if v_files > 0 then
    raise exception 'Bucket "story-pdfs" còn % tệp: hãy xóa hết tệp bằng Dashboard (Storage → story-pdfs) hoặc Storage API rồi chạy lại. CHƯA XÓA GÌ CẢ.', v_files
      using errcode = 'P0001';
  end if;

  -- Thông báo (không chặn): số dòng siêu dữ liệu nguồn PDF sẽ mất khi xóa bảng. Truyện thì không mất.
  if to_regclass('public.story_sources') is not null then
    execute 'select count(*) from public.story_sources' into v_rows;
    raise notice 'Sẽ xóa bảng public.story_sources (% dòng siêu dữ liệu nguồn PDF). Không xóa truyện nào.', v_rows;
  end if;

  -- 1. Ba chính sách Storage của story-pdfs (đúng tên của migration 07; không đụng chính sách nào khác).
  drop policy if exists story_pdfs_objects_admin_select on storage.objects;
  drop policy if exists story_pdfs_objects_admin_insert on storage.objects;
  drop policy if exists story_pdfs_objects_admin_delete on storage.objects;

  -- 2. Hai hàm quản trị (không phụ thuộc bảng).
  drop function if exists public.admin_set_story_status(text, text);
  drop function if exists public.admin_create_story(text, text, text, text, text);

  -- 3. Bảng nguồn PDF.
  drop table if exists public.story_sources;

  raise notice 'Đã hoàn tác migration 07 (chính sách Storage, hai hàm, bảng story_sources). Bucket "story-pdfs" CHƯA bị xóa: làm tay bằng Dashboard/Storage API khi rỗng.';
end $$;
