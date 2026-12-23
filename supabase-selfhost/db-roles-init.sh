#!/bin/sh
set -eu

# Run on first Postgres initialization to align Supabase internal service role passwords
# with POSTGRES_PASSWORD (matches official Supabase self-hosted Docker roles.sql).
psql -v ON_ERROR_STOP=1 --username supabase_admin --dbname "${POSTGRES_DB:-postgres}" <<-EOSQL
  ALTER USER authenticator WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER supabase_auth_admin WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER supabase_storage_admin WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER postgres WITH PASSWORD '${POSTGRES_PASSWORD}';
  ALTER USER supabase_admin WITH PASSWORD '${POSTGRES_PASSWORD}';
EOSQL
