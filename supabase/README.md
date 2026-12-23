# Supabase – Kho truyện ICANKid

Thư mục này chứa mọi thứ cần để dựng phần máy chủ: migration, dữ liệu mẫu và bộ kiểm thử bảo mật.

```
supabase/
  migrations/   file SQL áp dụng THEO THỨ TỰ (05 = mã truy cập nhóm cho bé, 06 = gia cố giới hạn tốc độ + dọn dữ liệu, 09 = két mã nhóm: lưu mã dạng mã hóa để admin xem lại, 10 = nhật ký xem mã)
  functions/    9 Edge Function (Deno) cho phần của bé + tạo nhóm/đặt lại mã/xem mã
  seed.sql      (tùy chọn) nạp 9 truyện mẫu, idempotent, không ghi đè
  tests/        security_and_rls.test.sql, child_access.test.sql, group_code_vault.test.sql, admin_audit_log.test.sql – kiểm thử RLS/quyền/phiên/nhóm/két mã (transaction, ROLLBACK)
```

## Mô hình dữ liệu

```
auth.users ──< admin_users            (ai là quản trị viên; chỉ ghi được từ Dashboard / SQL Editor)
stories ──< story_versions            (kind = 'draft' | 'published', tối đa 1 mỗi loại cho mỗi truyện)
              └──< story_pages ──< story_blocks
story_images                          (siêu dữ liệu ảnh trong bucket riêng tư "story-images")
```

- **Bản nháp và bản xuất bản là hai phiên bản riêng** của cùng một truyện. Lưu nháp không đụng bản xuất bản.
- Ghi bản nháp / xuất bản / gỡ / đặt lại đều qua hàm SQL **nguyên tử** (`admin_save_draft`, `admin_publish`,
  `admin_unpublish`, `admin_reset_draft_to_published`): chạy trong một transaction, bản xuất bản không bao giờ nửa vời.
- Ảnh chỉ lưu **đường dẫn** (`/illustrations/…` cho ảnh tĩnh của app, `uploads/<uuid>.<ext>` cho ảnh trong Storage),
  không bao giờ lưu URL công khai.

## Bảo mật (RLS)

| Đối tượng | anon (chưa đăng nhập) | Đã đăng nhập, không phải admin | Admin |
|---|---|---|---|
| `admin_users` | không có quyền | chỉ thấy dòng của mình, **không ghi được** | chỉ thấy dòng của mình, **không ghi được** |
| `stories`, `story_versions`, `story_pages`, `story_blocks`, `story_images` | không có quyền | thấy 0 dòng, không ghi được | đọc/ghi đầy đủ |
| Hàm `admin_*` | không gọi được | gọi được nhưng bị từ chối (42501) | gọi được |
| Bucket `story-images` | không thấy, không ghi | không thấy, không ghi | đọc/ghi/xóa |

- "Admin" = có dòng trong `public.admin_users`, được kiểm tra **ở database** bằng `public.is_admin()`.
- Không có chính sách ghi nào cho `admin_users` → **không ai tự cấp quyền admin được qua API** (kể cả admin).
- Bé **không có quyền nào trên database**. Bé chỉ gọi được Edge Function; function kiểm tra phiên rồi đọc bằng `service_role`
  (xem phần "Mã truy cập nhóm" bên dưới).

## Thiết lập từng bước

### 1. Áp dụng migration
Supabase Dashboard → **SQL Editor** → **New query**. Dán nội dung từng file trong `migrations/` **theo thứ tự 01 → 06**
và bấm **Run** (mỗi file một lần; chỉ chạy file chưa chạy, **không sửa file cũ đã chạy**). Hoặc dùng Supabase CLI: `supabase link --project-ref <ref>` rồi `supabase db push`.

### 2. TẮT đăng ký công khai (quan trọng)
Supabase Auth mặc định cho phép bất kỳ ai tự đăng ký qua API. Ứng dụng không có nút đăng ký, nhưng API vẫn mở nếu
không tắt. Vào **Authentication → Sign In / Providers** (tên mục có thể khác chút tùy phiên bản Dashboard):
- Tắt **Allow new users to sign up**.
- Giữ nhà cung cấp **Email** ở trạng thái bật.

(Ngay cả khi ai đó đăng ký được, họ cũng **không có quyền gì** vì RLS chỉ cho admin; tắt đăng ký là lớp bảo vệ thêm.)

### 3. Tạo tài khoản admin đầu tiên
1. **Authentication → Users → Add user → Create new user**.
2. Nhập email của bạn và một **mật khẩu mạnh, duy nhất**; tích **Auto Confirm User**; bấm **Create user**.
3. **SQL Editor**, chạy (thay email của bạn):
   ```sql
   insert into public.admin_users (user_id, note)
   select id, 'Quản trị viên đầu tiên' from auth.users where email = 'EMAIL_CUA_BAN@example.com';
   ```
4. Kiểm tra đúng **một** dòng, đúng người:
   ```sql
   select u.email, a.created_at from public.admin_users a join auth.users u on u.id = a.user_id;
   ```
Chỉ làm bước này ở Dashboard/SQL Editor (quyền `postgres`). Từ trình duyệt không có cách nào thêm admin.

### 4. Kết nối ứng dụng
Lấy ở **Project Settings → API** (hoặc nút **Connect**): **Project URL** và khóa **anon public** (hoặc *Publishable key*).
Tạo `.env` ở thư mục gốc dự án (xem `.env.example`):
```
VITE_DATA_SOURCE=supabase
VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=<anon / publishable key>
```
**Không bao giờ** dùng khóa `service_role` / `secret`. Ứng dụng từ chối khóa đó và `npm run build` sẽ dừng.
Nếu lỡ dán khóa bí mật vào đâu đó: coi như đã lộ, vào **Project Settings → API** để đổi (rotate) khóa.

