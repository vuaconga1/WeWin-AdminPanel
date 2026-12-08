#!/usr/bin/env bash
# Dump Neon Postgres into local wewin_admin (127.0.0.1:5433).
# Usage: NEON_DATABASE_URL='postgresql://...' ./scripts/pull-neon-to-local.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LOCAL_URL="${LOCAL_DATABASE_URL:-postgresql://wewin@127.0.0.1:5433/wewin_admin}"

if [[ -z "${NEON_DATABASE_URL:-}" ]]; then
  echo "Set NEON_DATABASE_URL to the Neon connection string (production)." >&2
  exit 1
fi

SRC="$NEON_DATABASE_URL"
if [[ "$SRC" == *"-pooler."* ]]; then
  SRC="${SRC/-pooler./.}"
  echo "Using direct Neon endpoint (non-pooler) for dump."
fi

pg_ctl=/usr/lib/postgresql/18/bin/pg_ctl
DATA="${HOME}/.local/share/wewin-admin-pg"
if ! "$pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
  mkdir -p "$DATA/sockets"
  "$pg_ctl" -D "$DATA" -l "$DATA/logfile" -o "-p 5433 -k $DATA/sockets" start
  sleep 2
fi

echo "Recreating local database..."
psql "postgresql://wewin@127.0.0.1:5433/postgres" -v ON_ERROR_STOP=1 <<'SQL'
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'wewin_admin' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS wewin_admin;
CREATE DATABASE wewin_admin OWNER wewin;
SQL

echo "Dumping Neon and restoring (plain SQL; strip Neon-only storage params)..."
# Neon 18 may emit WITH (pg_attver=...) which stock Postgres rejects.
pg_dump "$SRC" --format=plain --no-owner --no-acl --no-comments \
  | sed -E 's/ WITH \(pg_attver=[^)]*\)//g' \
  | psql "$LOCAL_URL" -v ON_ERROR_STOP=0 >/tmp/wewin-neon-restore.log 2>&1 || true

ERRS=$(rg -c '^ERROR:' /tmp/wewin-neon-restore.log || true)
echo "psql ERROR lines: ${ERRS:-0}"
rg '^ERROR:' /tmp/wewin-neon-restore.log | rg -v 'pg_attver' | head -20 || true

echo "Sample counts:"
psql "$LOCAL_URL" -c "
SELECT 'AdminUser' t, count(*) FROM \"AdminUser\"
UNION ALL SELECT 'HrStaff', count(*) FROM \"HrStaff\"
UNION ALL SELECT 'WorkspaceTask', count(*) FROM \"WorkspaceTask\"
UNION ALL SELECT 'wewin_sale_snapshot', count(*) FROM wewin_sale_snapshot
UNION ALL SELECT 'wewin_working_schedule', count(*) FROM wewin_working_schedule
ORDER BY 1;"

cd "$ROOT"
npx prisma migrate status || true
rm -f /tmp/wewin-neon-restore.log
echo "Done."
