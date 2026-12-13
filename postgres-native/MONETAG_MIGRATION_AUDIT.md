# Monetag and ad-history migration audit

Date: 2026-12-13
Source: production SQLite snapshot `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite`
Scope: read-only source inspection plus legacy `server.js` behavior review on `main`.

## Verified source inventory

- `monetag_tickets`: 256 rows (254 `rewarded`, 2 `pending`).
- Ticket types: 70 water, 170 seeds, 16 remedy.
- `monetag_rewards`: 254 rows.
- `monetag_events`: 266 rows (255 impressions, 11 clicks; all source rows have `valued` reward_event_type).
- Reward rows match all 254 rewarded tickets exactly; no reward without a ticket; no ticket with a reward row but non-rewarded status.
- The two pending tickets have no callback events and no reward rows. Both were already past their nominal `expires_at` in this backup.
- There are four callback telemetry rows with no matching ticket. They must remain in callback telemetry; do not discard them or invent a player association.
- `ad_log`: 685 rows: 434 Monetag, 152 Adsgram, 99 with null provider.
- In this snapshot, all 266 callback rows have NULL `estimated_price`.

## Verified legacy semantics

1. A Monetag ticket is created before the rewarded video, with a unique `ymid`, player, reward type, optional plot, creation time, expiry time and `pending` status.
2. The postback validates a shared secret using constant-time comparison and validates the `ymid` syntax.
3. Every callback is recorded with a unique key of `(ymid,event_type,reward_event_type)`; telemetry may exist without a known ticket.
4. A `non_valued` callback changes a pending ticket to `non_valued` and does not grant a reward.
5. Reward idempotency is guarded by `monetag_rewards.ymid`. If already present, the callback is treated as duplicate and no reward is granted again.
6. On a new valid reward callback, the legacy flow applies the ticket's stored reward, inserts the reward guard row and marks the ticket `rewarded`.
7. The legacy callback records the event, then refuses to reward when `expires_at < now` or the ticket is `non_valued`. It does not need to rewrite the pending ticket's status for that refusal. Therefore preserve the two source rows exactly as `pending`; the new callback may mark one `expired` when a late callback arrives, but import itself must not rewrite or reward it.
8. `adState` calculates rolling one-hour and 24-hour counts by provider from `ad_log`. It treats null provider as Adsgram for Adsgram counts. The cross-provider cooldown uses the latest row from either provider.

## Mapping to the existing PostgreSQL ad schema

No extra Monetag tables or migration version are needed. Existing migrations 002 and 006 already define the shared tables:

- SQLite `monetag_tickets` → PostgreSQL `ad_tickets`, with `provider='monetag'`, `tipo→reward_type`, `plot→plot_index`; preserve every status and timestamp.
- SQLite `monetag_rewards` → PostgreSQL `ad_rewards`, with `provider='monetag'`. Import ticket rows before reward rows because of the target FK.
- SQLite `monetag_events` → PostgreSQL `ad_events`, with `provider='monetag'`, `received_at→created_at`, and a deterministic internal event key derived from the unique source tuple `(ymid,event_type,reward_event_type)`. Keep nullable player IDs and unmatched telemetry rows.
- SQLite `ad_log` → PostgreSQL `ad_log`. Map null provider to Adsgram, matching legacy `COALESCE(prov,'adsgram')`; preserve Monetag/Adsgram provider values. The source has no event key, so assign a deterministic internal key `legacy-import:<source-row-ordinal>` solely to satisfy the target unique key. This is not represented as a provider-supplied event ID.

The target callback table uses `NUMERIC(18,8)` for estimated price; all 266 source values are NULL, so this snapshot has no price-rounding discrepancy.

## Implementation status and remaining work

- `application/ads-actions.js` contains ticket creation, provider alternation, quota/cooldown checks and the client reward polling action.
- `application/ads-callbacks.js` contains Adsgram callback validation and the Monetag postback, event idempotency and reward flow.
- `http/ads-callback-routes.js` now adapts the legacy `/ads/reward` and `/ads/monetag` provider paths. It is tested but not mounted in the PostgreSQL server.
- Keep callback event insert, duplicate guard, reward application and ticket status transition atomic in one transaction.
- Finish PostgreSQL integration tests for duplicate impressions, duplicate valued callbacks, non-valued callbacks, missing tickets, late callbacks, reward failure rollback and callbacks with no ticket; then mount the route adapter only when the whole game API is ready.
- Import and reconcile all 256 tickets, 254 reward guards, 266 callback telemetry events and 685 ad-log rows in an isolated PostgreSQL rehearsal.
- Reconcile per-player provider counts and last-ad cooldown at the same supplied timestamp used by public-state rendering.
- Never replay a callback during import; insert its already-applied reward guard and player state as data only.

No live Railway database or production service was changed. This audit does not authorize deployment or production import.
