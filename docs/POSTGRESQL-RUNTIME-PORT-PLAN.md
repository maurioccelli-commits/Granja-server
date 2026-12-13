# PostgreSQL runtime port — staged plan

## Scope of this tranche

This branch adds transaction primitives only. It does **not** switch the application
runtime, does not connect to Railway PostgreSQL, does not import production data,
and does not alter SQLite.

## New primitives

- `withPgTransaction(pool, work, options)`: one checked-out client per transaction,
  explicit isolation allowlist, rollback on callback/commit failure, guaranteed release.
- `lockPlayers(client, ids)`: deduplicates and sorts player IDs before
  `SELECT ... FOR UPDATE`, establishing a consistent lock order.
- `lockMarketListing(client, id)`: locks a listing before inventory/stock decisions.
- `claimTelegramPayment(client, payment)`: atomically claims a Stars charge using the unique `payments.charge_id`; the caller may credit the player only when it returns true, in the same transaction.
- `claimMarketRequest(client, request)`: reserves a unique market request ID before mutation; a duplicate caller reads and replays the committed result instead of repeating the action.

There is intentionally no automatic retry. Retrying a transaction that includes
non-idempotent business logic or external effects can duplicate credits, rewards,
or notifications. A future retry wrapper must be built only around operations with
durable idempotency keys and SQL-only transaction callbacks.

## Required port order

1. Database interface and schema compatibility; preserve SQLite behavior.
2. Player action boundary: lock player row, load state, calculate, persist, commit.
3. Payment webhook: unique provider transaction key; insert claim with
   `ON CONFLICT DO NOTHING RETURNING`; credit only when the claim succeeds.
4. Market: request-key claim, listing lock, buyer/seller locks in ascending ID,
   conditional stock update, ledger insert, saved response — one transaction.
5. Cooperatives: ordered player locks and a durable daily-limit constraint.
6. MGR withdrawals: conditional state transitions and single-credit refund rules.
7. Rate limits and scheduled tasks: database-backed counters, leases, fencing tokens.
8. Outbox for Telegram/TON/AdsGram side effects, dispatched after commit.

## Safety gates

- Never use production PostgreSQL as a rehearsal target.
- Never run SQLite startup migrations during import.
- Compare all 40 table counts, primary keys, sequence high-water marks and canonical
  content hashes after a fresh-snapshot rehearsal.
- Exercise duplicate Telegram Stars charges/webhooks (including concurrent delivery), duplicate market request IDs (including concurrent delivery), competing market buyers, same-player actions,
  cooperative help limits, withdrawal approve/reject races, worker lease expiry,
  and process termination between commit and external delivery.
- Prove backup restore to a separate database before any cutover.
- Keep production SQLite as source of truth until every gate is green and the
  owner explicitly authorizes the final cutover.

## Important limitation

The helpers in this tranche are not yet wired into `server.js`. Passing their unit
tests is not evidence that the application is PostgreSQL-ready. Runtime conversion
must be performed by domain boundary, with integration tests against disposable
PostgreSQL 18.