Khởi động lại `npm run dev` (bắt buộc sau khi đổi `.env`), mở `/admin` → trang đăng nhập.

### 5. Kiểm tra bucket ảnh
**Storage** → bucket `story-images` phải ở trạng thái **Private** (migration 04 tạo sẵn và ép `public = false`).

### 6. (Tùy chọn) Nạp truyện mẫu
SQL Editor → dán `seed.sql` → Run. Truyện đã tồn tại thì bị bỏ qua, không ghi đè. Tạo lại bằng
`node scripts/generate-seed-sql.mjs` nếu sửa dữ liệu mẫu.

### 7. Chạy bộ kiểm thử bảo mật
Trên một project Supabase **dùng để thử** (khuyến nghị không phải production), SQL Editor → dán
`tests/security_and_rls.test.sql` → Run. Script chạy trong một transaction và **ROLLBACK** ở cuối, không để lại dữ liệu.
Chạy xong không báo lỗi `ASSERT` nghĩa là tất cả kiểm tra đạt. Nếu `INSERT INTO auth.users` bị từ chối ở phiên bản của bạn,
tạo hai người dùng ở Dashboard rồi thay hai UUID trong script.

## Mã truy cập nhóm cho bé (Bước 5)

### Cách hoạt động
```
Bé nhập mã ──> Edge Function create-child-session ──> HMAC(pepper, mã) so với access_groups.code_hash
                                                  └─> cấp token ngẫu nhiên 256 bit; DB chỉ lưu HMAC(pepper, token)
Mọi yêu cầu sau ──> header x-child-session ──> function băm token, kiểm tra trong DB:
                    chưa thu hồi · chưa hết hạn · code_version khớp · nhóm đang "active"
Ảnh ──> issue-story-image-url ──> DB xác nhận ảnh thuộc BẢN XUẤT BẢN của truyện nhóm được xem ──> signed URL ~5 phút
```
- **Pepper** (`CODE_PEPPER`) chỉ nằm ở Edge Function Secrets: không có trong frontend, database hay mã nguồn.
  Riêng `code_hash` (HMAC + pepper) không dò ngược ra mã nếu không có pepper — và đó vẫn là thứ DUY NHẤT dùng để xác thực mã của bé. Nhưng từ migration 09 database còn giữ
  `code_cipher` (bản mã AES-GCM) để admin xem lại, nên khả năng đọc lại mã phụ thuộc **cả bản mã LẪN `CODE_VAULT_KEY`**: lộ database mà không lộ khóa thì không đọc được mã; lộ **cả hai**
  (database/service_role + Edge Function Secrets) thì đọc được mã của MỌI nhóm.
- Mã thô (10 ký tự, ~49 bit entropy, bỏ các ký tự dễ nhầm) hiện ngay lúc tạo nhóm / đặt lại mã. API danh sách (`admin_list_access_groups`) **không bao giờ** trả mã, hash hay bản mã.
- **Két mã (migration 09)**: để admin xem lại mã, Edge Function còn lưu `access_groups.code_cipher` = **AES-256-GCM(mã)** bằng khóa `CODE_VAULT_KEY`
  (chỉ nằm trong Edge Function Secrets, KHÁC `CODE_PEPPER`; không có trong frontend, database hay log). Không bao giờ lưu mã dạng văn bản thuần.
  Đăng nhập của bé **không đổi**: vẫn chỉ so HMAC(pepper, mã) với `code_hash`. Chỉ function `admin-get-group-code` (JWT admin + `is_admin()` trong database)
  giải mã, **từng nhóm một**, và chỉ trả khi HMAC(mã đã giải) khớp `code_hash` hiện tại. Bản mã gắn với `code_hash` (AAD) nên chép sang nhóm khác hoặc để lại sau khi đổi mã đều không giải được.
  Nhóm tạo trước migration 09 không có bản mã → giao diện báo "Mã cũ không thể khôi phục" và cho đặt lại mã.
- **Nhật ký xem mã (migration 10)**: mỗi lần admin xem mã THÀNH CÔNG, function ghi một dòng `code_viewed` (người xem = user id lấy từ JWT đã xác minh, KHÔNG nhận từ client; nhóm;
  thời điểm do database đặt) vào bảng `admin_audit_log` **trước khi** trả mã. Ghi thất bại → 503 `audit_unavailable` và **không trả mã** (chỉ việc xem mã bị chặn; tạo/đặt lại mã không đổi).
  Bảng không chứa mã/hash/bản mã/khóa. **Không vai trò API nào** (kể cả `service_role`) INSERT/SELECT/UPDATE/DELETE/TRUNCATE trực tiếp được: đường ghi duy nhất là hàm `svc_record_code_view`
  (`SECURITY DEFINER`, `search_path` rỗng, chỉ `service_role` được EXECUTE, tự kiểm người xem là admin thật và nhóm có thật, cố định `event`, thời điểm do database đặt). Xem nhật ký bằng SQL Editor (xem cuối migration 10).
  **Phạm vi bảo vệ (nói thẳng):** chống ghi nhật ký giả cho người/nhóm không có thật và chống sửa/xóa/đọc từ phía API; KHÔNG bảo vệ được khi `service_role` hoặc Edge Function Secrets bị lộ hoàn toàn
  (kẻ đó vẫn gọi được hàm cho một admin thật + nhóm thật, và đọc được hash + bản mã trực tiếp mà không để lại dấu vết).
- **Giới hạn nhập sai lưu trong database** (bảng `rate_limits`): xem mục "Giới hạn tốc độ" bên dưới. Nhập đúng **không** xóa bộ đếm sai
  (để kẻ có một mã đúng không "rửa" được lượt thử).
