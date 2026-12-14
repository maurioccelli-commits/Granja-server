# PostgreSQL cutover readiness — 2026-12-14

## Decision

**NO-GO for production cutover.** This branch is an integration/rehearsal candidate only. Do not merge it into `main`, deploy it to the production Railway service, change the production database URL, or enable player traffic until every blocker below is closed and the owner explicitly authorizes cutover.

Production Railway project `triumphant-wholeness` and its SQLite database remain untouched.

## Verified

- Isolated Railway PostgreSQL 18 service is online as a distinct service in the same Railway project as production; it is not the production app service and has no public domain or real bot token.
- The supplied SQLite snapshot `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite` passed SQLite integrity checks and contained 40 tables / 3,958 rows.
- A disposable import rehearsal loaded 40 tables / 3,958 rows into isolated PostgreSQL; 22 indexes were present and importer reconciliation reported `IMPORT_OK`.
- The isolated PostgreSQL database is not connected to live players.
- Test branch: `test/postgresql-full-suite-20261214`.
- Latest completed full workflow (run `49211974579`, commit `9d57c0dadf457f512072e1780628aaf83c1947b2`) passed legacy regression, MGR exchange regression, PostgreSQL native integration (421 tests, 0 failures), actual server runtime smoke, full native PostgreSQL backup/restore rehearsal, R2 environment-alias compatibility test and frontend syntax checks.
- Manual offsite R2 drill passed against the testnet bucket configured on `Granja-MGR-Testnet`, using the isolated prefix `postgresql-staging-drill/`. Archive `mini-granja-postgres-20261214T042130Z.dump` (150.7 KiB) uploaded with its manifest, downloaded again, and matched byte-for-byte; SHA-256: `759f3980f65d544ebd4ddc59dd188d7e923e8db87b6fa1e78af315b2ec96d1f2`. The downloaded archive restored into a separate temporary database on the staging PostgreSQL instance, recreated 40 public tables, and passed exact per-table row-count comparison. The temporary drill databases were cleaned; the candidate app service was returned to the PostgreSQL app image and `/ready` passed. This did not access production R2 or production SQLite.
- Runtime smoke exercised PostgreSQL boot/migrations, static Mini App/admin/TON manifest, path traversal guard, authenticated admin stats/community/events/codes/market moderation, MGR read-only/locked transactions, Telegram auth, public state/ranking, event gift claim, seed purchase, farmer trial/config/seed transfer, water inventory, notification preference, themes, decorations, sowing, idempotent replay and 404 dispatch.
- The candidate CI downloads the exact supplied SQLite backup from the private rehearsal branch and imports it into a fresh disposable PostgreSQL 16 database. Run 49203315000 passed: all 40 SQLite source tables were accounted for as mapped or explicitly excluded; 13 players imported; 39 native tables, 41 foreign keys and 82 indexes; canonical hashes reconciled for every mapped table.
- The same run compared the 46-field public projection for all 13 players against the SQLite game oracle at a fixed timestamp. The one test-only cooperative for two players is excluded under the owner's earlier instruction to rebuild that test-only data cleanly. Active-farmer replay differs for four players because PostgreSQL implements the owner-approved individual animal-care behavior; these are post-import lifecycle/output differences, not import data loss. The owner has reconfirmed that each animal must be fed, watered and treated individually, while bulk actions remain available. The imported player rows themselves passed canonical source-to-target hashes. Keep the source-to-target import hash audit as the data-preservation gate, and test individual-care behavior independently rather than treating legacy grouped-care output as the expected result. This is a CI rehearsal on disposable targets, not a live cutover.
- Player administration is partially ported: search/detail, referrals, alerts, audit/Stars history, resource grants, cosmetics, farmer days, suspension/reactivation. Admin grants mark seed provenance excluded from MGR conversion.
- MGR admin view exposes a zeroed PostgreSQL state. MGR wallet proof, conversion, withdrawal and transaction actions remain disabled; no MGR balances or ledger were migrated.
- Production Railway exposes 36 variable names through the connected API, but values are redacted; no sealed variables were reported. The transfer inventory and exact PostgreSQL/R2 mapping are documented in `POSTGRESQL_ENVIRONMENT_MAP.md`. No secret values were exported through this integration.

## Remaining cutover blockers

