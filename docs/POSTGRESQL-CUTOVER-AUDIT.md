# PostgreSQL cutover audit — runtime write inventory

Audit basis: `main` at `d4b79ee4405a1256814a8ce82c7d7d131f30e736`.
This is an implementation checklist, not a claim that PostgreSQL runtime is ready.
No production database, Railway service, or player data was changed.

## Executive finding

The runtime is not a database-adapter swap. `server.js` constructs synchronous SQLite
`DatabaseSync`, creates/migrates schema in `openDb()`, and directly executes SQL in gameplay,
HTTP callbacks, scheduled work, administration, and the marketplace. Existing PostgreSQL
importer and transaction primitives are groundwork, not a production runtime port.

**SQLite remains the sole production source of truth until every write path is ported,
parity-tested, and cutover/rollback rehearsals are approved.**

## Critical player-state transaction

The current `act(id, name, fn)` boundary runs in one SQLite `BEGIN IMMEDIATE` transaction:

1. `ensure()` / load player and account checks;
2. `granjeroTrabaja()` (offline farmer simulation);
3. `accrue()` (plots, staking, animal production);
4. `roll()` (daily/periodic quests and streaks);
5. `fmLimpiar()`, action callback, `pedidosSemana()`, `refCheck()`;
6. `put()` (player snapshot and seed-provenance invariants);
7. commit and response view.

A PostgreSQL implementation must preserve this atomic unit. Market listing, payment, inventory,
seed provenance, ledger, and both player snapshots must not be split across transactions.
Lock affected players in deterministic ascending ID order; lock a listing before changing stock.
Offline simulation must use a transaction-consistent state/time model.

## Write-path inventory

| Domain | Current write surface | Required safety property |
|---|---|---|
| Player creation / legacy migration | `ensure()`, `openDb()` | Versioned migrations outside serving traffic; idempotent creation |
| Player actions | `act()`, `put()`, offline simulation | One transaction per action; row locks; exact time/provenance parity |
| Stars payments | Multiple payment handlers and `payments` inserts | Unique charge claim and reward in same transaction; replay cannot reward twice |
| Marketplace | Expiry, publish, buy, cancel, review; player inventory, listing stock, ledger, request IDs | Atomic balances and stock; replay stored result; one expiry refund; preserve 2% fee and seed provenance |
| Market risk/admin | Rate limits, abuse/risk events, restrictions, notes, decisions | Atomic limits and durable audit trail |
| Cooperatives | Create/join/leave, visits/help, ownership transfer | Serialize capacity; lock both players in sorted order; help and both player states commit together |
| Referrals/rankings | Referral qualification; weekly/monthly score UPSERTs | Atomic qualification/reward; preserve Argentina timezone periods |
| Codes | Redemption insert + use counter; code status/posting | One-time redemption and usage increment atomic; race-safe max uses |
| Ads / rewarded video | Ad logs/limits, Monetag tickets/events/rewards, farm activity | Claim external event once; reward and audit commit together |
| Community claims | Unique claim and reward effects | Claim uniqueness and reward in same transaction |
| Events/schedules | Event transitions and admin logs | Conditional transitions; durable leases; no duplicate effects |
| MGR | Wallet registration/approval, proof, withdrawal reserve/refund/finalize, ledger | Network-bound verification; exact nano-unit accounting; conditional transitions and unique tx hash |
| Administration | Gifts, cosmetics, premium farmer, bans, event/code/market changes | Mutation and admin audit record atomic |
| Notifications/activity | Player extra/nt_at, last_seen, farm_activity, alerts | Avoid lost updates; classify telemetry vs authoritative state |
| Housekeeping | Abuse pruning, risk cleanup, offer expiry | Durable leases/fencing and idempotent jobs across replicas |

## Hazards confirmed in source

- `openDb()` creates tables and performs legacy player conversions and staking initialization
  at startup. These must become explicit, ordered PostgreSQL migrations, not gameplay startup work.
- Many writes bypass `act()`: bans, last-seen, notification preferences, admin logs, wallet and
  withdrawal changes, rewarded-video callbacks, codes, events, market restrictions and risk review.
- Cooperative visit/help updates two player snapshots. Lock both IDs in sorted order and commit
  both snapshots with help log and resource consumption.
