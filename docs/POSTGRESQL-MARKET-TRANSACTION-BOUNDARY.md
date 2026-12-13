# PostgreSQL market transaction boundary

## What this tranche proves

`processMarketRequest(pool, request, mutate)` provides the durable request-ID boundary:
- claims the unique request ID inside the transaction;
- rejects reuse of a request ID by a different actor or action;
- replays the saved JSON result for a duplicate delivery;
- saves the result in the same transaction as the market mutation;
- rolls back the request claim and every partial write if the mutation fails.

`lockMarketPurchase(client, ...)` locks the listing first, then locks buyer and seller rows in ascending player-ID order. The caller must still validate listing status, expiry, item/payment quantities and balances, and perform conditional stock updates plus ledger writes in that same transaction.

## PostgreSQL 18 tests

- Concurrent duplicate request ID: one mutation callback runs; the other receives the committed result.
- Two different buyers competing for the last unit: one succeeds, one fails, stock never becomes negative, and only one ledger row is written.
- Forced mutation failure: request claim and partial balance update both roll back.

## Not yet migrated

This is not wired into `server.js`. Production market handlers still use synchronous SQLite and `BEGIN IMMEDIATE`. The complete market port must include publish, buy, cancel, review, expiry/refund processing, provenance splits, market risk/restriction records, rate limits and all associated ledger writes. Risk inspection and external notifications must be made transaction-safe or moved to an outbox. No live market traffic may be sent to this helper until the entire flow is ported and tested.

No production database, Railway service, SQLite file, or deployment is changed by this tranche.
