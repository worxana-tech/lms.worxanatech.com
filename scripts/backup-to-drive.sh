#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${PGHOST:?Set the Supabase database host}"
: "${PGUSER:?Set the Supabase database user}"
: "${PGPASSWORD:?Set the Supabase database password}"
: "${BACKUP_SUPABASE_URL:?Set the source Supabase URL}"
: "${BACKUP_SUPABASE_KEY:?Set the source Supabase server key}"
: "${BACKUP_AGE_RECIPIENT:?Set the public age recipient for the owner}"

stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
export PGPORT=5432 PGDATABASE=postgres PGSSLMODE=verify-full PGSSLROOTCERT=system
if [[ -n "${BACKUP_DB_CA:-}" ]]; then
  printf '%s\n' "$BACKUP_DB_CA" > "$stage/postgres-ca.pem"
  export PGSSLROOTCERT="$stage/postgres-ca.pem"
fi

mkdir "$stage/data"
node scripts/backup-archive.mjs export "$stage/data"
pg_dump --format=custom --no-owner --no-privileges --schema=public --schema=auth --file="$stage/data/database.dump"
node scripts/backup-archive.mjs verify-archive "$stage/data"

backup_day=$(TZ=Asia/Kolkata date +%F)
archive="$stage/worxana-$backup_day.tar.gz.age"
tar -czf - -C "$stage/data" . | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$archive"
node scripts/backup-archive.mjs upload "$archive"
