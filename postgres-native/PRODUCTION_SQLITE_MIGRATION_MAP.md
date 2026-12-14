# Production SQLite → PostgreSQL migration map (backup 2026-12-12)

## Scope and safety

Source: `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite` (40 tables, 13 players).
This map is based on the inspected source schema and PostgreSQL migrations 001_core.sql
through 007_app_settings.sql on the PostgreSQL test branch.

The source is preserved separately by `sqlite-archive.js`. That archive is the lossless
fallback; it is NOT a functional migration and does not authorize a production import.
No Railway database, production service, wallet or player record is modified by this map.

## Classification

| SQLite source table | PostgreSQL destination / treatment | Status |
|---|---|---|
| players | players + normalized legacy fields folded into players.state; preserve id, name, banned, created, updated | Transform required; state serializer/parity gate |
| referrals | referrals(invitee_id, inviter_id, referred_at, qualified) | Direct rename: invitee→invitee_id, inviter→inviter_id, ts→referred_at, done→qualified |
| weekly | weekly_scores(week_key, player_id, score) | Direct rename week→week_key |
| monthly | monthly_scores(month_key, player_id, score) | Direct rename month→month_key |
| coops | coops(id, name, name_key, owner_id, created_at) | User confirmed test-only; rebuild empty, do not import |
| coop_members | coop_members(player_id, coop_id, joined_at) | User confirmed test-only; rebuild empty, do not import |
| coop_help_log | coop_help_log(id, helper_id, owner_id, action, plot_index, created_at) | User confirmed test-only; rebuild empty, do not import |
| farm_activity | farm_activity(id, player_id, event_type, description, created_at) | Direct rename created→created_at |
| codes | game_codes | JSON rewards parse; starts→starts_at, ends→ends_at; preserve `active` and `off` exactly (migration 005 explicitly allows both); validate used/max_uses |
| redemptions | code_redemptions(code, player_id, redeemed_at) | Direct rename ts→redeemed_at; parent game_codes must exist |
| events | game_events | descr→description, params parse JSON, dur→duration_ms, ends→ends_at, rem→remaining_ms, starts→starts_at |
| community_channels | community_channels | created→created_at, updated→updated_at; INTEGER booleans→BOOLEAN |
| community_sponsors | community_sponsors | same timestamp/boolean conversion; preserve secret_enc ciphertext unchanged |
| community_claims | community_claims | day→day_key, created→created_at; composite key validation |
| alerts | alerts | ts→occurred_at |
| admin_log | admin_audit | ts→occurred_at; detail parse JSON; actor must be derived from trusted legacy semantics, not guessed |
| market_listings | market_listings | User confirmed test-only; rebuild empty, do not import |
| market_ledger | market_ledger | User confirmed test-only; rebuild empty, do not import |
| market_requests | market_requests | User confirmed test-only; rebuild empty, do not import |
| market_reviews | market_reviews | User confirmed test-only; rebuild empty, do not import |
| market_rate_limits | market_rate_limits | User confirmed test-only; rebuild empty, do not import |
| market_abuse_events | market_abuse_events | User confirmed test-only; rebuild empty, do not import |
| market_risk_events | market_risk_events | User confirmed test-only; rebuild empty, do not import |
| market_restrictions | market_restrictions | User confirmed test-only; rebuild empty, do not import |
| market_restriction_log | market_restriction_log | User confirmed test-only; rebuild empty, do not import |
| market_player_notes | market_player_notes | User confirmed test-only; rebuild empty, do not import |
| market_admin_decisions | market_admin_decisions | User confirmed test-only; rebuild empty, do not import |
| ad_log | ad_log | Map provider null to adsgram (legacy COALESCE behavior); map ts→occurred_at; generate deterministic internal `legacy-import:<row ordinal>` event_key because target requires a unique key and source has none |
| monetag_tickets | ad_tickets | Map provider=`monetag`, tipo→reward_type, plot→plot_index; preserve ymid, player, timestamps, status and rewarded_at exactly |
| monetag_rewards | ad_rewards | Map provider=`monetag`; preserve ymid, player and rewarded_at; import after tickets because of target FK |
| monetag_events | ad_events | Map provider=`monetag`, received_at→created_at; deterministic event_key from unique `(ymid,event_type,reward_event_type)`; preserve unmatched telemetry and nullable player IDs |
| payments | payment_events | User confirmed one Stars payment; archive only, operational payment tables start clean |
| mgr_ledger | No live import | User confirmed no player MGR balances; rebuild MGR clean and keep source in archive |
| mgr_meta | No live import | Archive only; REAL precision is not authoritative for nano accounting |
| mgr_meta_nano | No live import | Archive only; MGR rebuild starts clean |
| mgr_wallets | No live import | Archive only; no wallet state is restored |
| mgr_withdrawals | No live import | Archive only; no payout/replay |
| mgr_ton_proof_challenges | No live import | Archive only; sensitive proof payloads remain inert |
| mgr_exchange_ton_proof_challenges | No live import | Archive only; sensitive proof payloads remain inert |
| mgr_exchange_trial_authorizations | No live import | Archive only; authorization state must never be replayed as a live authorization |

