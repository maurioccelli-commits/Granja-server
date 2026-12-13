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
- There are four callback telemetry rows with no matching ticket. They must remain in `monetag_events`; do not discard them or invent a player association.
- `ad_log`: 685 rows: 434 Monetag, 152 Adsgram, 99 with null provider.

## Verified legacy semantics

1. A Monetag ticket is created before the rewarded video, with a unique `ymid`, player, reward type, optional plot, creation time, expiry time and `pending` status.
2. The postback validates a shared secret using constant-time comparison and validates the `ymid` syntax.
3. Every callback is recorded in `monetag_events` with a unique key of `(ymid,event_type,reward_event_type)`; telemetry may exist without a known ticket.
4. A `non_valued` callback changes a pending ticket to `non_valued` and does not grant a reward.
5. Reward idempotency is guarded by `monetag_rewards.ymid`. If already present, the callback is treated as duplicate and no reward is granted again.
6. On a new valid reward callback, the legacy flow applies the ticket's stored reward, inserts the reward guard row and marks the ticket `rewarded`.
7. The legacy callback path checks that the ticket exists but does not reject a callback merely because `expires_at` is in the past. Therefore the two pending tickets must remain `pending` during a faithful migration; do not silently convert them to expired or discard them.
8. `adState` calculates rolling one-hour and 24-hour counts by provider from `ad_log`. It treats null provider as Adsgram for Adsgram counts. The cross-provider cooldown uses the latest row from either provider.

## PostgreSQL mapping now present

Migration `004_monetag.sql` creates native `monetag_tickets`, `monetag_rewards` and `monetag_events` tables, preserving the source keys and callback telemetry. The callback event table uses `DOUBLE PRECISION` for legacy SQLite REAL `estimated_price`, nullable player association, and the same three-column unique key. The ticket/reward rows have player foreign keys.

The existing `ad_events` table can preserve the full `ad_log` history:
- `prov='monetag'` maps to `provider='monetag'`.
- `prov='adsgram'` maps to `provider='adsgram'`.
- `prov IS NULL` also maps to `provider='adsgram'`, matching the legacy `COALESCE(prov,'adsgram')` count semantics.
- `ts` maps to `created_at`.
- `event_key` remains NULL because the legacy log does not store a provider event key. PostgreSQL permits multiple NULL values under the existing unique index.

## Remaining work before operational migration

- Port the complete Monetag create-ticket, callback and client polling lifecycle into the new application service and HTTP layer.
- Keep callback event insert, duplicate guard, reward application and ticket status transition atomic in one transaction.
- Add integration tests for duplicate impressions, duplicate valued callbacks, non-valued callbacks, missing tickets, late callbacks, reward failure rollback and callbacks with no ticket.
- Import and reconcile all 256 tickets, 254 reward guards, 266 telemetry events and 685 ad-log rows in an isolated PostgreSQL rehearsal.
- Reconcile per-player provider counts and last-ad cooldown at the same supplied timestamp used by public-state rendering.
- Never replay a callback during import; insert its already-applied reward guard and player state as data only.

No live Railway database or production service was changed. This audit does not authorize deployment or production import.
