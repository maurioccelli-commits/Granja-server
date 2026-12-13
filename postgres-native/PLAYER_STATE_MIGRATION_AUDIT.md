# Player and farm-state migration audit

Date: 2026-12-13
Source: production SQLite snapshot `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite`
Inspection is read-only; no production or Railway data was changed.

## Verified player inventory

- 13 player rows; all have valid JSON in the required state fields that are populated.
- All 13 have 25-entry `seeds`, `stakes` and `earned` arrays.
- `plots` lengths vary (10 players have 3, 2 have 9, 1 has 14). Preserve each actual array length; do not normalize every farm to the new-player default.
- 12 players have a 5-pen `animals` array; one has NULL. Legacy `get()` initializes empty animal pens when this field is NULL.
- 12 players have a 25-entry `collects` array; one has NULL and `collect_t=0`. Legacy `get()` initializes zero cooldowns; if `collect_t>0`, it fills the crop cooldown array with that timestamp.
- One player's `extra` is NULL; legacy `get()` initializes it to an empty object.
- No player is banned in this snapshot.
- Player IDs and timestamps are within JavaScript safe-integer range in this snapshot; importer must still use BIGINT-safe handling and string IDs at PostgreSQL boundaries.

## Seed/stake/earned provenance — must preserve fail-closed

Six players have all three provenance arrays in `extra`: `seedProv`, `stakeProv`, `earnedProv`. Seven do not. For the six tracked players, every provenance entry is structurally valid and sums to its corresponding inventory amount within the legacy epsilon; no over-allocation or mismatch was found.

The legacy `normalizeSeedProvenance` implementation is explicitly fail-closed:
- Missing or invalid provenance makes the entire corresponding inventory amount `excluded`.
- If a provenance entry explains less than the inventory, the unexplained remainder is also `excluded`.
- No unknown, historical or untracked stock may become MGR-convertible by default.

Verified totals across all 13 players:
- Seeds: 232.3107607830576 total; 43.224015757202025 tracked eligible; 189.08674502585555 excluded or untracked.
- Staked seeds: 631 total; 227.21016489664382 tracked eligible; 403.78983510335615 excluded or untracked.
- Earned seeds: 12.324024214677785 total; 3.9832821870492223 tracked eligible; 8.340742027628568 excluded or untracked.

The new aggregate currently uses `seedLots`, `stakeLots`, and `earnedLots`, while legacy uses `extra.seedProv`, `extra.stakeProv`, and `extra.earnedProv`. The importer must map these arrays exactly, preserve eligible/excluded amounts, and apply the legacy fail-closed normalization to all seven players without provenance. Never infer eligibility from how a seed was acquired or from its current crop alone.

## Field mapping and legacy defaults to implement

- `id` is the Telegram player identifier; set `players.id` and `players.telegram_user_id` from the same verified source ID.
- `created` maps to `created_at`.
- There is no source `updated_at`. `last_seen` is updated on authenticated API activity. Map `updated_at = last_seen` when nonzero, otherwise `created`; retain the original `last_seen` value in state/audit metadata.
- Preserve `nt_at` (notification schedule) and `stake_earned` even though they are not standalone columns in the new player table. Do not discard them or substitute a different timer.
- Preserve `stake_t`, `harv`, scalar `seed` and `stake`, `collect_t`, and all raw state fields as needed by the compatibility adapter.
- Preserve plot count and per-plot objects verbatim. Plot records have optional fields and differ in shape.
- Preserve each animal pen and its per-animal records/timers. Only use empty legacy defaults when the source field is NULL, matching `get()`.
- Preserve all `extra` keys, including farmer schedule, daily/periodic progress, tutorial, milestones, decor, seed provenance, and notification preferences. Unknown keys must not be dropped.

## Migration gate

The current PostgreSQL `players.state` is a new aggregate contract, not a direct copy of the SQLite row. `application/legacy-player-state.js` provides a pure conversion helper and tests for null defaults, animal timers, provenance, and BIGINT safety. The guarded importer uses it and has an isolated PostgreSQL import rehearsal. `application/public-state-renderer.js` now composes the 46-key legacy view from a stable read-only PostgreSQL snapshot using `legacy-public-state-config.js`. Still outstanding: run the no-write plan against the actual backup, compare all 13 converted player states and public views with source-derived expectations, complete lifecycle parity and pass the full game-parity battery. The production migration is not authorized or ready.