## Mandatory transformation gates

1. Preserve the complete source snapshot and per-table SHA-256 manifest before any relational import.
2. Compare all 40 source table counts and row hashes with the archive; include zero-row tables.
3. Normalize players only through the completed public-state serializer. Never expose the raw SQLite row or raw JSON aggregate as public API state.
4. Validate BIGINT IDs and timestamps without JavaScript Number precision loss.
5. Parse JSON columns strictly; malformed JSON blocks the whole transaction.
6. Do not infer missing payment provider/type/currency/status, or Monetag callback identity fields.
7. Validate all FK relationships, unique keys, CHECK constraints, enum values and numeric ranges before commit.
8. Run functional parity fixtures and reconcile players, inventory, animal timers, seed provenance and ad quotas.
9. Import into an isolated staging database/schema only. The active Railway Postgres service is not an authorized target.
10. No route mounting, deployment, production cutover or blockchain action is part of this rehearsal.

## User-confirmed scope reduction (2026-12-13)

The user confirmed that MGR, Stars, marketplace and cooperatives should be rebuilt clean:
- MGR: no player has an MGR balance; feature blocked; no live balances, ledger, wallet, withdrawal or proof state imported.
- Stars: one payment; keep source in immutable archive, rebuild payment flow and operational tables clean.
- Marketplace: one test; no listings, escrow/ledger, reviews, risk, restrictions or rate limits imported.
- Cooperatives: one test coop with two members; no coop, memberships or help history imported.

The complete SQLite backup and archive manifest remain preserved. Excluded test data stays in the archive and is not imported as live state.

The disposable native-import audit reported the following excluded source rows for this exact snapshot: coops 1, coop_members 2, payments 1, market_listings 6, market_ledger 17, market_requests 17, market_reviews 1, market_rate_limits 27, mgr_meta 3, mgr_meta_nano 1, mgr_exchange_ton_proof_challenges 1 and mgr_exchange_trial_authorizations 1. The other explicitly excluded tables contained zero rows. These are the approved test-only/payment/MGR records and remain in the immutable SQLite archive; they are not live-imported.

## Current decision

Retain real player/game state and active history. Rebuild MGR, Stars, marketplace and cooperatives clean. Monetag maps into the existing shared ad schema from migrations 002 and 006; the application lifecycle, callback idempotency and import reconciliation still require tests. A guarded one-shot importer exists: dry-run by default, `--apply` only with `PG_IMPORT_TARGET=isolated-staging` and a non-Railway `PG_URL`, and it refuses any non-empty target. The earlier Railway PostgreSQL 18 rehearsal database contains a raw legacy-schema copy of the SQLite backup (40 tables, 3,958 rows, 22 indexes); it is not the normalized native application schema and must not be used as the app's DATABASE_URL. The native importer was then run against the same actual SQLite backup in a disposable PostgreSQL 16 CI database (run 49200313388): 39 native tables, 41 foreign keys, 82 indexes, all 13 players imported, and canonical hashes matched for every mapped table. The 46-field legacy public-state oracle passed with only the explicitly approved test-coop clean rebuild and individual-animal-care farmer replay deltas. A strict inventory gate now accounts for all 40 legacy SQLite table names as mapped or explicitly excluded. A fresh final production snapshot and provider/concurrency/offsite restore gates are still required. The production migration is not authorized or ready.