- Mọi lỗi khi nhập mã (sai, nhóm bị khóa, sai định dạng) trả **cùng một phản hồi** 401 `invalid_code` → không biết được nhóm có tồn tại không.
- Đặt lại mã: `code_version` tăng, mọi phiên của **nhóm đó** bị thu hồi; nhóm khác không bị ảnh hưởng. Khóa nhóm cũng thu hồi mọi phiên (mở khóa không khôi phục phiên cũ).
- Bé không bao giờ đọc được: bản nháp, truyện nhóm không được xem, PDF gốc (đường dẫn ảnh phải khớp `uploads/<tên>`, ảnh phải nằm trong bản xuất bản).

### Triển khai
> Bản nâng cấp "xem lại mã" (migration 09 + function `admin-get-group-code`) có quy trình riêng ở mục **"Két mã: áp dụng lên Supabase"** ngay bên dưới.

1. **Migration**: SQL Editor → dán `migrations/20261208000005_child_access.sql` → Run, **rồi** `migrations/20261208000006_rate_limit_hardening.sql` → Run.
   05 **chỉ thêm** bảng/hàm mới (`access_groups`, `group_stories`, `child_sessions`, `rate_limits`, các hàm `svc_*` và `admin_*`).
   06 **thay** hàm `svc_create_child_session` (đổi tham số: bucket thay cho hash IP) và thêm `svc_prune_expired`; không xóa dữ liệu hiện có.
   Đừng triển khai Edge Function mới khi mới áp dụng 05 mà chưa áp dụng 06 (tham số RPC khác nhau).
2. **Secrets** cho Edge Functions (CLI: `supabase login`, `supabase link --project-ref <ref>`):
   ```bash
   supabase secrets set CODE_PEPPER="$(openssl rand -base64 32)"
   supabase secrets set ALLOWED_ORIGINS="https://ten-mien-cua-ban.pages.dev,http://localhost:5173"
   # tùy chọn: SESSION_TTL_SECONDS=86400  SIGNED_URL_TTL_SECONDS=300 (30–600)
   # CLIENT_IP_HEADER: ĐỂ TRỐNG lúc đầu. Chỉ đặt sau khi làm mục "Kiểm chứng header IP" bên dưới.
   ```
   ⚠️ Đổi `CODE_PEPPER` sau này sẽ làm **mọi mã và mọi phiên** mất hiệu lực (phải đặt lại mã từng nhóm).

   **Khóa service** (đầy đủ quyền, **không** được đưa vào frontend). Code KHÔNG giả định tên secret nào có sẵn; nó đọc theo thứ tự
   `ICANKID_SERVICE_KEY` (bạn tự đặt) rồi `SUPABASE_SERVICE_ROLE_KEY` (nền tảng cấp), bỏ qua giá trị rỗng, và kiểm tra loại khóa
   (anon/publishable bị từ chối; JWT phải có `role=service_role`; hoặc dạng `sb_secret_…`). Nếu thiếu/sai, function trả 500 chung và log
   ghi MÃ vấn đề (ví dụ `service_key_missing`, `service_key_wrong_role:ICANKID_SERVICE_KEY`), không bao giờ ghi giá trị khóa.
   - Tài liệu Supabase hiện xếp `SUPABASE_SERVICE_ROLE_KEY` vào nhóm **legacy** (có thể không còn nếu project đã tắt khóa cũ). Trước khi deploy, mở
     Dashboard → Edge Functions → Secrets và Project Settings → API Keys để xem project của bạn đang dùng loại khóa nào.
   - Nếu cần dùng khóa kiểu mới: `supabase secrets set ICANKID_SERVICE_KEY=sb_secret_…`, rồi kiểm tra trên staging (CHƯA XÁC MINH cách `supabase-js 2.120.0` làm việc với khóa này trên project của bạn).
   - Biến `SUPABASE_SECRET_KEYS` (khóa mới do nền tảng cấp) **chưa được hỗ trợ** vì chưa xác nhận được định dạng giá trị.
   - Tên secret tự đặt không được bắt đầu bằng `SUPABASE_` (bị từ chối).
   - `supabase-js` được **ghim chính xác** `2.120.0` (`runtime.ts`, `tsconfig.functions.json`, `package.json`). Khi nâng cấp phải đổi cả ba nơi và kiểm tra lại trên staging.
3. **Deploy 9 function** — dùng `--no-verify-jwt` vì function tự xác thực (mã nhóm / token phiên / JWT admin + `is_admin()`):
   ```bash
   for f in create-child-session validate-child-session revoke-child-session child-list-stories child-get-story \
            issue-story-image-url admin-create-group admin-reset-group-code admin-get-group-code; do
     supabase functions deploy "$f" --no-verify-jwt
   done
   ```
4. **Tạo nhóm đầu tiên**: đăng nhập `/admin` → **Nhóm mã truy cập** → **+ Tạo nhóm** → nhập tên → mã hiện ngay; chép rồi bấm "Tôi đã lưu mã".
   Xem lại mã bất cứ lúc nào: thẻ nhóm → **Xem mã** (cần két mã đã cấu hình). Muốn mã mới → **Đặt lại mã** (mã cũ và mọi phiên của nhóm bị vô hiệu).
5. Mặc định nhóm xem **tất cả truyện đã xuất bản**; muốn giới hạn: **Truyện được xem** → "Chỉ các truyện được chọn".

