# PostgreSQL adapter pilot (isolated)

## Status

A small PostgreSQL connection boundary now exists at `src/db/postgres.js`. It is deliberately not imported by `server.js`, so the running SQLite application cannot switch databases accidentally.

## What the boundary provides

- An explicitly configured connection pool with a bounded maximum size.
- A health check.
- Parameterized query access.
- A transaction helper that checks out one client and uses that same client for BEGIN, every statement, COMMIT, or ROLLBACK.
- Exact signed 64-bit integer validation using decimal strings and BigInt; no conversion through JavaScript Number.
- An explicit close operation.

## Safety decisions

- No automatic database selection or fallback.
- No live dual-write.
- No SQLite changes, data import, or production deployment.
- No financial/game module is connected to this adapter yet.
- The PostgreSQL driver is installed only in the disposable GitHub Actions runner; it is not added to the app's dependencies.
- Tests use only a temporary PostgreSQL 16 database created for CI.

## Acceptance checks

The CI smoke test exercises the adapter's health check, exact integer validation and BIGINT round-trip, transaction commit and rollback, duplicate-reference rejection, and 100 concurrent increments without lost updates.

Passing this pilot validates the database boundary mechanics only. It does not yet validate the complete game schema, production traffic, or a migration of player data.

## Next gate

Before connecting any game feature, trace a candidate feature end-to-end: route, authentication middleware, automatic game-state advancement, SQL reads/writes, rewards, and existing tests. Prefer a feature with no balance, inventory, crop progression, reward, payment, or MGR side effects. Keep the SQLite implementation authoritative until equivalence and recovery rehearsals pass.
