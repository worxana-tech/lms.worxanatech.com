#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${1:?Supply the path to the encrypted archive}"
: "${RESTORE_AGE_IDENTITY:?Set the path to the private age identity file}"
: "${RESTORE_SUPABASE_URL:?Set the isolated Supabase project URL}"
: "${RESTORE_SUPABASE_KEY:?Set the isolated project's server key}"
: "${PGPASSWORD:?Set the isolated project's database password}"

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
export PGPORT=5432 PGDATABASE=postgres PGSSLMODE=verify-full PGSSLROOTCERT=system
if [[ -n "${RESTORE_DB_CA:-}" ]]; then
  printf '%s\n' "$RESTORE_DB_CA" > "$stage/postgres-ca.pem"
  export PGSSLROOTCERT="$stage/postgres-ca.pem"
fi

mkdir "$stage/data"
age --decrypt --identity "$RESTORE_AGE_IDENTITY" --output "$stage/backup.tar.gz" "$1"
tar -xzf "$stage/backup.tar.gz" -C "$stage/data" --no-same-owner --no-same-permissions
# Compare the captured lesson references and archived PDF checksums before any writes.
node scripts/backup-archive.mjs verify-restore "$stage/data"

pg_restore --list "$stage/data/database.dump" | awk '/ TABLE DATA public | SEQUENCE SET public | TABLE DATA auth (users|identities) /' > "$stage/restore-list"
test -s "$stage/restore-list"
pg_restore --exit-on-error --data-only --use-list="$stage/restore-list" --file="$stage/restore.sql" "$stage/data/database.dump"

cat > "$stage/prepare.sql" <<'SQL'
do $$
declare source_table record; has_data boolean;
begin
  if exists (select from auth.users) then raise exception 'Restore requires an empty Auth project'; end if;
  for source_table in select tablename from pg_tables where schemaname='public' and tablename not in ('checkout_settings','platform_settings') loop
    execute format('select exists (select from public.%I)',source_table.tablename) into has_data;
    if has_data then raise exception 'Restore requires a fresh migrated database'; end if;
  end loop;
end;
$$;
set session_replication_role = replica;
delete from public.checkout_settings;
SQL
# Keep the seeded defaults when recovering a pre-settings archive.
if grep -q ' TABLE DATA public platform_settings ' "$stage/restore-list"; then
  echo 'delete from public.platform_settings;' >> "$stage/prepare.sql"
fi

psql --no-psqlrc --set=ON_ERROR_STOP=1 --single-transaction --file="$stage/prepare.sql" --file="$stage/restore.sql"
node scripts/backup-archive.mjs restore "$stage/data"
