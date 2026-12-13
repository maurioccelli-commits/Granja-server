# Production SQLite → PostgreSQL migration map (backup 2026-12-12)

## Scope and safety

Source: `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite` (40 tables, 13 players).
This document is based on the inspected source schema and PostgreSQL migrations 001_core.sql,
002_domains.sql and 003_market.sql on `rebuild/postgresql-native-v1`.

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
| coops | coops(id, name, name_key, owner_id, created_at) | Transform name→name_key (normalized); uniqueness collision audit required |
| coop_members | coop_members(player_id, coop_id, joined_at) | Direct rename joined→joined_at |
| coop_help_log | coop_help_log(id, helper_id, owner_id, action, plot_index, created_at) | Direct rename created→created_at |
| farm_activity | farm_activity(id, player_id, event_type, description, created_at) | Direct rename created→created_at |
| codes | game_codes | JSON rewards parse; starts→starts_at, ends→ends_at; validate status/used/max_uses |
| redemptions | code_redemptions(code, player_id, redeemed_at) | Direct rename ts→redeemed_at; parent game_codes must exist |
| events | game_events | descr→description, params parse JSON, dur→duration_ms, ends→ends_at, rem→remaining_ms, starts→starts_at |
| community_channels | community_channels | created→created_at, updated→updated_at; INTEGER booleans→BOOLEAN |
| community_sponsors | community_sponsors | same timestamp/boolean conversion; preserve secret_enc ciphertext unchanged |
| community_claims | community_claims | day→day_key, created→created_at; composite key validation |
| alerts | alerts | ts→occurred_at |
| admin_log | admin_audit | ts→occurred_at; detail parse JSON; actor must be derived from trusted legacy semantics, not guessed |
| market_listings | market_listings | BLOCKED: SQLite text IDs vs PostgreSQL UUID; preserve IDs only after UUID validation or explicit deterministic remap; created/expires/updated renames |
| market_ledger | market_ledger | BLOCKED by listing ID mapping and identity PK strategy; created→created_at |
| market_requests | market_requests | BLOCKED: source result TEXT needs JSON parse; target requires payload_hash not present; recover only if hash can be reconstructed from original request payload, otherwise retain archive |
| market_reviews | market_reviews | BLOCKED by listing ID mapping; created→created_at |
| market_rate_limits | market_rate_limits | Direct field mapping; request_count validation |
| market_abuse_events | market_abuse_events | occurred→occurred_at |
| market_risk_events | market_risk_events | occurred→occurred_at; nullable seller semantics and target constraints validation |
| market_restrictions | market_restrictions | created_at/updated_at already named |
| market_restriction_log | market_restriction_log | occurred→occurred_at |
| market_player_notes | market_player_notes | created→created_at |
| market_admin_decisions | market_admin_decisions | created→created_at |
| ad_log | ad_events | BLOCKED: provider vocabulary and uniqueness semantics need audit; source has no event_key |
| monetag_tickets | No target table yet | Archive-only until Monetag ticket schema and lifecycle are ported |
| monetag_rewards | No target table yet | Archive-only until Monetag reward idempotency is ported |
| monetag_events | No target table yet | Archive-only; retain full raw event and estimated_price precision |
| payments | payment_events | BLOCKED: source has charge_id/player_id/stars; provider, payment_type, currency, status and payload must be sourced from verified legacy semantics |
| mgr_ledger | No target table yet | CRITICAL: archive exact REAL and mgr_delta_nano fields; do not derive nano values from REAL; reconcile ledger before functional import |
| mgr_meta | No target table yet | Archive-only; REAL precision is not authoritative for nano accounting |
| mgr_meta_nano | No target table yet | Archive-only pending exact nano metadata schema and invariants |
| mgr_wallets | No target table yet | Archive-only; network/status/address validation and unique constraints required |
| mgr_withdrawals | No target table yet | Archive-only; preserve amount_nano, tx_hash and every status; no payout/replay |
| mgr_ton_proof_challenges | No target table yet | Archive-only; sensitive proof payloads remain inert |
| mgr_exchange_ton_proof_challenges | No target table yet | Archive-only; sensitive proof payloads remain inert |
| mgr_exchange_trial_authorizations | No target table yet | Archive-only; authorization state must never be replayed as a live authorization |

## Mandatory transformation gates

1. Preserve the complete source snapshot and per-table SHA-256 manifest before any relational import.
2. Compare all 40 source table counts and row hashes with the archive; include zero-row tables.
3. Normalize players only through the completed public-state serializer. Never expose the raw SQLite row or raw JSON aggregate as public API state.
4. Validate BIGINT IDs and timestamps without JavaScript Number precision loss.
5. Parse JSON columns strictly; malformed JSON blocks the whole transaction.
6. Do not infer missing payment provider/type/currency/status, market request hashes, MGR nano amounts, or Monetag event keys.
7. Validate all FK relationships, unique keys, CHECK constraints, UUIDs, enum values and numeric ranges before commit.
8. Run functional parity fixtures and reconcile players, inventory, animal timers, seed provenance, market escrow, MGR balances/ledger/withdrawals and payments.
9. Import into an isolated staging database/schema only. The active Railway Postgres service is not an authorized target.
10. No route mounting, deployment, production cutover or blockchain action is part of this rehearsal.


## User-confirmed scope reduction (2026-12-13)

The user confirmed that several subsystems contain only test activity and should be
rebuilt clean rather than migrated as operational state:

- **MGR:** no player has an MGR balance; the feature is blocked. Rebuild from zero.
  Do not import legacy player balances, ledger, wallet, withdrawal, proof-challenge
  or trial-authorization state into live tables.
- **Telegram Stars:** there was one payment. Keep its source record in the immutable
  archive for audit, but rebuild the payment flow and operational tables clean.
- **Marketplace:** only one test was performed. Recreate empty operational tables;
  do not migrate test listings, escrow/ledger, reviews, risk, restrictions or rate limits.
- **Cooperatives:** one test coop with two players. Recreate empty operational tables;
  do not migrate the test coop, memberships or help history.

This applies to the **new operational database**, not to the source backup. The complete
SQLite backup and its archive manifest remain preserved for audit and rollback. No source
rows are deleted. Excluded test data stays in the archive and is not imported as live state.

## Revised migration priorities

1. Preserve the full SQLite snapshot and archive manifest.
2. Migrate actual player/game state and active history with exact legacy parity.
3. Rebuild MGR, Stars, marketplace and cooperatives from clean operational state.
4. Audit Monetag separately; its tickets, rewards and events still need lifecycle/schema
   mapping before deciding what operational state, if any, must be retained.
5. Run the entire rehearsal against isolated staging only. Do not use the active Railway
   PostgreSQL service without explicit authorization.

## Current decision

The lossless archive path is available. The operational migration is narrower under the user's explicit policy: retain real player/game state and active history; rebuild MGR, Stars, marketplace and cooperatives clean. Monetag still requires its own audit. The functional importer is NOT ready until mappings, tests and isolated staging rehearsal pass.
