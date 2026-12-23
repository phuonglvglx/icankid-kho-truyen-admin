#!/usr/bin/env bash
set -euo pipefail

if [ "$#" -lt 2 ]; then
  echo "Cách dùng: ./scripts/create-supabase-admin.sh <email> <mat_khau> [ghi_chu]" >&2
  exit 1
fi

EMAIL="$1"
PASSWORD="$2"
NOTE="${3:-Quản trị viên}"

ENV_FILE="${ENV_FILE:-.env.supabase}"
if [ ! -f "$ENV_FILE" ]; then
  echo "Không tìm thấy $ENV_FILE. Chạy 'node scripts/init-supabase-env.mjs' trước." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

SUPABASE_API="http://127.0.0.1:${SUPABASE_PORT:-8000}"

PAYLOAD="$(node -e 'console.log(JSON.stringify({email: process.argv[1], password: process.argv[2], email_confirm: true}))' "$EMAIL" "$PASSWORD")"

echo "[admin] Tạo tài khoản Auth (email_confirm=true) cho ${EMAIL}..."
RESP="$(curl -sS -w "\n%{http_code}" -X POST "${SUPABASE_API}/auth/v1/admin/users" \
  -H "apikey: ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Authorization: Bearer ${SUPABASE_SERVICE_ROLE_KEY}" \
  -H "Content-Type: application/json" \
  -d "$PAYLOAD")"

HTTP_CODE="$(printf '%s\n' "$RESP" | tail -n 1)"
BODY="$(printf '%s\n' "$RESP" | sed '$d')"

if [ "$HTTP_CODE" != "200" ] && [ "$HTTP_CODE" != "201" ]; then
  if printf '%s' "$BODY" | grep -qi "already"; then
    echo "[admin] Email đã tồn tại trong auth.users — tiến hành cấp quyền admin_users..."
  else
    echo "[admin] Lỗi tạo user (HTTP ${HTTP_CODE}): ${BODY}" >&2
    exit 1
  fi
fi

echo "[admin] Gắn quyền quản trị vào public.admin_users..."
docker compose --env-file "$ENV_FILE" exec -T supabase-db \
  psql -v ON_ERROR_STOP=1 -U supabase_admin -d postgres \
  -v admin_email="$EMAIL" -v admin_note="$NOTE" <<-EOSQL
  INSERT INTO public.admin_users (user_id, note)
  SELECT id, :'admin_note' FROM auth.users WHERE lower(email) = lower(:'admin_email')
  ON CONFLICT (user_id) DO NOTHING;

  SELECT u.email, a.note, a.created_at
  FROM public.admin_users a
  JOIN auth.users u ON u.id = a.user_id
  WHERE lower(u.email) = lower(:'admin_email');
EOSQL

echo "[admin] Hoàn tất! Có thể đăng nhập tại ${ADMIN_SITE_URL:-http://localhost:${ADMIN_PORT:-3100}}/admin/login bằng ${EMAIL}."