- Marketplace expiry returns remaining stock to the seller and writes ledger/state changes.
  Multiple workers must not return the same stock twice.
- Stars and rewarded-ad callbacks are external retries. Claim the unique event and reward in one
  DB transaction; keep network calls outside retryable DB transactions.
- MGR withdrawal rejection refunds balance and appends a ledger entry. Pending-to-rejected,
  refund, and ledger insert must be one conditional transaction.
- In-memory ad hints, code-attempt counters, caches, and scheduler timers must be classified:
  fairness, limits, and rewards need durable coordination before enabling multiple replicas.
- PostgreSQL BIGINT values must be handled as BigInt or deliberately normalized; converting
  large IDs or nano-token amounts to JS Number is unsafe.
- Preserve SQLite ordering/collation behavior, including `codes.sqlite_rowid` and
  case-insensitive cooperative names.

## Acceptance gates before production cutover

1. Map every mutation above to a PostgreSQL transaction.
2. Preserve the existing SQLite behavior with domain tests.
3. Differential fixtures: same initial DB, clock, RNG, and actions must yield identical
   authoritative player state, ledgers, rankings, rewards, and market results.
4. Concurrency tests for player actions, market stock, Stars charges, code max-uses, ad rewards,
   coop capacity/help, MGR withdrawals, and job leases.
5. Replay callbacks and simulate crashes at transaction boundaries; test outbox retries.
6. Import a fresh read-only production backup into isolated PostgreSQL; compare counts,
   constraints, canonical per-table hashes, identity sequences, and business invariants.
7. Demonstrate restore and rollback to untouched SQLite.
8. Run shadow-read/compare without writing gameplay state to PostgreSQL.
9. Obtain explicit approval for final cutover. Do not route production traffic, merge/deploy
   the runtime port, or switch source of truth before approval.

## Scope limitation

This audit does not claim the runtime port, differential suite, restore rehearsal, shadow mode,
or production cutover is complete. Importer and transaction-primitive tests alone do not pass
these gates.

## Player action transaction closure — verified against current main

A focused source trace of `get()`, `ensure()`, `put()`, `act()`, `weekAdd()`,
`refCheck()`, `pedidosSemana()`, and `view()` adds these concrete requirements:

- `ensure()` currently performs SELECT-then-INSERT inside SQLite's
  `BEGIN IMMEDIATE`. PostgreSQL must use an idempotent INSERT/UPSERT and then lock
  the player row; the row lock must precede loading the mutable snapshot.
- `get()` hydrates JSON fields (`plots`, `seeds`, `stakes`, `earned`,
  `collects`, `animals`, `extra`) and normalizes legacy MGR provenance in memory.
  Malformed JSON must fail closed; missing legacy provenance must follow the same
  fail-closed normalization rules, not silently become eligible.
- `put()` validates seed, stake, earned, and farm-manager seed provenance before
  persisting the authoritative player snapshot. PostgreSQL save must retain all
  these assertions and update the same authoritative fields, including `nt_at`.
- `weekAdd()` writes both `monthly` and `weekly` score rows with additive UPSERTs.
  Those writes are part of the action's transaction and must not be deferred or
  independently retried.
- `refCheck()` may update `referrals.done` when harvest qualification is reached.
  The qualification transition must be atomic with the player action.
- `pedidosSemana()` may rebuild weekly orders and stores them in `player.extra.po`;
  this state must be included in the same player snapshot save.
- `view()` performs additional reads (ad limits, referral aggregates, rankings and
  weekly prize eligibility). In SQLite, `act()` commits before calling `view()`.
  The current PostgreSQL helper builds the view inside its transaction. This is a
  deliberate semantic difference: decide whether to preserve post-commit read timing
  or accept a transaction-consistent response, then test it explicitly. Do not
  accidentally persist response-only mutations made by view helpers.

The isolated PostgreSQL player-action helper and its real-PostgreSQL concurrency,
offline-progress, ban, ordering and rollback tests pass. They are not called by
production `server.js`; this is not evidence of a live runtime port.

### Post-commit response view — implemented in isolated player-action helper

