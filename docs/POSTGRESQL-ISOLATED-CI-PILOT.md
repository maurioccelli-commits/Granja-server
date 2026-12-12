# PostgreSQL pilot: isolated validation plan

## Purpose

Validate PostgreSQL connectivity and the database behaviours required by Mini Granja without provisioning a paid Railway database, changing the running Testnet service, or touching Production.

The pilot runs only in GitHub Actions with a disposable PostgreSQL service container. It must not use Railway credentials, Cloudflare R2 credentials, Telegram tokens, TON keys, or any live player data.

## What the source audit confirms

- The current application is built around Node's synchronous `node:sqlite` API. This is not a drop-in replacement for PostgreSQL.
- Several accounting modules receive a SQLite database object and issue SQLite-specific SQL and schema checks. They cannot be pointed at a PostgreSQL pool without a deliberate adapter or rewrite.
- MGR balances, ledger deltas, withdrawal amounts, reserve caps, and fee accounting depend on exact integer arithmetic. Nano-MGR values must remain exact; never route them through JavaScript floating-point numbers.
- Seed provenance is fail-closed: missing or incomplete provenance is excluded from conversion. Migration must preserve that rule and all existing provenance.
- Multi-table economy operations currently rely on SQLite's `BEGIN IMMEDIATE`. In PostgreSQL, each such operation must use one checked-out client for the complete BEGIN / statements / COMMIT-or-ROLLBACK sequence. Calling `pool.query` separately for statements in a transaction is unsafe.
- The existing CI workflow runs the broad game and MGR tests but has no PostgreSQL service or PostgreSQL integration stage.

## Pilot scope (no production change)

1. Add a disposable PostgreSQL service container to a separate workflow or a dedicated job, with health checks and a test-only database/user/password.
2. Install the PostgreSQL driver only in the isolated development branch when the smoke-test implementation is ready; do not add runtime database switching yet.
3. Verify connection startup, parameterized queries, transaction commit, transaction rollback, unique-reference protection, concurrent updates, and clean pool shutdown.
4. Verify exact signed 64-bit boundary values and nano-MGR round trips. Reject overflow and any lossy numeric conversion.
5. Run concurrent debits/credits against a shared test account and assert that balances, ledger totals, reserve availability, and unique references reconcile exactly.
6. Simulate a process/test interruption before commit and prove no partial economic operation remains.
7. Run the existing SQLite test suite unchanged alongside the pilot. The PostgreSQL pilot must not weaken, skip, or replace existing tests.

## Required safeguards

- Keep the current SQLite implementation and its R2 backups untouched throughout the pilot and migration.
- No automatic dual-write to SQLite and PostgreSQL in live services.
- No live data import until a repeatable, isolated copy/restore rehearsal exists.
- No production cutover until table-by-table row counts, key relationships, balances, ledgers, reserve totals, seed provenance, withdrawals, fee credits, and historical records reconcile.
- Do not enable a rollback plan that silently writes to two databases. Cutover and rollback must have a single authoritative database at each stage.
- Set explicit connection-pool limits and monitor waiting clients; never create one database connection per player/request.
- Keep migrations separate from normal application traffic and make schema changes versioned and repeatable.

## Acceptance gates

The pilot is successful only if all of the following are true:

- PostgreSQL starts reliably in CI and the app-side test client connects.
- Transaction commit/rollback and concurrent-update tests pass repeatedly.
- All exact-value tests pass, including boundary and overflow cases.
- Economy invariants reconcile to zero discrepancy after concurrent tests.
- Existing project tests still pass.
- No Railway service, volume, variable, deployment, R2 bucket, Telegram bot, wallet, or player record was modified.

## Explicitly out of scope

- Creating a Railway PostgreSQL instance or incurring recurring hosting costs.
- Deploying any branch to Railway.
- Switching Testnet or Production to PostgreSQL.
- Importing real player records.
- Enabling MGR exchange, wallet signing, withdrawals, or on-chain operations.
- Replacing the HTTP server framework or restructuring all routes at the same time as the database migration.

## Next implementation step

Build the disposable CI PostgreSQL smoke-test job and a small database test module first. Only after it passes should the team design the application repository/transaction boundary that will replace direct SQLite calls. Migrate one low-risk read/write slice before touching player state or financial accounting.
