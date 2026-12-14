# PostgreSQL backup and restore runbook

## Scope

This procedure is for the PostgreSQL-native branch and rehearsal environments. It does not replace the existing SQLite/R2 backup process and must not be pointed at production until a separate cutover approval.

Use a PostgreSQL client (pg_dump, pg_restore, psql) matching the target server major version. The CI rehearsal deliberately uses the PostgreSQL 16 client with the PostgreSQL 16 service.

## Create a backup

Set secrets in the process environment or secret manager; never put credentials in command arguments, source files or logs.

Required:
- DATABASE_URL: source PostgreSQL connection string.

Optional Cloudflare R2 upload:
- R2_ENDPOINT: account S3 endpoint.
- R2_BUCKET: dedicated PostgreSQL backup bucket.
- AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY: scoped R2 credentials.
- R2_PREFIX: optional object prefix (defaults to postgresql).

Run:

    bash postgres-native/scripts/pg-backup.sh backup /secure/local/path

The script creates a custom-format .dump archive and a manifest containing UTC creation time, checksum, database size, server version and database name. It validates the archive with pg_restore --list, sets local file permissions to 0600 and uploads both files to R2 when R2 settings are supplied. It does not delete old backups or configure bucket lifecycle rules.

## Verify an archive

    bash postgres-native/scripts/pg-backup.sh verify /secure/local/path/mini-granja-postgres-TIMESTAMP.dump

This checks that the archive can be listed by pg_restore and prints its SHA-256. Keep the adjacent manifest and compare its checksum during independent storage verification.

## Download and verify an offsite R2 backup

Set the same scoped R2 endpoint, bucket and credentials used for upload. Supply the exact object filename (not a URL); the command rejects path traversal, downloads both the archive and manifest, checks the archive format and validates the SHA-256 before reporting success.

    bash postgres-native/scripts/pg-backup.sh download mini-granja-postgres-TIMESTAMP.dump /secure/local/path
    bash postgres-native/scripts/pg-backup.sh verify /secure/local/path/mini-granja-postgres-TIMESTAMP.dump

## Restore rehearsal

Restore only into a separate, disposable PostgreSQL database. Create the target database first and ensure it is not the production database.

    PG_RESTORE_TARGET_URL='postgresql://...' CONFIRM_POSTGRES_RESTORE=YES bash postgres-native/scripts/pg-backup.sh restore /secure/local/path/mini-granja-postgres-TIMESTAMP.dump

The script refuses to restore without the explicit CONFIRM_POSTGRES_RESTORE=YES gate. Restore uses --clean --if-exists; it is destructive to the target database. After restore, compare table counts, row counts, sequences, constraints, indexes and canonical row hashes, then run application smoke/regression tests.

## Completed testnet R2 upload/download/restore drill — 2026-12-14

The candidate service `Mini-Granja-PostgreSQL` used the R2 credentials referenced from `Granja-MGR-Testnet`. The drill wrote only to the testnet bucket under the isolated object prefix `postgresql-staging-drill/`; it did not use production R2.

Evidence:
- Object: `mini-granja-postgres-20261214T042130Z.dump` plus its `.manifest`.
- Archive size: 150.7 KiB.
- SHA-256: `759f3980f65d544ebd4ddc59dd188d7e923e8db87b6fa1e78af315b2ec96d1f2`.
- Upload succeeded; the archive and manifest were downloaded from R2; the local and downloaded archive bytes matched and the manifest checksum matched.
- The downloaded archive restored into a newly created temporary database on the staging PostgreSQL instance. `pg_restore` completed, 40 public tables were present, and exact per-table row counts matched the source database.
- The temporary restore database was dropped after verification. A subsequent cleanup check found zero remaining drill databases.
- The candidate service was returned to the PostgreSQL application image; its `/ready` healthcheck passed.

This proves the testnet R2 path end-to-end. It does not prove production R2 access, scheduled backups, bucket versioning/retention, measured RPO/RTO or a production restore.

## Operational requirements before production

- For production, use a dedicated R2 bucket and scoped credentials separate from both SQLite and testnet PostgreSQL backups. The completed testnet drill used only the `postgresql-staging-drill/` prefix in the testnet bucket.
- Enable bucket versioning/retention or implement an independently reviewed retention job; this script intentionally performs no deletion. No recurring PostgreSQL R2 backup schedule is configured yet.
- Confirm server/client major-version compatibility.
- Encrypt access to backup objects and restrict download permissions.
- Run a restore drill from the R2 object, not just from a local file. The testnet drill passed on 2026-12-14; repeat against the dedicated production bucket before cutover.
- Measure restore duration and define RPO/RTO with the owner.
- Document final-delta capture, freeze window, rollback point and restore owner.

The CI workflow includes a PostgreSQL 16 custom-format backup/restore rehearsal into a separate database. A CI restore pass is not an offsite R2 restore drill and does not establish production RPO/RTO.
