# PostgreSQL Telegram Stars payment boundary

## What this tranche proves

`processTelegramStarsPayment(pool, payment, applyCredit)` is the PostgreSQL transaction boundary for one Telegram Stars charge:

1. Claims `payments.charge_id` with `ON CONFLICT DO NOTHING RETURNING`.
2. A duplicate charge returns `{ applied: false, reason: "duplicate" }` and does not run business credit logic.
3. The player row is locked with `SELECT ... FOR UPDATE`.
4. The caller's SQL-only credit callback runs on the same transaction client.
5. Payment claim and balance/inventory credit commit together. A callback error, missing player, or failed write rolls the claim back too.

The callback must not perform Telegram, TON, AdsGram, HTTP, or process-local side effects. Those belong in a durable outbox after the transaction commits.

## Tests

The PostgreSQL 18 integration test delivers the same charge concurrently and verifies:
- exactly one transaction wins;
- the business credit callback executes once;
- the player balance increases once;
- exactly one payment row exists;
- a forced credit failure rolls back both the player update and payment claim;
- a payment for a nonexistent player leaves no payment claim behind.

## Not yet migrated

This helper is not wired into `server.js`. The current production webhook and all Stars product handlers still call synchronous SQLite-backed game methods. They must be ported as a complete product-by-product transaction set (seeds, animals, water, remedies, acceleration, decorations, welcome pack, farmer plans, and plot watering), with invoice payload/amount validation preserved. Do not point the webhook at PostgreSQL until every product handler has a tested SQL-only credit callback and an outbox policy.

The pre-checkout Telegram API response must remain outside the database transaction. A successful payment update must be acknowledged even when it is a duplicate, after the durable claim/result has been checked.

## Safety

This branch only adds isolated PostgreSQL code and CI coverage. It does not change `server.js`, connect Railway production, import production data, deploy, or alter the SQLite source of truth.
