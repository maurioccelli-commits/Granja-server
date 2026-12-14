#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin" "$TMP/backups"

cat > "$TMP/bin/pg_dump" <<'SH'
#!/usr/bin/env bash
for arg in "$@"; do
  case "$arg" in --file=*) file="$(printf '%s' "$arg" | sed 's/^--file=//')"; printf 'mock-postgres-dump' > "$file";; esac
done
SH
cat > "$TMP/bin/pg_restore" <<'SH'
#!/usr/bin/env bash
exit 0
SH
cat > "$TMP/bin/psql" <<'SH'
#!/usr/bin/env bash
case "$*" in
  *pg_database_size*) echo 12345;;
  *server_version*) echo 16.0;;
  *current_database*) echo mini_granja_test;;
  *) exit 1;;
esac
SH
cat > "$TMP/bin/aws" <<'SH'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$AWS_CALLS_LOG"
test -n "$AWS_ACCESS_KEY_ID"
test -n "$AWS_SECRET_ACCESS_KEY"
last="${!#}"
if [[ "$last" != s3://* ]]; then
  mkdir -p "$(dirname "$last")"
  source="${@: -2:1}"
  if [[ "$source" == *.manifest ]]; then
    dump="${last%.manifest}"
    checksum="$(sha256sum "$dump" | awk '{print $1}')"
    printf 'sha256=%s\n' "$checksum" > "$last"
  else
    printf 'mock-postgres-dump' > "$last"
  fi
fi
SH
chmod +x "$TMP/bin/"*

PATH="$TMP/bin:$PATH" \
DATABASE_URL="postgres://mock/source" \
R2_ACCOUNT_ID="account123" \
R2_BUCKET_NAME="mini-granja-backups" \
R2_ACCESS_KEY_ID="access-test" \
R2_SECRET_ACCESS_KEY="secret-test" \
AWS_CALLS_LOG="$TMP/aws-calls.log" \
bash "$ROOT/postgres-native/scripts/pg-backup.sh" backup "$TMP/backups"

grep -F -- '--endpoint-url https://account123.r2.cloudflarestorage.com' "$TMP/aws-calls.log" >/dev/null
grep -F 's3://mini-granja-backups/postgresql/' "$TMP/aws-calls.log" >/dev/null
test "$(wc -l < "$TMP/aws-calls.log")" -eq 2

PATH="$TMP/bin:$PATH" \
R2_ACCOUNT_ID="account123" \
R2_BUCKET_NAME="mini-granja-backups" \
R2_ACCESS_KEY_ID="access-test" \
R2_SECRET_ACCESS_KEY="secret-test" \
AWS_CALLS_LOG="$TMP/aws-calls.log" \
bash "$ROOT/postgres-native/scripts/pg-backup.sh" download "mini-granja-postgres-20261214T031034Z.dump" "$TMP/downloads" > "$TMP/download.log"

grep -F "DOWNLOAD_OK=$TMP/downloads/mini-granja-postgres-20261214T031034Z.dump" "$TMP/download.log" >/dev/null
grep -F "BACKUP_VERIFY" "$TMP/download.log" >/dev/null && exit 1 || true
test "$(wc -l < "$TMP/aws-calls.log")" -eq 4

if PATH="$TMP/bin:$PATH" R2_ACCOUNT_ID="account123" R2_BUCKET_NAME="mini-granja-backups" R2_ACCESS_KEY_ID="access-test" R2_SECRET_ACCESS_KEY="secret-test" AWS_CALLS_LOG="$TMP/aws-calls.log" bash "$ROOT/postgres-native/scripts/pg-backup.sh" download "../unsafe.dump" "$TMP/downloads" >/dev/null 2>&1; then
  echo "Unsafe backup filename was accepted" >&2; exit 1
fi
echo "POSTGRES_R2_ENV_ALIAS_OK"