### Két mã: áp dụng lên Supabase (migration 09 và 10)
**Chưa được chạy trên Supabase thật** trong phiên phát triển (chỉ kiểm cục bộ: xem "Đã kiểm chứng cục bộ"). Làm trên **staging** trước, đúng thứ tự:
1. **Sao lưu** (Dashboard → Database → Backups, hoặc `pg_dump`) trước khi chạy migration trên Production.
2. **Migration**: SQL Editor → dán `migrations/20261208000009_group_code_vault.sql` → Run. Nó: thêm cột `access_groups.code_cipher` (null, có CHECK định dạng);
   thay `svc_create_access_group` / `svc_reset_group_code` bằng bản có tham số `p_code_cipher` (mặc định null → Edge Function cũ gọi 2 tham số vẫn chạy, bản mã = null);
   thêm `svc_get_group_code_cipher` (chỉ `service_role`). **Không đụng** `code_hash`, phiên, truyện; không xóa dữ liệu. Nhóm hiện có giữ nguyên, `code_cipher = null`.
   **Transaction:** migration 09 và 10 (và rollback 10) nằm trong `BEGIN … COMMIT` nên lỗi giữa chừng không để lại trạng thái dở dang; migration 10 khóa bảng (RLS + REVOKE) ngay sau khi tạo và chạy lại được. Nếu
   một câu lỗi khi chạy bằng công cụ giữ phiên (SQL Editor, psql không `ON_ERROR_STOP`), phiên ở trạng thái "aborted": chạy `rollback;` rồi sửa và chạy lại. **Chưa xác minh** cách Supabase CLI (`db push`) và SQL Editor xử lý
   `BEGIN/COMMIT` tường minh bên trong file (các migration 01–08 không dùng); nếu công cụ phàn nàn, báo lại thay vì bỏ transaction.
2b. **Migration nhật ký xem mã**: dán `migrations/20261208000010_admin_audit_log.sql` → Run (SAU 09). Thêm bảng `admin_audit_log` (RLS bật, không policy, MỌI quyền của anon/authenticated/service_role bị thu hồi) và hàm
   `svc_record_code_view` (`SECURITY DEFINER`, `search_path` rỗng, chỉ `service_role` được EXECUTE, tự từ chối nếu người xem không phải admin hoặc nhóm không tồn tại). Phải áp dụng TRƯỚC khi deploy `admin-get-group-code` bản mới.
3. **Sinh khóa và đặt secret** (khóa 32 byte ngẫu nhiên, base64; **tự giữ một bản sao lưu an toàn ngoài Supabase** — mất khóa = mọi mã đã lưu không giải được, phải đặt lại mã):
   ```bash
   supabase secrets set CODE_VAULT_KEY="$(openssl rand -base64 32)"
   ```
   **Định dạng khóa được kiểm NGHIÊM NGẶT** (đúng đầu ra lệnh trên: 44 ký tự, base64 CHUẨN có padding `=`). Bị từ chối (két không dùng được, tạo/đặt lại mã vẫn chạy, log chỉ ghi MÃ lý do, không ghi giá trị khóa): thiếu
   (`vault_key_missing`); khoảng trắng/xuống dòng thừa, dấu ngoặc, base64url (`-` `_`), thiếu/sai padding, ký tự lạ, hoặc không chuẩn tắc (`vault_key_format`); không đúng 32 byte, ví dụ dán hex 64 ký tự
   (`vault_key_length`); khóa bị bộ lọc HEURISTIC coi là yếu — ít hơn 12 giá trị byte khác nhau (gồm toàn một byte), đếm 0,1,2…, lặp tuần hoàn với MỌI chu kỳ 1–16 byte, một nửa khóa (16 byte) toàn cùng một byte,
   hay mật khẩu ASCII rồi base64 (`vault_key_weak`); trùng `CODE_PEPPER` (`vault_key_same_as_pepper`). **Bộ lọc này chỉ loại các sai sót rõ ràng, KHÔNG chứng minh khóa đủ entropy** — hãy luôn sinh khóa bằng
   `openssl rand -base64 32`. Kiểm tra trên 3.000 khóa do lệnh đó sinh (hai lượt): 0 khóa bị từ chối nhầm. Admin thấy thông báo riêng: *chưa đặt khóa* ("Máy chủ chưa cấu hình khóa lưu mã…") khác *khóa đã đặt nhưng không hợp lệ*
   ("Khóa lưu mã không hợp lệ. Hãy kiểm tra cấu hình CODE_VAULT_KEY."); lý do chi tiết (`format`/`length`/`weak`/`same_as_pepper`) chỉ có trong log của Edge Function.
   ⚠️ KHÔNG dùng lại `CODE_PEPPER` làm khóa. ⚠️ Đổi/xóa `CODE_VAULT_KEY` sau này → các bản mã cũ thành "không đọc được" (admin đặt lại mã để lưu bản mới); đăng nhập của bé không bị ảnh hưởng.
   Thiếu/sai khóa: tạo nhóm và đặt lại mã **vẫn chạy** như trước (mã hiện một lần, giao diện ghi rõ "chưa cấu hình khóa lưu mã"); log chỉ ghi mã vấn đề `vault_key_missing_or_invalid`.
4. **Deploy lại ba function** (bản mới nhất của `_shared` đi kèm): `admin-create-group`, `admin-reset-group-code` và **function mới** `admin-get-group-code` (đều `--no-verify-jwt`).
5. **Frontend**: build/deploy bản có nút "Xem mã" SAU khi 2–4 xong (nếu deploy giao diện trước, "Xem mã" báo lỗi tải vì function chưa có).
6. **Kiểm tra** trên staging: tạo nhóm thử → "Xem mã" ra đúng mã vừa hiện → mở cửa sổ ẩn danh nhập mã đó vào được → "Đặt lại mã" → mã mới xem được, mã cũ báo sai.
   Nhật ký: sau mỗi lần "Xem mã" phải có thêm một dòng (`select created_at, actor_user_id, group_id from public.admin_audit_log order by created_at desc limit 5;`);
   thử `admin-get-group-code` bằng JWT người dùng thường → 403 và KHÔNG có dòng mới; tạm đổi tên bảng/hàm nhật ký trên staging để xác nhận "Xem mã" báo lỗi (503) mà không lộ mã.
   SQL: dán `tests/group_code_vault.test.sql`, `tests/admin_audit_log.test.sql` rồi `tests/child_access.test.sql` (đã cập nhật chữ ký hàm) → Run.