The PostgreSQL player-action helper was adjusted to match SQLite's observable
boundary: it now commits the player mutation and releases the transaction client
before calling `buildView`. The view adapter receives the pool (not the completed
transaction client), so it can perform fresh reads without retaining the player
write lock. Real-PostgreSQL tests now assert that the saved state is visible from
a fresh pooled query during view construction.

Important consequence retained from SQLite: if response-view construction fails,
the player mutation has already committed. A client retry must therefore be
protected by request/action idempotency at the relevant endpoint; this helper
does not invent a generic action ID or claim exactly-once delivery. The test suite
now explicitly proves that a forced post-commit view failure leaves the mutation
committed, while a persistence failure before commit rolls it back.

## Client request identity and player-action retry audit

A source trace of `public/index.html` and the authenticated `/api/*` dispatcher found:

- The shared `api(path, body)` helper sends `x-init-data` and JSON but no
  `Idempotency-Key`, request ID, or stable action ID.
- The shared `call()` helper prevents overlapping UI calls with a process-local
  `busy` flag, but this is not a durable guarantee: it does not cover browser
  reloads, multiple tabs/devices, client timeouts, reverse-proxy retries, or a
  response lost after the server committed.
- The marketplace is the exception: `marketAction()` generates a fresh
  `crypto.randomUUID()` per invocation and includes it as `requestId`. This
  protects duplicate delivery of that same request ID, but a second user click
  creates a new ID and is a new operation.
- Telegram Stars uses `telegram_payment_charge_id` as its durable payment
  identity; Monetag uses `ymid`; community claims have a unique player/kind/
  item/day key and event ID. These are domain-specific idempotency boundaries.
- Ordinary state-changing game routes (plant, harvest, buy seeds with harvest
  currency, water, animal actions, missions, streaks, achievements, event
  rewards, co-op actions and others) do not carry a generic request identity
  from the client. Some rules naturally prevent repeating a completed action,
  but that is not equivalent to replaying the original result and does not
  protect every action from a lost-response retry.

### Required safe design before enabling PG action routes

1. Add a client-generated action key for each mutating intent and preserve that
   key when retrying the same intent; do not mint a new key for transport retry.
2. Add a durable `player_action_requests` ledger with a unique request key,
   player ID, canonical route/action name, payload fingerprint, status/result,
   and created/expiry metadata. A reused key with a different player, route,
   or payload must be rejected as a conflict.
3. Claim the key, mutate the player snapshot, update score/referral rows and
   persist the replayable result in one PostgreSQL transaction. A crash before
   commit must leave no claim or mutation; a crash after commit must replay the
   stored result without repeating rewards.
4. Build the response view only after commit, preserving the existing SQLite
   boundary. Store the domain result separately from response-only view data.
5. Keep external effects (Telegram, TON, Ads providers) behind their own
   provider transaction IDs/outbox workflows; never assume a database key
   makes a remote side effect exactly-once.
6. Test same-key/same-payload concurrent requests, same-key/different-payload
   conflict, same-key/different-player conflict, rollback, response loss after
   commit, expiry/cleanup, and distinct-key legitimate repeated actions.

No generic player-action idempotency ledger is currently wired into the
production client or server. The isolated PostgreSQL action helper therefore
must not be presented as safe for all production game routes until this
end-to-end request identity and replay contract exists.
## Consolidated migration acceptance gate (single go/no-go)

This is the controlling acceptance matrix for the migration. Individual helper
PRs and green unit tests are component evidence only; they are not a migration
approval. The cutover remains NO-GO until every gate below has evidence from
one coherent candidate commit and a production-like isolated rehearsal.

### Gate A — complete runtime coverage
- Every route that reads or mutates player state is mapped to its PostgreSQL implementation; no route silently falls back to SQLite.
- Every admin, market, MGR, AdsGram/Monetag, Stars, referral, event, co-op, ranking, community, notification, cleanup and scheduled-task path is mapped.
- SQL semantics are ported and reviewed: conflict handling, null equality, ordering, collation, generated IDs, sequence state, JSON, BIGINT conversion, transaction boundaries and error mapping.
- The synchronous SQLite server runtime is not switched to async PG by a driver substitution. Application integration must explicitly await and propagate all database operations.
- Startup migrations and initialization cannot mutate/import production data implicitly. Schema migrations are versioned, explicit and repeatable.

