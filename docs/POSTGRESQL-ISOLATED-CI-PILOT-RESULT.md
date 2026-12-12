# PostgreSQL isolated pilot — first CI result

Date: 2026-12-12
Branch: `work/postgresql-scalability`
Workflow: `PostgreSQL isolated pilot`
Successful run: https://github.com/maurioccelli-commits/Granja-server/actions/runs/48940302614
Test commit: `b19cab07847c0348cc88a591be53f6f7ec05b2c4`

## Result

The disposable PostgreSQL 16 service started in GitHub Actions and the dedicated smoke-test job completed successfully.

Verified in the successful run:

- Connection to the temporary PostgreSQL database.
- Exact BIGINT round-trip for `9007199254740993`, above JavaScript's safe integer range.
- Transaction commit across balance and ledger writes.
- Transaction rollback removes both the balance change and its ledger entry.
- Duplicate economic references are rejected by a unique constraint.
- 100 concurrent atomic increments complete with the exact expected final balance.
- Connection pool closes cleanly.

The job log contains:
```
POSTGRESQL_CI_SMOKE_OK
Conexión, BIGINT exacto, commit, rollback, referencia única y 100 escrituras concurrentes: OK
```

## What this proves — and what it does not

This proves the selected PostgreSQL driver and the basic transaction/concurrency safeguards work in an isolated CI environment. It does not yet prove the game application has been migrated, that all current SQLite queries have PostgreSQL equivalents, or that the full game economy is ready for PostgreSQL.

No Railway database was created. No Railway service, deployment, volume, environment variable, R2 bucket, Telegram bot, wallet, or player record was changed. The driver was installed only inside the temporary GitHub Actions runner; project dependencies and lockfiles were not changed.

## Next gate

Build the smallest application-side PostgreSQL adapter and test it independently. Then inventory and port one low-risk feature end-to-end, with the existing SQLite test suite still passing. Do not start with player balances, withdrawals, MGR reserves, or other financial paths.


## Second stage: isolated adapter validation

- Workflow run: https://github.com/maurioccelli-commits/Granja-server/actions/runs/48940895695
- Result: completed successfully.
- The new `src/db/postgres.js` boundary was exercised against a disposable PostgreSQL 16 service in GitHub Actions.
- Confirmed: health check, exact integer-string validation including signed 64-bit overflow rejection, exact BIGINT round-trip, transaction commit/rollback, unique-reference rejection, and 100 concurrent increments without lost updates.
- The PostgreSQL driver remains installed only in the CI runner; it is not in the application's dependencies.
- The adapter is not imported by `server.js`; no game route uses PostgreSQL yet.
