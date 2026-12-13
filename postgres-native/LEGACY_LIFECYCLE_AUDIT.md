# Legacy lifecycle audit — main branch

Reference: `server.js` on `main` (read-only audit). This document is a porting contract, not a claim that PostgreSQL parity is complete.

## 1. Player state and persistence boundary

The legacy `createGame` loads a player row into a mutable aggregate:
- scalar fields (name, harvest, staking timestamp and timestamps);
- JSON arrays: plots, seeds, stakes, earned, collects, animals;
- JSON object `extra`, including seed provenance, animal stock, farmer automation, daily/periodic progress, referrals and calendar state.

Before persistence, legacy `put(p)` validates seed provenance for seeds, stakes, earned and the farmer's seed stock, then writes the whole aggregate back to the player row. The PostgreSQL replacement must preserve this invariant inside the same transaction as every mutation. Telegram IDs must remain decimal strings at the PostgreSQL boundary.

## 2. Ordered preparation contract

The legacy mutation wrapper is not just a handler. It runs the player's time-dependent lifecycle before the requested action. The observed ordering is:

1. Load/create player and apply the supplied display name.
2. Run premium farmer automation (`granjeroTrabaja`) from its stored last-tick to the bounded current time. It can perform many individual actions and itself calls accrual while replaying historical timestamps.
3. Accrue staking rewards and update the staking timestamp.
4. Advance plots, including growth, water depletion, sickness and death.
5. Accrue animal production per individual animal, applying food/water limits, sickness and death.
6. Roll daily streak and daily quests when the local game day changes.
7. Clean/refresh farmer warning state where applicable.
8. For actions that depend on orders, regenerate/update weekly orders after animal ownership changes.
9. For referral-related actions, evaluate referral progress/rewards in the handler's legacy flow.
10. Execute the requested domain action.
11. Persist the player aggregate and all related relational records atomically.
12. Build the returned state projection after the mutation has committed.

Important: the exact legacy order varies for specialized multi-player operations (market and cooperative help) and must be ported per action rather than blindly wrapped in one generic hook. Market purchase prepares buyer and seller, in stable transactional context; cooperative help prepares both helper and owner.

## 3. Read-state behavior

Legacy `estado(id,name)` calls the mutation wrapper with an empty action. Therefore a GET of state can:
- create a missing player;
- advance farmer automation;
- accrue staking, crops and animals;
- roll streaks and quests;
- update the player row.

The PostgreSQL API should deliberately split this into:
- a write-capable, transactional `syncPlayerLifecycle` command with idempotent time boundary;
- a pure read-only `getPlayerState` projection.

The HTTP `GET /api/estado` contract must decide explicitly whether it first requests lifecycle synchronization. It must not accidentally run the lifecycle twice because a dispatcher and a route handler both call state.

## 4. Required transaction and idempotency guarantees

- Lifecycle synchronization and the requested player action must share one player-action transaction whenever the action mutates that player's state.
- The player's row must be locked before reading mutable state; use one canonical lock order for multi-player operations.
- The same request ID + same canonical payload returns the stored result without replaying the action.
- Reusing a request ID with a different actor, route or payload is rejected.
- Ledger, mission/achievement counters, rankings, activity records, payment state and outbox events must commit or roll back with the action when they represent the same business event.
- Telegram/ads provider HTTP calls must remain outside database transactions; persist an outbox or verified callback event and process it idempotently.
- Random outcomes need a transaction-safe deterministic input or persisted outcome. A process-local RNG call is not sufficient for retry-safe replay.

## 5. Projection contract

The legacy `view(p)` is a large public contract, not merely the player JSON. It includes, among other fields:
`harv`, `now`, `rules`, `crops`, `level`, `plots`, `water`, `seeds`, `seedsF`, `stakes`, `earned`, `stakeT`, `collects`, `stakeCd`, `animals` (including per-animal sickness, double-production and names/levels), `stock`, `remedios`, `referidos`, `animalDefs`, `niveles`, `lvPct`, `maxFeedH`, plus the remaining mission, event, weather, farmer, coop, ranking, calendar, marketplace, MGR and admin-facing projections returned by the complete function.

Do not replace this with a partial projection and mount the new frontend against it. Capture the full return object from the legacy `view(p)` and the route's post-processing as golden fixtures, then compare PostgreSQL projections field-by-field.

## 6. Specialized legacy flows requiring separate ports

- Telegram Stars: pre-checkout validates payload and price against current game state; successful payment uses charge ID idempotency and then calls the matching credit function. Validation and credit are distinct phases. A confirmed external payment must be durably recorded even if the reward cannot safely be applied; it must not be silently dropped.
- Ads: tickets, provider identity, expiry, hourly/daily limits, shared cooldown, callback authentication and one-time reward must be durable and idempotent.
- Codes: eligibility flag controls whether seed reward is MGR-convertible; attempts, daily limits, start/end and per-player redemption uniqueness are persistent.
- Farmer automation: historical replay is bounded (20,000 iterations in legacy), uses historical event/weather modifiers and updates mission/achievement counters with special day-boundary behavior.
- Market/cooperative actions can mutate more than one player's aggregate and related tables; use explicit multi-player transaction handlers.
- MGR seed provenance is fail-closed. Admin gifts and paid/other excluded sources must never become eligible through aggregation, marketplace transfer, farmer stock or a migration default.

## 7. Current PostgreSQL branch status

The PostgreSQL branch now includes the synchronous offline-farmer replay, a preloaded historical weather/event timeline, current modifiers for normal crop/animal/ads actions, transaction-scoped lifecycle adapters, player bootstrap defaults, individual animal care, progression/weekly-order handlers, relational referral linking/claims based only on HMAC-verified Telegram `start_param`, and product-specific Telegram Stars validation/reward application. Stars webhook HTTP adapter is tested but unmounted. Cooperative membership, leaderboard, weekly claim, visit and help application handlers are now connected; multi-player help/visit lock both player rows in ascending BIGINT order, use the legacy pre-action lifecycle on the second player, and persist both states and help/ledger records atomically. It still does **not** have the complete legacy public-state projection, the full event/market/ads/admin HTTP routes mounted, or golden-fixture parity for every legacy action.

Consequently:
- keep the animal routes unmounted until lifecycle + state projection are complete;
- do not point the Railway service at this branch yet;
- do not import production SQLite data or perform a cutover;
- continue using legacy source as the behavioral oracle and build golden tests before declaring parity.
