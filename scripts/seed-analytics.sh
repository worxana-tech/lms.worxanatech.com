#!/usr/bin/env bash
# Seeds a LOCAL database for the analytics load check. Refuses any host that is not this computer.
#   SEED_DATABASE_URL=postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres scripts/seed-analytics.sh
#   ... scripts/seed-analytics.sh --clean      # remove the seed again
set -euo pipefail
: "${SEED_DATABASE_URL:?Set SEED_DATABASE_URL to a local superuser connection, for example postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres}"

host=$(node -e 'try { console.log(new URL(process.argv[1]).hostname) } catch { console.log("") }' "$SEED_DATABASE_URL")
case "$host" in
  localhost|127.0.0.1|'[::1]'|::1) ;;
  *) echo "Refusing to seed: the analytics seed only runs against a database on this computer (host was '${host:-unreadable}')." >&2; exit 1 ;;
esac
if [[ -n "${VERCEL:-}${CI:-}" || "${NODE_ENV:-}" == production ]]; then
  echo "Refusing to seed: this looks like a deployment or CI environment." >&2
  exit 1
fi

args=(--no-psqlrc --set=ON_ERROR_STOP=1)
[[ "${1:-}" == --clean ]] && args+=(--set=clean=1)
psql "$SEED_DATABASE_URL" "${args[@]}" --file="$(dirname "$0")/seed-analytics.sql"
