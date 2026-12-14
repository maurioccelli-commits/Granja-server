#!/usr/bin/env bash
set -euo pipefail
umask 077

usage() {
  cat <<'EOF'
Usage:
  pg-backup.sh backup [output-directory]
  pg-backup.sh verify <backup.dump>
  pg-backup.sh download <backup.dump-name> [output-directory]
  pg-backup.sh restore <backup.dump>

Required:
  DATABASE_URL                 Source database URL for backup.
  PG_RESTORE_TARGET_URL        Separate target URL for restore.

Optional offsite upload (backup only):
  R2_ENDPOINT                  Cloudflare R2 S3 endpoint (or R2_ACCOUNT_ID).
  R2_BUCKET                    Destination bucket (or R2_BUCKET_NAME).
  AWS_ACCESS_KEY_ID            R2 access key (or R2_ACCESS_KEY_ID).
  AWS_SECRET_ACCESS_KEY        R2 secret key (or R2_SECRET_ACCESS_KEY).
  R2_PREFIX                    Object prefix (default: postgresql).

Restore is destructive to PG_RESTORE_TARGET_URL. It requires:
  CONFIRM_POSTGRES_RESTORE=YES
EOF
}

command -v pg_dump >/dev/null || { echo "pg_dump is required" >&2; exit 2; }
command -v pg_restore >/dev/null || { echo "pg_restore is required" >&2; exit 2; }

if [ "$#" -lt 1 ]; then usage; exit 2; fi
DATABASE_URL="$(printenv DATABASE_URL || true)"
PG_RESTORE_TARGET_URL="$(printenv PG_RESTORE_TARGET_URL || true)"
PG_BACKUP_DIR="$(printenv PG_BACKUP_DIR || true)"
R2_ENDPOINT="$(printenv R2_ENDPOINT || true)"
if [ -z "$R2_ENDPOINT" ]; then
  r2_account_id="$(printenv R2_ACCOUNT_ID || true)"
  if [ -n "$r2_account_id" ]; then R2_ENDPOINT="https://$r2_account_id.r2.cloudflarestorage.com"; fi