### Gate B — correctness and duplicate delivery
- Durable idempotency exists for every externally retryable mutation, with stable request identity across retries and payload/player/action conflict detection.
- Provider identities remain authoritative for Stars, TON, AdsGram/Monetag and remote effects; outbox delivery is at-least-once with idempotent consumers and reconciliation.
- Concurrency tests cover player actions, shared listings, co-op, daily/weekly/monthly claims, inventory, MGR balances/withdrawals, rate limits and code redemption.
- Tests simulate interruption before commit, after commit but before response, duplicate HTTP delivery, provider timeout, worker lease expiry/restart and multi-instance overlap.
- No unsupported exactly-once claim is made for external systems.

### Gate C — data equivalence and recoverability
- A fresh verified SQLite production backup is frozen and checksummed before rehearsal; rehearsal never writes to the live SQLite file.
- Import completes into an empty isolated PostgreSQL target; source/destination row counts, constraints, sequence values and canonical per-table content hashes are compared.
- Every player snapshot is semantically compared, including JSON arrays, provenance, fractional inventory, offline timestamps, MGR nano-units, rankings, ledgers, payments and pending operations.
- Source remains unchanged; second import is rejected; induced mid-import failure rolls back completely.
- Restore is tested from PostgreSQL backup into a separate target and application reads are verified.
- A tested rollback restores SQLite as source of truth without losing accepted writes. Any dual-write or write-freeze/reconciliation mechanics must be proven.

### Gate D — scale, latency and operations
- Load tests exercise expected peak concurrency and at least a 2x safety margin, including hot-player and hot-listing contention.
- Query plans/indexes are checked against production-shaped data; pool sizing, statement/lock timeouts, retry bounds and backpressure are measured.
- Background jobs use durable leases/fencing/deduplication and are tested with multiple instances; no in-memory timer may duplicate economy mutations.
- Metrics/alerts cover pool saturation, slow queries, deadlocks, queue age, failed outbox deliveries, backup health, storage growth and API latency/errors.
- Backup retention and restore RTO/RPO are documented and verified. No assumption of free PITR or free storage.

### Gate E — release and cutover discipline
- Candidate commit passes the complete existing SQLite regression suite and complete PostgreSQL suite, plus static SQL/runtime scans.
- Full end-to-end rehearsal uses an isolated copy of current production data and production-like environment variables, with external money movement disabled or sandboxed.
- Runbook records freeze, final backup, import, reconciliation, health checks, rollback triggers and rollback execution.
- SQLite production remains authoritative until explicit user authorization. No PR merge, Railway connection switch, deployment or production import is implied by green tests.

### Reporting rule
Report one consolidated status against Gates A–E. Component PR success is not migration readiness. Maintain one unresolved-risk register and update it in batches. A newly found issue reopens its parent gate and triggers the relevant regression suite before status changes.

## API dispatcher side effects — additional transaction-boundary finding

A direct trace of the authenticated `/api/*` dispatcher in `server.js` found two writes
that happen before route-specific validation/dispatch:

- `game.estado(id, name)` runs for every authenticated API request.
- `players.last_seen` is updated immediately afterward.

Consequences for the PostgreSQL port:
- A rejected or read-only API request still performs a player-state refresh/write.
- These writes are outside the route's eventual domain transaction and must not be
  accidentally treated as part of the action idempotency claim.
- The current dispatcher may run offline accrual/state normalization before a later
  action route; the PG port must explicitly preserve or intentionally redesign that
  ordering, with differential tests for GET, invalid POST, and valid POST paths.
- `last_seen` is activity telemetry, not an economy mutation. It should be separated
  from authoritative player snapshot writes or updated with a deliberately safe,
  low-contention operation.

The same dispatcher wraps successful POST responses by replacing `res.end` and then
inserting `farm_activity`. That insert occurs at response completion, outside the
game action transaction, and failures are logged rather than failing the already-sent
response. It is therefore best-effort telemetry, not an atomic audit record. Any event
that is required for economy, compliance, or reward reconciliation must instead be
written in the domain transaction/outbox; ordinary activity history may remain
best-effort if that is an explicit product decision.

This finding is added to Gate A (complete write-path coverage), Gate B (atomicity and
retry semantics), and Gate D (contention/telemetry separation). It is not a code fix
and does not change production behavior.
