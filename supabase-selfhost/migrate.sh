#!/bin/sh
set -eu

export PGHOST="${PGHOST:-supabase-db}"
export PGPORT="${PGPORT:-5432}"
export PGUSER="${PGUSER:-supabase_admin}"
export PGDATABASE="${PGDATABASE:-postgres}"
export PGPASSWORD="${POSTGRES_PASSWORD:?POSTGRES_PASSWORD is required}"

echo "[migrate] Waiting for auth.users and storage.buckets to be ready..."
i=0
until psql -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='auth' AND table_name='users'" | grep -q 1 \
   && psql -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='storage' AND table_name='buckets'" | grep -q 1; do
  i=$((i + 1))
  if [ "$i" -ge 90 ]; then
    echo "[migrate] Timed out waiting for auth/storage schemas" >&2
    exit 1
  fi
  sleep 1
done

# Ensure service role passwords remain aligned even on existing volumes
psql -v ON_ERROR_STOP=1 <<-EOSQL
  CREATE TABLE IF NOT EXISTS public._icankid_migrations (
    filename text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  );
  REVOKE ALL ON public._icankid_migrations FROM public, anon, authenticated;
EOSQL

for file in /migrations/*.sql; do
  name="$(basename "$file")"
  already="$(psql -tAc "SELECT 1 FROM public._icankid_migrations WHERE filename = '${name}'")"
  if [ "$already" = "1" ]; then
    echo "[migrate] skip (already applied): $name"
    continue
  fi
  echo "[migrate] applying: $name"
  psql -v ON_ERROR_STOP=1 -f "$file"
  psql -v ON_ERROR_STOP=1 -c "INSERT INTO public._icankid_migrations (filename) VALUES ('${name}');"
done

if [ "${SUPABASE_SEED:-true}" = "true" ] && [ -f /seed.sql ]; then
  echo "[migrate] applying idempotent seed.sql..."
  psql -v ON_ERROR_STOP=1 -f /seed.sql
fi

echo "[migrate] notifying PostgREST to reload schema cache..."
psql -v ON_ERROR_STOP=1 -c "NOTIFY pgrst, 'reload schema';"

echo "[migrate] done."
