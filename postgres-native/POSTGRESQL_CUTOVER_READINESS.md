# PostgreSQL cutover readiness — 2026-12-14

## Decision

**NO-GO for production cutover.** This branch is an integration/rehearsal candidate only. Do not merge it into `main`, deploy it to the production Railway service, change the production database URL, or enable player traffic until every blocker below is closed and the owner explicitly authorizes cutover.

Production Railway project `triumphant-wholeness` and its SQLite database remain untouched.

## Verified

- Isolated Railway PostgreSQL 18 service is online in a separate Railway project; it is not the production service.
- The supplied SQLite snapshot `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite` passed SQLite integrity checks and contained 40 tables / 3,958 rows.
- A disposable import rehearsal loaded 40 tables / 3,958 rows into isolated PostgreSQL; 22 indexes were present and importer reconciliation reported `IMPORT_OK`.
- The isolated PostgreSQL database is not connected to live players.
- Test branch: `test/postgresql-full-suite-20261214`.
- Latest completed full workflow with checksum verification, admin event/code routes, market moderation, farmer-level lifecycle initialization and expanded runtime smoke (run 49198503788) passed legacy regression, MGR exchange regression, PostgreSQL native integration (419 tests, 0 failures), actual server runtime smoke, PostgreSQL backup/restore rehearsal, and frontend syntax checks.
- Runtime smoke exercised PostgreSQL boot/migrations, static Mini App/admin/TON manifest, path traversal guard, authenticated admin stats/community/events/codes/market moderation, MGR read-only/locked transactions, Telegram auth, public state/ranking, event gift claim, seed purchase, farmer trial/config/seed transfer, water inventory, notification preference, themes, decorations, sowing, idempotent replay and 404 dispatch.
- The candidate CI now downloads the exact supplied SQLite backup from the private rehearsal branch and imports it into a fresh disposable PostgreSQL 16 database before the rest of regression. Run 49201104339 passed: all 40 SQLite source tables were accounted for as mapped or explicitly excluded; 13 players imported; 39 native tables, 41 foreign keys and 82 indexes; canonical hashes reconciled for every mapped table.
- The same run compared the 46-field public projection for all 13 players against the SQLite game oracle at a fixed timestamp. All non-excluded fields matched. The only recorded intentional deltas are the one test-only cooperative and the user-requested individual animal-care/farmer replay behavior for players with an active farmer. This is a CI rehearsal on a disposable target, not a live cutover.
- Player administration is partially ported: search/detail, referrals, alerts, audit/Stars history, resource grants, cosmetics, farmer days, suspension/reactivation. Admin grants mark seed provenance excluded from MGR conversion.
- MGR admin view exposes a zeroed PostgreSQL state. MGR wallet proof, conversion, withdrawal and transaction actions remain disabled; no MGR balances or ledger were migrated.
- Production Railway exposes 36 variable names through the connected API, but values are redacted; no sealed variables were reported. The transfer inventory and exact PostgreSQL/R2 mapping are documented in `POSTGRESQL_ENVIRONMENT_MAP.md`. No secret values were exported through this integration.

## Remaining cutover blockers

1. **Legacy route parity:** compare every legacy route/request/response/status code with PostgreSQL. Outstanding route families are documented in `HTTP_ROUTE_PORT_MAP.md`, including provider-signed Ads end-to-end verification, several operational/admin endpoints and exact public-state golden comparison. Admin event CRUD, code CRUD/status, durable automatic-code setting, leased Telegram publication outbox worker and six-hour automatic code generation are ported. Market moderation routes for snapshots, abuse/risk, restrictions, decisions and player notes are also mounted behind the admin secret. Their HTTP tests passed in run 49197764170. Telegram code publication is only activated when BOT_TOKEN and CODES_CHAT are configured. No route may be represented by a fake success response.
2. **Public projection golden test:** the fixed-timestamp 46-field comparison for all 13 players passed in run 49201104339. Before cutover, review the recorded intentional deltas (test-only cooperative clean rebuild and individual animal-care farmer replay) and run the same comparison against a fresh final production snapshot. A successful runtime smoke is not a substitute.
3. **Lifecycle parity:** the server configures the ordered lifecycle from PostgreSQL adapters and startup fails closed if required hooks are absent. Still prove it runs exactly once for authenticated reads, mutations, callbacks and secondary-player cooperative actions, including farmer offline replay and weekly/referral effects, against the SQLite oracle.
4. **Provider rehearsal:** test Telegram Stars invoice/pre-checkout/successful-payment and Adsgram/Monetag callbacks against provider-shaped signed requests, with duplicate delivery, retries and DB-failure recovery. Keep external calls outside DB transactions.
5. **Concurrency and idempotency:** run multi-session races for final stock, seed/provenance, code redemption, cooperative two-player actions, market expiry/purchase, Stars and provider callbacks. Verify deterministic locks and durable request replay.
6. **PostgreSQL backup and restore:** guarded PostgreSQL custom-format backup/verify/restore script and runbook are present. CI passed archive creation, SHA-256 manifest verification, archive listing and restore into a separate database (39 public tables / 1 synthetic player). This is not the full 3,958-row rehearsal database. Offsite R2 restore, retention/versioning, measured RPO/RTO and a production restore drill remain pending.
7. **Production environment migration:** export the 36 production variable values from an owner-authenticated Railway CLI session to a secure local file; map preserved provider secrets and replace only DB/pool/PG settings. Do not paste secrets into chat or commit them. Verify all required variables in the isolated service.
8. **Capacity/operations:** measure pool saturation, latency, connection recovery, leases, job ownership, memory and restart recovery under expected concurrency.
9. **Full migration rehearsal:** the supplied snapshot passed a full native import rehearsal with all 40 source tables accounted for, 13 players, 39 native tables, 41 foreign keys, 82 indexes and canonical hashes for all mapped rows. Repeat from a fresh final production snapshot into a fresh PostgreSQL target, reconcile excluded-row counts and sequences, and run gameplay regression against that imported data.
10. **Cutover/rollback runbook:** a detailed draft now exists in POSTGRESQL_CUTOVER_RUNBOOK.md. The freeze/final-delta sequence, environment switch, health gates, monitoring and rollback procedure still need an owner-reviewed dry run and a tested rollback rehearsal.

## Safety boundaries

- Do not change `main` or production Railway.
- Do not point the production bot at this PostgreSQL database.
- Do not enable MGR/TON transactions or Stars provider routes until their feature-specific gates pass.
- Do not remove the SQLite production source or its backups.
- A successful CI workflow or importer rehearsal alone does not authorize cutover.

## Next acceptance sequence

1. Finish the remaining route ports and exact frontend contract tests.
2. Complete 46-field golden comparisons and lifecycle/callback/concurrency tests.
3. Complete the offsite R2 restore drill, retention/versioning, measured RPO/RTO and operational monitoring.
4. Run a fresh full-data import rehearsal and reconciliation.
5. Export/map production variables securely and prepare the owner-reviewed cutover/rollback runbook.
6. Present the evidence and request explicit cutover authorization only after all gates are green.
