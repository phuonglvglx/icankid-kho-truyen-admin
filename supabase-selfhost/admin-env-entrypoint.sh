#!/bin/sh
set -eu

DATA_SOURCE="${VITE_DATA_SOURCE:-supabase}"
SUPABASE_URL="${PUBLIC_SUPABASE_URL:-${VITE_SUPABASE_URL:-}}"
SUPABASE_ANON_KEY="${VITE_SUPABASE_ANON_KEY:-${SUPABASE_ANON_KEY:-}}"
PUBLIC_READER_URL="${PUBLIC_READER_URL:-https://sanchoi.icankid.vn/thu-vien}"

# Safety guard: refuse to write service_role or secret keys into browser runtime config.
case "$SUPABASE_ANON_KEY" in
  *sb_secret_*|*service_role*)
    echo "[admin-env] ERROR: Refusing to expose secret key to browser!" >&2
    exit 1
    ;;
esac

escape_js() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}

cat > /usr/share/nginx/html/env-config.js <<EOF
window.__KHO_TRUYEN_ENV__ = {
  VITE_DATA_SOURCE: "$(escape_js "$DATA_SOURCE")",
  VITE_SUPABASE_URL: "$(escape_js "$SUPABASE_URL")",
  VITE_SUPABASE_ANON_KEY: "$(escape_js "$SUPABASE_ANON_KEY")",
  VITE_PUBLIC_READER_URL: "$(escape_js "$PUBLIC_READER_URL")"
};
EOF
