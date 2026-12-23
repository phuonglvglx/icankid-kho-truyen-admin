# ICANKid Kho Truyện — Admin CMS + Supabase Community (Self-Hosted)

Dự án độc lập chạy **Supabase Community Self-Hosted** (Postgres 15, GoTrue Auth, PostgREST, Storage riêng tư, 9 Deno Edge Functions, Kong Gateway) cùng **Trang quản trị Kho Truyện (Admin CMS)** trên domain riêng.

Dự án sân chơi của học sinh (`icankid-sanh-vuon-tren-may`, ví dụ `https://sanchoi.icankid.vn/thu-vien`) gọi trực tiếp vào Supabase API của dự án này bằng `SUPABASE_URL` và `SUPABASE_ANON_KEY` (khóa công khai, không chứa quyền admin).

## 1. Sinh file bí mật `.env.supabase` (1 lần duy nhất)

Ví dụ triển khai trên domain riêng `https://admin-truyen.icankid.vn` (Nginx proxy `/supabase/` → Kong `:8000`, `/` → Admin `:3100`):

```bash
ADMIN_SITE_URL=https://admin-truyen.icankid.vn \
PUBLIC_SUPABASE_URL=https://admin-truyen.icankid.vn/supabase \
PUBLIC_READER_URL=https://sanchoi.icankid.vn/thu-vien \
ALLOWED_ORIGINS=https://sanchoi.icankid.vn,https://admin-truyen.icankid.vn \
node scripts/init-supabase-env.mjs
```

> **Quan trọng:** File `.env.supabase` đã bị `.gitignore`. Hãy sao lưu `CODE_PEPPER` và `CODE_VAULT_KEY` ra ngoài VPS. Nếu muốn DB sạch không có 9 truyện mẫu, đổi `SUPABASE_SEED=false` trước khi chạy bước 2.

## 2. Khởi chạy toàn bộ stack (tự động chạy 10 migration + seed)

```bash
docker compose --env-file .env.supabase up -d --build
```

Kiểm tra trạng thái:
```bash
docker compose --env-file .env.supabase ps
docker compose --env-file .env.supabase logs supabase-migrate
```

## 3. Tạo tài khoản Admin đầu tiên

```bash
./scripts/create-supabase-admin.sh admin@icankid.vn 'MatKhauManh!2026'
```

Đăng nhập tại `https://admin-truyen.icankid.vn/admin/login` → vào **Nhóm mã truy cập** để tạo mã cho học sinh, và **Quản lý truyện** để đăng truyện / nhập PDF.

## 4. Cấu hình Nginx cho domain Admin + Supabase

```nginx
server {
    listen 443 ssl http2;
    server_name admin-truyen.icankid.vn;

    client_max_body_size 30M;

    # Supabase API Gateway (Kong :8000)
    location /supabase/ {
        proxy_pass http://127.0.0.1:8000/;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Trang Admin CMS (:3100)
    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

## 5. Kết nối sang dự án Sân chơi (`icankid-sanh-vuon-tren-may`)

Ở VPS/container chạy `icankid-sanh-vuon-tren-may` (`https://sanchoi.icankid.vn`), chỉ cần truyền 3 biến môi trường công khai (lấy từ `.env.supabase` bên này):

```env
LIBRARY_DATA_SOURCE=supabase
SUPABASE_URL=https://admin-truyen.icankid.vn/supabase
SUPABASE_ANON_KEY=<gia_tri_SUPABASE_ANON_KEY>
```

> Chỉ truyền `SUPABASE_ANON_KEY` (khóa công khai `anon`), **tuyệt đối không** truyền `SUPABASE_SERVICE_ROLE_KEY`, `JWT_SECRET`, `CODE_PEPPER` hay `CODE_VAULT_KEY` sang dự án sân chơi.

## 6. Sao lưu dữ liệu định kỳ

```bash
docker compose --env-file .env.supabase exec -T supabase-db \
  pg_dump -U supabase_admin postgres | gzip > backup-$(date +%F).sql.gz
```
File ảnh & PDF gốc nằm trong Docker volume `supabase_storage_data`.