7. **Hoàn tác**: `rollbacks/20261208000010_admin_audit_log.down.sql` (xóa bảng nhật ký — **xuất dữ liệu trước** nếu cần giữ bằng chứng) rồi `rollbacks/20261208000009_group_code_vault.down.sql`
   (chạy tay; xóa cột `code_cipher`, trả hai hàm về bản 2 tham số). Đưa Edge Function về bản cũ ngay sau đó.

**Rủi ro còn lại (nói thẳng):** khóa `CODE_VAULT_KEY` và `CODE_PEPPER` cùng nằm trong Edge Function Secrets. Ai đọc được cả secrets lẫn bảng `access_groups` sẽ giải được mã của **mọi** nhóm
(trước migration 09, kẻ chỉ có database vẫn không dò được mã). Vì thế: quyền vào Dashboard/Secrets của project phải được giữ chặt như quyền `service_role`; mã chỉ là mã nhập
(không phải mật khẩu cá nhân) nhưng vẫn là quyền truy cập thư viện của nhóm. Không có xoay khóa tự động: đổi khóa = các bản mã cũ không đọc được (đặt lại mã từng nhóm).
Admin nào cũng xem được mã của mọi nhóm (không có phân quyền theo nhóm); mỗi lần xem có dòng nhật ký (người xem, nhóm, thời điểm) nhưng chưa có giao diện xem nhật ký, chưa có giới hạn tốc độ riêng, chưa tự xóa nhật ký cũ. Mã hiển thị trên màn hình admin nên lộ cho người nhìn qua vai / bộ nhớ đệm trình duyệt đã tắt (`no-store`), mã không được ghi vào localStorage/log.

### Giới hạn tốc độ nhập mã (thiết kế sau SECURITY REVIEW)
Mỗi lần nhập mã được tính vào một **bucket** do Edge Function quyết định và database kiểm tra định dạng (hàm `svc_create_child_session`):

| | Bucket `ip:<HMAC của IP>` | Bucket `global` |
|---|---|---|
| Khi nào | Đã đặt `CLIENT_IP_HEADER` **và** request có IP công cộng hợp lệ ở header đó | Mọi trường hợp còn lại (mặc định, thiếu header, IP không hợp lệ/nội bộ) |
| Lần sai tối đa / 15 phút | 8 | 100 |
| Thời gian khóa | 1, 2, 4 … tối đa 60 phút | 1, 2, 4 … tối đa **10 phút** |
| Phiên mới / giờ | 60 | 1200 |

- **Không tin header IP do client gửi.** Mặc định không header nào được dùng. `CLIENT_IP_HEADER` chấp nhận: `cf-connecting-ip`, `x-real-ip`,
  hoặc `x-forwarded-for:N` (lấy phần tử thứ **N tính từ phải**; phần tử đầu là phần client tự khai nên không bao giờ dùng). Cú pháp khác bị bỏ qua và ghi log.
- **Không có đường né giới hạn bằng cách bỏ/đổi header:** không có IP đáng tin thì request rơi vào bucket `global` (rộng hơn nhưng vẫn có giới hạn),
  không có chuyện "thiếu IP = không giới hạn" hay một khóa `unknown` riêng. IPv6 được gom theo **/64**; địa chỉ nội bộ/loopback/CGNAT bị từ chối.
- **Đánh đổi của chế độ `global`:** một kẻ gửi liên tục mã sai có thể khiến việc nhập mã của **mọi người** bị chặn tối đa 10 phút mỗi đợt (100 lần sai / 15 phút).
  Mã 10 ký tự (~49 bit) vẫn không dò được trong thực tế với hạn mức này. Cách khắc phục đúng: kiểm chứng và bật `CLIENT_IP_HEADER` để giới hạn theo từng IP.
- Các request đồng thời **cùng bucket** được tuần tự hóa bằng advisory lock theo giao dịch trong database, nên không thể vượt hạn mức.
- **Dọn dữ liệu:** ở **mọi** request nhập mã (xác suất 5%, tối đa 500 dòng mỗi lần, một người dọn tại một thời điểm, bỏ qua dòng đang bị khóa) xóa các dòng đã hết ý nghĩa.
  Dòng `fail:` chỉ được tạo khi có lần sai; dòng `ok:` chỉ khi tạo phiên thành công. Chỉ gửi mã sai cũng kích hoạt dọn dẹp.

### Kiểm chứng header IP (làm trên STAGING, trước khi đặt `CLIENT_IP_HEADER`)
Tài liệu Supabase **không** nêu header IP đáng tin cho Edge Functions, và đã có báo cáo `x-forwarded-for` giả mạo được. Vì vậy phải **đo** trên chính project của bạn:
1. Trên staging, deploy **tạm** một function chẩn đoán (**không** thêm vào repo, **không** deploy lên production; xóa ngay sau khi đo):
   ```ts
   Deno.serve((req) => Response.json(Object.fromEntries(["cf-connecting-ip", "x-real-ip", "x-forwarded-for", "forwarded"].map((h) => [h, req.headers.get(h)]))))
   ```
