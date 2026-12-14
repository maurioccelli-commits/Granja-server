# PostgreSQL production environment transfer map

Status: preparation only. No production variable has been changed, copied or exposed.

## Current production inventory

Railway production service `Granja-server` currently reports these 36 variable names. Values are withheld by the connected Railway session. The sealed-variable status was not independently established.

```text
ADSGRAM_BLOCK_ID
ADS_SECRET
APP_LINK
BOT_TOKEN
CODES_CHAT
COMMUNITY_CREDENTIAL_KEY
DB_PATH
DEV_MODE
MGR_ADMIN_SECRET
MGR_EXCHANGE_TRIAL_ENABLED
MGR_EXCHANGE_TRIAL_WALLET
MONETAG_SECRET
MONETAG_ZONE_ID
PUBLIC_URL
R2_ACCESS_KEY_ID
R2_ACCOUNT_ID
R2_BUCKET_NAME
R2_SECRET_ACCESS_KEY
RAILWAY_API_TOKEN
RAILWAY_ENVIRONMENT
RAILWAY_ENVIRONMENT_ID
RAILWAY_ENVIRONMENT_NAME
RAILWAY_PRIVATE_DOMAIN
RAILWAY_PROJECT_ID
RAILWAY_PROJECT_NAME
RAILWAY_PUBLIC_DOMAIN
RAILWAY_SERVICE_GRANJA_MGR_TESTNET_URL
RAILWAY_SERVICE_GRANJA_SERVER_URL
RAILWAY_SERVICE_ID
RAILWAY_SERVICE_NAME
RAILWAY_STATIC_URL
RAILWAY_VOLUME_ID
RAILWAY_VOLUME_MOUNT_PATH
RAILWAY_VOLUME_NAME
TONCENTER_MAINNET_API_KEY
WEBHOOK_SECRET
```

## PostgreSQL-native requirements

- `DATABASE_URL`: required. Use the private/internal connection URL of the approved PostgreSQL service, not the raw legacy-import rehearsal database and not a public proxy URL.
- `PG_POOL_MAX`: optional, default 5 (max 100).
- `PG_IDLE_TIMEOUT_MS`: optional, default 30000.
- `PG_CONNECT_TIMEOUT_MS`: optional, default 5000.
- `PG_STATEMENT_TIMEOUT_MS`: optional, default 15000.
- `PG_QUERY_TIMEOUT_MS`: optional, default 20000.
- `PG_APP_NAME`: optional, default `mini-granja-native`.
- `PGSSLMODE=disable` is only for an explicitly private Railway connection when TLS is not required; otherwise leave unset.

## Transfer rules

1. Preserve the existing application/provider values exactly: `BOT_TOKEN`, `CODES_CHAT`, `APP_LINK`, `PUBLIC_URL`, `ADSGRAM_BLOCK_ID`, `ADS_SECRET`, `MONETAG_SECRET`, `MONETAG_ZONE_ID`, `WEBHOOK_SECRET`, `COMMUNITY_CREDENTIAL_KEY`, `MGR_ADMIN_SECRET`, and the TON key. Never paste their values into chat, Git, CI logs or this document.
2. Preserve all existing R2 credentials on the PostgreSQL service: `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. The PostgreSQL backup script now accepts these exact names, derives the endpoint, and writes to the separate `postgresql/` object prefix. It does not need duplicate AWS-style variable names.
3. Keep `DB_PATH` and the SQLite volume intact for rollback. The PostgreSQL-native process requires `DATABASE_URL` and does not use SQLite as a runtime fallback.
4. Do not copy Railway-generated `RAILWAY_*` service/environment/volume identity values by hand; Railway supplies target-service values. Treat `RAILWAY_API_TOKEN` separately as a user-managed credential and preserve it only if an enabled endpoint actually requires it.
5. Keep MGR/TON conversion, wallet and withdrawal operations locked. Keep Stars invoice/webhook paths disabled until provider credentials, webhook routing and end-to-end payment rehearsals pass.
6. Do not remove or change any production variable during preparation. Export values from an owner-authenticated Railway CLI session to a local file with owner-only permissions; do not put the export in a repository.

## Current transfer limitation

The connected Railway integration returns names only (`valuesRedacted=true`); it does not provide readable values. This is not evidence that variables are missing, and the integration response does not establish whether sealed variables exist. A local owner-authenticated Railway CLI export is required to transfer the exact values without exposing them in chat.

## Acceptance check before a cutover

- Confirm every required application/provider variable is present on the isolated PostgreSQL service.
- Confirm `DATABASE_URL` resolves to the intended PostgreSQL database.
- Confirm production R2 upload/download/restore works with the production credentials and its dedicated production prefix. The testnet-only `postgresql-staging-drill/` prefix has already passed an end-to-end drill.
- Confirm `/health` and `/ready`, then run the full runtime/provider smoke suite.
- Keep the original SQLite service, volume and variables unchanged until the rollback window has expired.
