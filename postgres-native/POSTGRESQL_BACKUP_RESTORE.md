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

## Restore rehearsal

Restore only into a separate, disposable PostgreSQL database. Create the target database first and ensure it is not the production database.

    PG_RESTORE_TARGET_URL='postgresql://...' CONFIRM_POSTGRES_RESTORE=YES bash postgres-native/scripts/pg-backup.sh restore /secure/local/path/mini-granja-postgres-TIMESTAMP.dump

The script refuses to restore without the explicit CONFIRM_POSTGRES_RESTORE=YES gate. Restore uses --clean --if-exists; it is destructive to the target database. After restore, compare table counts, row counts, sequences, constraints, indexes and canonical row hashes, then run application smoke/regression tests.

## Operational requirements before production

- Use a dedicated R2 bucket and scoped credentials separate from the SQLite backup bucket.
- Enable bucket versioning/retention or implement an independently reviewed retention job; this script intentionally performs no deletion.
- Confirm server/client major-version compatibility.
- Encrypt access to backup objects and restrict download permissions.
- Run a restore drill from the R2 object, not just from a local file.
- Measure restore duration and define RPO/RTO with the owner.
- Document final-delta capture, freeze window, rollback point and restore owner.

The CI workflow includes a PostgreSQL 16 custom-format backup/restore rehearsal into a separate database. A CI restore pass is not an offsite R2 restore drill and does not establish production RPO/RTO.


## Optional full-snapshot R2 rehearsal in GitHub Actions

The temporary full-snapshot import workflow can perform an offsite upload and restore of the normalized native database when these repository Actions secrets are configured:

- PG_R2_ENDPOINT
- PG_R2_BUCKET (use a dedicated PostgreSQL backup bucket)
- PG_R2_ACCESS_KEY_ID
- PG_R2_SECRET_ACCESS_KEY

The workflow uploads the full imported 13-player PostgreSQL snapshot under a run-specific prefix, downloads the archive and manifest from R2, verifies SHA-256, restores into a separate database, and reruns the table-hash and public-state golden checks. The step is skipped when any secret is absent. Do not put credential values in workflow files or logs.