2. Từ **hai mạng khác nhau** (ví dụ Wi-Fi và 4G), gọi **hai lần** mỗi mạng: một lần thường, một lần kèm header giả
   `-H 'cf-connecting-ip: 1.2.3.4' -H 'x-real-ip: 5.6.7.8' -H 'x-forwarded-for: 9.9.9.9'`. So với IP công cộng thật của từng mạng (ví dụ `curl https://api.ipify.org`).
3. Một header chỉ đạt khi: (a) bằng IP thật của mạng đó ở cả hai mạng, **và** (b) không đổi khi bạn gửi giá trị giả (nền tảng ghi đè). Với `x-forwarded-for`,
   tìm vị trí N tính từ phải luôn là IP thật bất kể bạn chèn gì vào đầu danh sách.
4. Đạt → `supabase secrets set CLIENT_IP_HEADER=<giá trị>` trên staging, chạy
   `node --env-file=.env scripts/probe-child-access.mjs --with-rate-limit --expect-ip-limiting`: các mục 15, 19, 20 phải đạt. Rồi lặp lại cho production.
5. Không header nào đạt → **để trống** `CLIENT_IP_HEADER` (chế độ `global`, an toàn nhưng có đánh đổi ở trên). Đừng chọn header "có vẻ đúng".
Kết quả này có thể đổi khi nền tảng đổi cách chuyển tiếp: kiểm tra lại sau khi Supabase thông báo thay đổi hạ tầng.

### Kiểm tra thực tế (bắt buộc trước khi coi là an toàn)
Các kiểm thử dưới đây cần **project Supabase thật** (nên là **staging** trước). Phần chạy được cục bộ xem mục "Đã kiểm chứng cục bộ" bên dưới.
```bash
# a) SQL: ACL, phiên, nhóm, rate limit, dọn dẹp, quyền theo vai trò (transaction + ROLLBACK, không để lại dữ liệu)
#    → SQL Editor, dán supabase/tests/child_access.test.sql → Run (không báo ASSERT là đạt). Cần đã áp dụng migration 05, 06 VÀ 09; két mã: supabase/tests/group_code_vault.test.sql.

# b) Quyền của anon / tài khoản thường trên bảng và hàm mới (chỉ đọc, dùng id không tồn tại)
node --env-file=.env scripts/probe-rls.mjs

# c) Luồng đầy đủ qua API thật: tạo nhóm thử → đăng nhập bằng mã → đọc truyện → ảnh ký → reset/khóa/thu hồi → dọn dẹp
PROBE_ADMIN_EMAIL=... PROBE_ADMIN_PASSWORD=... node --env-file=.env scripts/probe-child-access.mjs

# d) Giới hạn tốc độ (burst đồng thời, mã đúng khi đang bị chặn, giả mạo header IP). CHẶN TẠM nguồn của máy chạy script:
#    đã đặt CLIENT_IP_HEADER (chỉ chặn IP của máy này):
node --env-file=.env scripts/probe-child-access.mjs --with-rate-limit --expect-ip-limiting
#    chưa đặt (chế độ global): sẽ chặn nhập mã của TOÀN BỘ người dùng project tới ~10 phút → chỉ trên staging:
node --env-file=.env scripts/probe-child-access.mjs --with-rate-limit --allow-global-block
```
Script (c)/(d) chỉ tạo/xóa các nhóm tên `probe-<ngẫu nhiên>-…` do chính nó tạo (dọn cả khi lỗi giữa chừng, rồi quét lại theo đúng tiền tố đó), không in mã/token/khóa,
và ghi rõ hạng mục nào **bỏ qua** (không tính là đạt). Không đổi cấu hình giới hạn (các hằng số nằm trong hàm SQL).
Kết quả bài giả mạo header (mục 19) chỉ chứng minh rằng **từ máy chạy script** giá trị giả không tạo bucket mới; nó không cho biết header nào là IP thật.

### Kiểm tra bằng tay (trình duyệt thật, staging)
Đăng nhập `/admin` → **Nhóm mã truy cập**: tạo nhóm, chép mã; mở cửa sổ ẩn danh nhập mã → xem truyện, ảnh hiện; quay lại admin **Đặt lại mã** → cửa sổ ẩn danh
phải bị đưa về trang nhập mã ở lần thao tác kế; nhập mã cũ phải báo sai. Khóa nhóm / thu hồi phiên tương tự.

### Đã kiểm chứng cục bộ (và những gì CHƯA)
Chạy trên máy phát triển, **không** dùng Supabase thật:
- `child_access.test.sql` và `security_and_rls.test.sql` đạt trên **PostgreSQL thật** (PGlite) với migration 01–06 (có mô phỏng các vai trò Supabase và quyền mặc định). Kiểm thử đột biến: cố tình phá từng cơ chế của migration 06 (bỏ advisory lock, dọn dẹp chỉ ở nhánh thành công, không giới hạn lô, không trần khóa, v.v.) thì test **thất bại** đúng chỗ.
- **Migration 09 (két mã) và 10 (nhật ký xem mã)**: áp dụng 01→10 trên PostgreSQL thật (PGlite, vai trò anon/authenticated/service_role và quyền mặc định của Supabase được mô phỏng; schema `auth`/`storage` chỉ là bản giả tối thiểu) rồi `child_access.test.sql`, `group_code_vault.test.sql` và `admin_audit_log.test.sql` đạt; phá thử từng cơ chế (không xóa bản mã khi đặt lại mã, không thu hồi quyền anon, bỏ CHECK định dạng, cấp quyền nhầm; với migration 10 còn: hàm SECURITY INVOKER, trả INSERT cho `service_role`, bỏ `search_path` rỗng, bỏ kiểm tra admin/nhóm, tham chiếu không tiền tố schema…) thì test báo lỗi; lỗi chèn giữa chừng trong migration 09/10 để lại đúng trạng thái trước đó (không dở dang); áp dụng migration 10 mới lên bản nháp cũ đưa về đúng quyền cuối; `rollbacks/…09….down.sql` và `…10….down.sql` chạy được hai lần liên tiếp (hoàn tác 10 không đụng 09). `security_and_rls.test.sql` KHÔNG chạy được trong bản mô phỏng này (cần bảng `storage.objects` thật) nên chưa chạy lại sau migration 09. Mã hóa AES-GCM, kiểm khóa nghiêm ngặt, kiểm HMAC, nhật ký xem mã (fail-closed) và phân quyền admin của function được kiểm bằng `supabase/functions/_shared/codeVault.test.ts` + `handlers.test.ts` (Node, Web Crypto thật). **Chưa chạy trên Supabase thật.**
- `probe-child-access.mjs` chạy với `handlers.ts` thật + PostgreSQL thật sau một cổng HTTP **giả lập** ghi đè / không ghi đè header IP: phát hiện được cổng "yếu" cho phép giả mạo, và dọn dẹp đúng khi tạo nhóm lỗi giữa chừng.
- Bản build chạy trong Chrome thật với CSP bắt buộc thử nghiệm: 0 vi phạm ở chế độ demo (kể cả tải ảnh IndexedDB/`blob:`).

