# PostgreSQL cooperative weekly reward claim

The existing game stores the last claimed cooperative week in `players.extra.cw`. The PostgreSQL boundary preserves that contract while making the reward claim atomic:

1. Lock the player row.
2. Lock their cooperative membership and cooperative row.
3. Reject a second claim for the same week.
4. Enforce the one-day membership requirement.
5. Recalculate the cooperative's weekly score from `weekly` for the requested week.
6. Credit harvest currency and the water/remedy counters, and write `extra.cw`, in one UPDATE and transaction.

The row lock serializes concurrent claim attempts from duplicate requests or multiple app instances. The reward is granted only once, and the JSON `extra` field remains text-compatible with the SQLite-imported schema.

## Tests

PostgreSQL integration test races two claims for the same player/week and checks exactly one succeeds; it verifies the three reward balances and the claimed-week marker. It also checks the weekly goal and minimum membership duration.

## Not yet migrated

This helper is not wired into `server.js`. The complete runtime port must preserve `darPremio` provenance and any future reward fields, and all game actions must use the same player-row lock discipline. It does not handle cooperative help or farm calculations.
