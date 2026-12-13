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