**CHƯA XÁC MINH** (cần project thật): header IP thật của gateway Supabase; hành vi khóa đồng thời qua PostgREST nhiều kết nối (PGlite chỉ có một kết nối); khóa service thực tế của project;
kết nối trình duyệt tới Supabase dưới CSP; `auth.getUser` với JWT hết hạn/bị thu hồi; trạng thái GRANT/bucket/policy trên project đang chạy.

### Content-Security-Policy (đang Report-Only)
`public/_headers` gửi `Content-Security-Policy-Report-Only` (Cloudflare Pages); **chưa chặn gì**. Bật bắt buộc theo thứ tự: staging → mở mọi trang với DevTools Console, không còn
`[Report Only] Refused to …` → đổi tên tiêu đề thành `Content-Security-Policy` → theo dõi → production. Khi bật bắt buộc, thay `https://*.supabase.co` bằng đúng `https://<project-ref>.supabase.co`.
Chính sách dựa trên bản build thật (không script inline, font tự lưu, `blob:`/`data:` cho ảnh). `style-src 'unsafe-inline'` giữ lại trong giai đoạn Report-Only; thử bỏ sau khi quan sát.
Cân nhắc thêm `X-Frame-Options: DENY` nếu bạn không nhúng trang vào nơi khác.

### Giới hạn đã biết (nói thẳng)
- **URL ảnh đã ký vẫn dùng được tới khi hết hạn (~5 phút)** dù phiên đã bị thu hồi / mã đã đổi. Đặt lại mã không thu hồi URL đã cấp.
- Token phiên lưu trong `sessionStorage` của trình duyệt: nếu trang bị XSS thì token đọc được trong tối đa 24 giờ (token không gắn với thiết bị). Phiên admin của Supabase Auth nằm trong `localStorage` (rủi ro tương tự, hậu quả lớn hơn).
  Giảm thiểu hiện có: ứng dụng không render HTML thô, không có `dangerouslySetInnerHTML`, admin thu hồi được ngay. CSP mới ở chế độ **Report-Only** (chưa chặn gì); cookie HttpOnly chưa làm.
- **Chưa kiểm chứng** header IP nào của Supabase đáng tin. Mặc định không tin header nào (bucket `global`); xem mục "Kiểm chứng header IP". Giới hạn theo IP chỉ có hiệu lực sau khi bạn làm bước đó.
- Chế độ `global` cho phép một kẻ gửi mã sai liên tục làm gián đoạn việc nhập mã của mọi người tối đa 10 phút mỗi đợt (xem đánh đổi ở trên).
- Bảng `rate_limits`: mỗi IP (hoặc mỗi dải /64 với IPv6) có sai một lần để lại một dòng tới khi được dọn (15 phút nếu chưa bị khóa). Kẻ có rất nhiều địa chỉ IPv4 thật vẫn tạo được nhiều dòng, nhưng được dọn liên tục (tối đa 500 dòng mỗi lần).
- Mã nhóm là **bí mật dùng chung**: ai có mã đều vào được. Dùng "Đặt lại mã" khi nghi bị lộ.
- Giới hạn tốc độ theo IP: nhiều bé dùng chung mạng (cùng IP) nhập sai nhiều có thể chặn lẫn nhau tạm thời.
- Không có captcha.

## Nhập truyện từ PDF (Bước 6)

Điều kiện: đã áp dụng migration `20261208000007_pdf_sources.sql` (bucket riêng tư `story-pdfs`, bảng `story_sources`, policy Storage chỉ admin) và `20261208000008_story_publish_invariant.sql` (ràng buộc: `stories.status='published'` ⇔ có bản xuất bản, kiểm tra lúc COMMIT). **Bước giao diện không cần thêm migration nào, không đổi migration 01–08.** Rollback của 07: `supabase/rollbacks/20261208000007_pdf_sources.down.sql` (chỉ chạy tay, đọc kỹ trước).
Test SQL: `supabase/tests/pdf_sources.test.sql`, `supabase/tests/story_publish_invariant.test.sql` (chạy trong SQL Editor; mỗi file có ghi chú ROLLBACK).

Luồng ứng dụng (`src/services/pdfImportService.ts`) dùng đúng các quyền hiện có, **không** dùng `service_role`:
1. `admin_create_story` (truyện `processing`) → 2. tải PDF lên `story-pdfs` → 3. `INSERT story_sources` → 4. tải từng ảnh lên `story-images` + dòng `story_images` → 5. `admin_save_draft` → 6. đặt `stories.cover_image` → 7. `admin_set_story_status('review')`. Lỗi ở bước nào thì hoàn tác ngược (xem README gốc).

