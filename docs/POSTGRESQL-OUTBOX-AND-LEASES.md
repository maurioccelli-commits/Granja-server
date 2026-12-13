# PostgreSQL transactional outbox and worker leases

## Included

- `enqueueOutboxEvent(client, event)`: inserts an event in the caller's business transaction, deduplicated by a stable idempotency key. Reusing a key with a different topic or JSONB payload fails closed.
- `claimOutboxBatch(pool, ...)`: claims ready or lease-expired rows using `FOR UPDATE SKIP LOCKED`, assigns a worker ID and a fresh per-event lease token, and increments attempts.
- `completeOutboxEvent(pool, ...)`: acknowledges only when the current lease token matches.
- `failOutboxEvent(pool, ...)`: releases the lease, schedules exponential retry, and moves an exhausted event to `dead`.

The lease token is a fencing token: a worker that resumes after its lease has expired cannot acknowledge an event reclaimed by another worker.

## CI coverage (PostgreSQL 18)

- Duplicate event insertion returns the same ID without creating a second row.
- Same idempotency key with different payload is rejected.
- Concurrent workers do not receive overlapping active leases.
- Expired lease is reclaimed with a new token.
- Stale worker acknowledgement is rejected; current lease acknowledgement succeeds.
- Retry delay and dead-letter transition are verified.

## Integration requirements not yet implemented

This helper is not wired into the game runtime. The application must enqueue outbox events in the same transaction as each business mutation, then run a worker that dispatches Telegram/TON/AdsGram effects outside the transaction. Each provider action must itself be idempotent where possible. Delivery is at-least-once, not exactly-once: a worker can crash after the external provider accepted a request but before the outbox acknowledgement. For such operations, use provider idempotency keys or a reconciliation/status check; never claim universal exactly-once delivery.

Scheduled game jobs and offline-player calculations also need their own lease/claim semantics and must be ported separately. The outbox is not a substitute for the player-action transaction boundary.

No production database, Railway service, SQLite file, or deployment is modified by this tranche.
