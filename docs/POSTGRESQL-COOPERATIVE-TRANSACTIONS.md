# PostgreSQL cooperative membership transaction boundary

## Included

- `createCooperative`: locks the creator, rejects an existing membership, checks case-insensitive name uniqueness using the same `lower(name COLLATE "C")` semantics as the import index, then creates the coop and its first membership in one transaction.
- `joinCooperative`: locks the joining player and the target cooperative row before checking membership and capacity. The coop row serializes competing joins so the configured member cap cannot be exceeded.
- Migration `002-coop-membership-indexes.sql` adds a covering index for roster lookups and deterministic succession.
- `leaveCooperative`: locks the player, membership and cooperative; removes the member; deterministically transfers ownership to the earliest joined member (player ID breaks ties); deletes the cooperative when its last member leaves.

All operations use SQL only inside a dedicated PostgreSQL transaction. They do not call Telegram or mutate process-local state.

## PostgreSQL 18 tests

- Case-insensitive duplicate cooperative names are rejected.
- Concurrent joins racing for the last seat allow exactly one entrant.
- Membership never exceeds the cap.
- Owner succession is deterministic when join timestamps tie.
- Leaving as the last member deletes the empty cooperative.

## Not yet migrated

This branch does not change `server.js`. The live SQLite operations `coopCrear`, `coopUnirse`, and `coopSalir` remain active in production. `coopAyuda` is a separate multi-player farm-state operation and must be ported only after the farm/player serialization model is available; it requires locking both player rows in ascending ID order, enforcing the daily helper limit atomically, and saving both farm states plus the help log in one transaction. Weekly reward claims also need an idempotent per-player/per-week claim boundary.

No production database, Railway service, SQLite file, or deployment is changed.