### Kiểm tra trên Supabase THẬT trước khi tin (chưa được làm trong phiên phát triển)
Bộ kiểm thử trình duyệt chỉ chạy với **backend giả lập** (`e2e/`), nên các điểm sau chỉ kiểm được bằng tài khoản admin thật trên bản staging/production của bạn:
1. Đăng nhập admin → *Thêm truyện* → chọn PDF nhỏ (vài trang, có chữ + 1–2 hình) → *Phân tích* → *Tạo truyện*. Kỳ vọng: mở được Preview Editor, hình hiện ra.
2. Dashboard Storage: `story-pdfs/sources/<uuid>.pdf` có đúng 1 tệp; bucket vẫn **Private**; `story-images` có ảnh. Bảng `story_sources` có 1 dòng (sha256, page_count…).
3. Preview Editor → **Mở PDF gốc** mở được (URL ký ngắn hạn). Thử mở đường dẫn công khai `/storage/v1/object/public/story-pdfs/...` → phải bị từ chối.
4. Đổi ảnh bìa sang một hình khác → lưu được. Thử *Xuất bản* khi bìa không thuộc truyện → phải bị chặn.
5. Xuất bản → vào bằng mã nhóm của bé (nhóm được phép xem truyện này): thấy truyện + bìa + hình, **không** thấy PDF. Truyện chưa xuất bản không hiện với bé.
6. Thử lỗi thật: PDF > 20 MB, tệp đổi đuôi `.pdf` nhưng không phải PDF, rút mạng giữa chừng → không để lại truyện/tệp thừa (kiểm tra Storage và bảng `stories`).
7. Xóa thử một truyện ở trạng thái `processing` (truyện nhập dở dang: danh sách → “Xem trạng thái” → “Xóa truyện đang xử lý”) → PDF gốc trong `story-pdfs` cũng mất.

**Dọn truyện thử sau khi kiểm tra** (làm trên giao diện, không cần SQL):
1. Truyện đã xuất bản: Preview Editor → “Gỡ khỏi thư viện” (truyện về trạng thái `draft`). Truyện không có nút xóa khi còn đang xuất bản.
2. Truyện `draft`/`review`: cuối trang Preview Editor → “Xóa truyện” → xác nhận. **PDF gốc trong `story-pdfs` bị xóa cùng truyện** (đồng thời dòng `story_sources`, các phiên bản và gán nhóm bị xóa theo). Nhóm thử tạo cho phép thử → xóa ở “Nhóm mã truy cập”.
3. Ảnh của truyện **không** bị xóa ngay. Ở trang Tổng quan, bấm “Dọn ảnh không dùng”: ảnh không còn nằm trong bản nháp/bản xuất bản/ảnh bìa của truyện nào sẽ bị xóa, nhưng ảnh tải lên **dưới 10 phút** luôn được giữ lại → nếu danh sách trống, chờ đủ 10 phút rồi bấm lại.
4. Kiểm tra lại trong Dashboard: `story-pdfs` không còn tệp của truyện thử; `story-images` và bảng `story_images` không còn ảnh của truyện thử.

### Giới hạn đã biết của phần PDF (nói thẳng)
- Chưa chạy với Supabase thật: RLS/Storage policy/RPC của migration 07/08 chỉ được kiểm bằng test SQL của bạn (đã đạt) và bằng mock trong trình duyệt; **mock không thay thế kiểm tra thật**.
- Máy chủ chỉ ký ảnh nằm trong **bản xuất bản** của truyện bé được xem → ảnh bìa phải là hình có trong truyện (giao diện và `validatePublish` bắt buộc điều này; không đổi migration).
- Không có OCR: PDF quét chỉ lấy được ảnh trang, admin gõ lại chữ. Phiên bản chữ trích ra phụ thuộc thứ tự chữ trong PDF (PDF nhiều cột/trang trí có thể phải sửa tay).
- Xóa truyện **ngoài ứng dụng** (SQL/Dashboard) không tự xóa tệp trong `story-pdfs`/`story-images`: có thể còn tệp mồ côi (xem tệp `story_sources` không còn dòng tương ứng). Xóa truyện từ giao diện thì **PDF gốc** được dọn cùng truyện; **ảnh** không dùng được dọn bằng chức năng “Dọn ảnh không dùng” (có ân hạn 10 phút).
- Nén/đọc PDF chạy trong trình duyệt của admin (60 trang, tối đa 3 phút, 150 ảnh); PDF rất nặng trên máy yếu có thể chậm. Worker pdf.js phục vụ cùng nguồn (tệp `pdf.worker.min-*.mjs` ~1,3 MB, tải khi cần). CSP hiện chỉ Report-Only (`vercel.json`, `public/_headers`). Worker cùng nguồn được `script-src 'self'` bao phủ; nhưng pdf.js có thể dùng WebAssembly để giải mã ảnh JPEG2000/JBIG2 và việc đó cần `'wasm-unsafe-eval'` — **chưa kiểm chứng** khi CSP bị bật bắt buộc. Trước khi chuyển CSP sang chặn, hãy thử nhập PDF thật trên staging và xem báo cáo vi phạm.
- Chưa có hạn mức dung lượng cho `story-pdfs`/`story-images` ngoài giới hạn mỗi tệp; gói miễn phí có dung lượng Storage hữu hạn.

## Chưa làm
- Chuyển dữ liệu local lên Supabase: **không** tự động. Dữ liệu local vẫn nguyên trong trình duyệt; dùng `seed.sql` để có nội dung mẫu.
- Giọng đọc (TTS); nhận dạng chữ (OCR) cho PDF quét.