1. **Legacy route parity:** compare every legacy route/request/response/status code with PostgreSQL. Outstanding route families are documented in `HTTP_ROUTE_PORT_MAP.md`, including TON/MGR actions (intentionally locked), admin backup/Railway operational endpoints, full cooperative public-state composition, provider-signed Ads delivery, Stars provider rehearsal and exact remaining frontend response parity. Admin event CRUD, code CRUD/status, durable automatic-code setting, leased Telegram publication outbox worker and six-hour automatic code generation are ported. Market moderation routes for snapshots, abuse/risk, restrictions, decisions and player notes are also mounted behind the admin secret. Their HTTP tests passed in run 49197764170. Telegram code publication is only activated when BOT_TOKEN and CODES_CHAT are configured. No route may be represented by a fake success response.
2. **Public projection and individual care:** the fixed-timestamp 46-field comparison executed for all 13 players. The test-only co-op exclusion is owner-directed. The active-farmer output differences are the explicitly owner-approved individual animal-care behavior; they are not a cutover blocker by themselves. Preserve exact canonical row-hash reconciliation before lifecycle replay, and independently test per-animal feeding/watering/treatment, bulk care, resource accounting and deterministic scheduling against the agreed new behavior.
3. **Lifecycle parity:** the server configures the ordered lifecycle from PostgreSQL adapters and startup fails closed if required hooks are absent. Still prove it runs exactly once for authenticated reads, mutations, callbacks and secondary-player cooperative actions, including farmer offline replay and weekly/referral effects, against the SQLite oracle.
4. **Provider rehearsal:** test Telegram Stars invoice/pre-checkout/successful-payment and Adsgram/Monetag callbacks against provider-shaped signed requests, with duplicate delivery, retries and DB-failure recovery. Keep external calls outside DB transactions.
5. **Concurrency and idempotency:** run multi-session races for final stock, seed/provenance, code redemption, cooperative two-player actions, market expiry/purchase, Stars and provider callbacks. Verify deterministic locks and durable request replay.
6. **PostgreSQL backup and restore:** guarded custom-format backup/verify/restore passed against synthetic and full native imported snapshots. The full native backup passed the 13-player table/hash audit plus public-state oracle. A real testnet R2 upload/download/restore drill also passed with SHA-256 verification and exact public-table row-count comparison (40 tables); evidence and object prefix are recorded in `POSTGRESQL_BACKUP_RESTORE.md`. Still pending: production-bucket isolation/configuration, bucket versioning/retention, recurring backup scheduling, measured RPO/RTO and a production restore drill.
7. **Production environment migration:** export the 36 production variable values from an owner-authenticated Railway CLI session to a secure local file; map preserved provider secrets and replace only DB/pool/PG settings. Do not paste secrets into chat or commit them. Verify all required variables in the isolated service.
8. **Capacity/operations:** measure pool saturation, latency, connection recovery, leases, job ownership, memory and restart recovery under expected concurrency.
9. **Full migration rehearsal:** the supplied snapshot passed native import, full-data backup, restore to a separate database and post-restore row/hash reconciliation. Repeat from a fresh final production snapshot into a fresh PostgreSQL target, reconcile excluded-row counts and sequences, and run gameplay regression against that imported data.
10. **Cutover/rollback runbook:** a detailed draft now exists in POSTGRESQL_CUTOVER_RUNBOOK.md. The freeze/final-delta sequence, environment switch, health gates, monitoring and rollback procedure still need an owner-reviewed dry run and a tested rollback rehearsal.

## Safety boundaries

- Do not change `main` or production Railway.
- Do not point the production bot at this PostgreSQL database.
- Do not enable MGR/TON transactions or Stars provider routes until their feature-specific gates pass.
- Do not remove the SQLite production source or its backups.
- A successful CI workflow or importer rehearsal alone does not authorize cutover.

## Next acceptance sequence

1. Finish the remaining route ports and exact frontend contract tests.
2. Preserve canonical import hash reconciliation; add explicit individual-care behavior and resource-accounting assertions, then complete lifecycle/callback/concurrency tests.
3. Configure production R2 bucket isolation, retention/versioning and recurring backup scheduling; measure RPO/RTO and complete a production restore drill.
4. Run a fresh full-data import rehearsal and reconciliation.
5. Export/map production variables securely and prepare the owner-reviewed cutover/rollback runbook.
6. Present the evidence and request explicit cutover authorization only after all gates are green.