fi
R2_BUCKET="$(printenv R2_BUCKET || printenv R2_BUCKET_NAME || true)"
R2_PREFIX="$(printenv R2_PREFIX || true)"
AWS_ACCESS_KEY_ID="$(printenv AWS_ACCESS_KEY_ID || printenv R2_ACCESS_KEY_ID || true)"
AWS_SECRET_ACCESS_KEY="$(printenv AWS_SECRET_ACCESS_KEY || printenv R2_SECRET_ACCESS_KEY || true)"
export AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY
CONFIRM_POSTGRES_RESTORE="$(printenv CONFIRM_POSTGRES_RESTORE || true)"
mode="$1"
case "$mode" in
  backup)
    if [ -z "$DATABASE_URL" ]; then echo "DATABASE_URL is required" >&2; exit 2; fi
    out_dir=""
    if [ "$#" -ge 2 ]; then out_dir="$2"; fi
    if [ -z "$out_dir" ]; then out_dir="$PG_BACKUP_DIR"; fi
    if [ -z "$out_dir" ]; then out_dir="./postgres-backups"; fi
    mkdir -p "$out_dir"
    stamp="$(date -u +%Y%m%dT%H%M%SZ)"
    file="$out_dir/mini-granja-postgres-$stamp.dump"
    manifest="$file.manifest"
    pg_dump --format=custom --compress=6 --no-owner --no-acl --file="$file" "$DATABASE_URL"
    pg_restore --list "$file" >/dev/null
    checksum="$(sha256sum "$file" | awk '{print $1}')"
    db_size="$(psql "$DATABASE_URL" -X -A -t -c 'SELECT pg_database_size(current_database())' | tr -d '[:space:]')"
    server_version="$(psql "$DATABASE_URL" -X -A -t -c 'SHOW server_version' | tr -d '\r')"
    database_name="$(psql "$DATABASE_URL" -X -A -t -c 'SELECT current_database()' | tr -d '\r')"
    {
      printf 'created_at_utc=%s\n' "$stamp"
      printf 'format=pg_dump_custom\n'
      printf 'sha256=%s\n' "$checksum"
      printf 'database_size_bytes=%s\n' "$db_size"
      printf 'server_version=%s\n' "$server_version"
      printf 'database_name=%s\n' "$database_name"
    } > "$manifest"
    chmod 600 "$file" "$manifest"
    if [ -n "$R2_ENDPOINT" ] || [ -n "$R2_BUCKET" ]; then
      if [ -z "$R2_ENDPOINT" ] || [ -z "$R2_BUCKET" ]; then echo "R2_ENDPOINT and R2_BUCKET are both required" >&2; exit 2; fi
      command -v aws >/dev/null || { echo "aws CLI required for R2 upload" >&2; exit 2; }
      if [ -z "$AWS_ACCESS_KEY_ID" ] || [ -z "$AWS_SECRET_ACCESS_KEY" ]; then echo "R2 credentials are required" >&2; exit 2; fi
      prefix="$R2_PREFIX"
      if [ -z "$prefix" ]; then prefix="postgresql"; fi
      aws --endpoint-url "$R2_ENDPOINT" --region auto s3 cp "$file" "s3://$R2_BUCKET/$prefix/$(basename "$file")"
      aws --endpoint-url "$R2_ENDPOINT" s3 cp "$manifest" "s3://$R2_BUCKET/$prefix/$(basename "$manifest")"
    fi
    printf 'BACKUP_OK=%s\nSHA256=%s\n' "$file" "$checksum"
    ;;
  verify)
    file=""
    if [ "$#" -ge 2 ]; then file="$2"; fi
    if [ -z "$file" ] || [ ! -f "$file" ]; then usage; exit 2; fi
    pg_restore --list "$file" >/dev/null
    actual="$(sha256sum "$file" | awk '{print $1}')"
    manifest="$file.manifest"
    if [ -f "$manifest" ]; then
      expected="$(sed -n 's/^sha256=//p' "$manifest")"
      if [ "$actual" != "$expected" ]; then echo "Backup checksum does not match manifest" >&2; exit 4; fi
    fi
    printf 'SHA256=%s\n' "$actual"
    echo "BACKUP_VERIFY_OK"
    ;;
  download)
    name=""
    if [ "$#" -ge 2 ]; then name="$2"; fi
    if [[ ! "$name" =~ ^mini-granja-postgres-[0-9]{8}T[0-9]{6}Z\.dump$ ]]; then
      echo "A valid PostgreSQL backup filename is required" >&2; exit 2
    fi
    if [ -z "$R2_ENDPOINT" ] || [ -z "$R2_BUCKET" ]; then echo "R2_ENDPOINT and R2_BUCKET are required" >&2; exit 2; fi
    command -v aws >/dev/null || { echo "aws CLI required for R2 download" >&2; exit 2; }
    if [ -z "$AWS_ACCESS_KEY_ID" ] || [ -z "$AWS_SECRET_ACCESS_KEY" ]; then echo "R2 credentials are required" >&2; exit 2; fi
    out_dir="./postgres-backups"
    if [ "$#" -ge 3 ]; then out_dir="$3"; fi
    mkdir -p "$out_dir"
    prefix="$R2_PREFIX"
    if [ -z "$prefix" ]; then prefix="postgresql"; fi
    file="$out_dir/$name"
    aws --endpoint-url "$R2_ENDPOINT" --region auto s3 cp "s3://$R2_BUCKET/$prefix/$name" "$file"
    aws --endpoint-url "$R2_ENDPOINT" --region auto s3 cp "s3://$R2_BUCKET/$prefix/$name.manifest" "$file.manifest"
    chmod 600 "$file" "$file.manifest"
    pg_restore --list "$file" >/dev/null
    actual="$(sha256sum "$file" | awk '{print $1}')"
    expected="$(sed -n 's/^sha256=//p' "$file.manifest")"
    if [ -z "$expected" ] || [ "$actual" != "$expected" ]; then echo "Downloaded backup checksum does not match manifest" >&2; exit 4; fi
    printf 'DOWNLOAD_OK=%s\nSHA256=%s\n' "$file" "$actual"
    ;;
  restore)
    file=""
    if [ "$#" -ge 2 ]; then file="$2"; fi
    if [ -z "$file" ] || [ ! -f "$file" ]; then usage; exit 2; fi
    if [ -z "$PG_RESTORE_TARGET_URL" ]; then echo "PG_RESTORE_TARGET_URL is required" >&2; exit 2; fi
    if [ "$CONFIRM_POSTGRES_RESTORE" != "YES" ]; then
      echo "Refusing destructive restore; set CONFIRM_POSTGRES_RESTORE=YES explicitly" >&2
      exit 3
    fi
    pg_restore --list "$file" >/dev/null
    pg_restore --clean --if-exists --no-owner --no-acl --exit-on-error --dbname="$PG_RESTORE_TARGET_URL" "$file"
    psql "$PG_RESTORE_TARGET_URL" -X -v ON_ERROR_STOP=1 -c "SELECT count(*) AS public_tables FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'"
    echo "RESTORE_OK"
    ;;
  *)
    usage
    exit 2
    ;;
esac
