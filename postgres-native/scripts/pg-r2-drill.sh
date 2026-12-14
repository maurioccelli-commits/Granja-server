#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${R2_ACCOUNT_ID:?R2_ACCOUNT_ID is required}"
: "${R2_BUCKET_NAME:?R2_BUCKET_NAME is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"

export R2_PREFIX="${R2_PREFIX:-postgresql-staging-drill}"
work=/tmp/pg-r2-drill
mkdir -p "$work"

# Clean only databases left by previous isolated drills.
while IFS= read -r stale_db; do
  [ -n "$stale_db" ] && dropdb --if-exists --maintenance-db="$DATABASE_URL" "$stale_db"
done < <(psql "$DATABASE_URL" -X -A -t -c "SELECT datname FROM pg_database WHERE datname LIKE 'mgr_r2_restore_%'")

backup_output="$(bash /usr/local/bin/pg-backup.sh backup "$work")"
printf '%s\n' "$backup_output"
backup_path="$(printf '%s\n' "$backup_output" | sed -n 's/^BACKUP_OK=//p' | tail -n 1)"
backup_name="$(basename "$backup_path")"
download_output="$(bash /usr/local/bin/pg-backup.sh download "$backup_name" "$work/downloaded")"
printf '%s\n' "$download_output"
download_path="$work/downloaded/$backup_name"
cmp -s "$backup_path" "$download_path"
echo "R2_DOWNLOAD_BYTE_COMPARE_OK"

suffix="$(date -u +%Y%m%d%H%M%S)"
drill_db="mgr_r2_restore_$suffix"
base_url="${DATABASE_URL%%\?*}"
query_part="${DATABASE_URL#"$base_url"}"
target_url="${base_url%/*}/$drill_db$query_part"
echo "RESTORE_TARGET_CREATE_BEGIN=$drill_db"
PGCONNECT_TIMEOUT=10 psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$drill_db\""
echo "RESTORE_TARGET_CREATE_OK=$drill_db"
cleanup() { dropdb --if-exists --maintenance-db="$DATABASE_URL" "$drill_db" >/dev/null 2>&1 || true; }
trap cleanup EXIT

export PG_RESTORE_TARGET_URL="$target_url"
export CONFIRM_POSTGRES_RESTORE=YES
bash /usr/local/bin/pg-backup.sh restore "$download_path"

public_tables() {
  local url="$1"
  psql "$url" -X -A -t -c "SELECT schemaname||'.'||tablename FROM pg_tables WHERE schemaname='public' ORDER BY schemaname,tablename"
}
# The source is live: players can earn rewards and create tickets while pg_dump
# runs. Exact row-count comparison against a later live snapshot is therefore
# racy. Verify the restored snapshot has the same complete public-table set,
# and that critical game/economy tables are readable.
public_tables "$DATABASE_URL" > "$work/source-tables.txt"
public_tables "$PG_RESTORE_TARGET_URL" > "$work/restored-tables.txt"
diff -u "$work/source-tables.txt" "$work/restored-tables.txt"
restored_count="$(wc -l < "$work/restored-tables.txt" | tr -d '[:space:]')"
[ "$restored_count" -gt 0 ]
for table in players ad_tickets ad_rewards ad_events farm_activity; do
  psql "$PG_RESTORE_TARGET_URL" -X -v ON_ERROR_STOP=1 -c "SELECT count(*) FROM public.\"$table\"" >/dev/null
done
echo "R2_RESTORE_PUBLIC_SCHEMA_AND_CRITICAL_TABLES_OK"
dropdb --if-exists --maintenance-db="$DATABASE_URL" "$drill_db"
trap - EXIT
echo "RESTORE_DRILL_DATABASE_CLEANED"
echo "POSTGRES_R2_BACKUP_DOWNLOAD_RESTORE_DRILL_OK"
