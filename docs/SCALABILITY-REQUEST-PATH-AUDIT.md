# Additional scalability audit: request path and safe migration boundary

## Confirmed in the current server

The authenticated `/api/*` request path in `server.js` currently performs all of the following before route-specific handling:

1. Authenticates the Telegram user.
2. Calls `game.estado(id, name)`.
3. Updates `players.last_seen` directly.
4. For `/api/estado`, calls `game.estado(id, name)` again.
5. For `/api/estado`, runs full-table player count and active-player count queries.

This means a normal state refresh can invoke game-state advancement more than once and perform repeated writes. Because game-state advancement can settle elapsed crop/animal progress, it must not simply be removed or replaced with a cache. Any optimization needs a behavioural test proving that elapsed progression, first-time player creation, last-seen reporting, and reward rules remain unchanged.

Other routes also explicitly call `game.estado` again, so the middleware's implicit state advancement is a cross-route concern, not an isolated endpoint.

## Safe direction

- Separate authentication from state advancement; make the latter explicit at routes that require it.
- Ensure each request advances a player's game state at most once.
- Move community totals away from two full-table COUNT queries on every state refresh; use a bounded refresh interval or a maintained aggregate only after its accuracy rules are defined.
- Keep player-specific state and all economy mutations strongly consistent; do not cache balances, inventory, crop rewards, seed provenance, or MGR accounting as authoritative data.
- Add regression tests around offline growth, first login, active-player counts, and duplicate reward prevention before changing the request path.

## Migration decision

No live game route has been connected to PostgreSQL. The first candidate must be selected only after its complete call path and side effects are understood. Tutorial completion is not automatically safe: it grants resources and therefore changes player inventory and economy. It must not be treated as a harmless tracking-only record.

## Current safety boundary

This audit and the PostgreSQL adapter remain confined to `work/postgresql-scalability`. No Railway deployment, database provisioning, production setting, SQLite file, R2 backup, wallet, or player record was changed.
