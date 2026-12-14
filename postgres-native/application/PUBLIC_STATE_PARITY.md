# Public state parity — renderer inventory

This is the implementation and verification checklist for the legacy `view(p)` contract. A renderer and configuration port now exist, but this does **not** mean that the new server is ready to deploy or that production routes are mounted.

## Implemented

- `application/public-state-renderer.js` returns the complete 46-key contract defined in `public-state-contract.js`.
- `application/legacy-public-state-config.js` ports the legacy rules, crop prices/rates/Stars packs, bee Stars price, themes, decor, welcome pack, farmer settings, ads settings and environment overrides.
- `player-service.readState()` runs `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, reads the player and all renderer SQL through the same client, and commits or rolls back as one snapshot.
- The renderer uses the caller's single `now` value for time-dependent projections and never writes JSONB or relational tables.
- Weekly orders and periodic missions now have non-mutating projection modes. Missing/unprepared order state renders as empty; the renderer does not generate random orders.
- `GET /api/estado` is mounted in the PostgreSQL HTTP composition root. It first runs the no-op `estado` action so lifecycle hooks prepare the player, then performs the read-only projection at the same timestamp. The server wires the ordered lifecycle from PostgreSQL adapters and fails startup if required hooks are missing. Game mutations and provider reward callbacks also fail closed unless lifecycle readiness is true.
- CI tests the 46-key contract, configuration defaults and overrides, non-mutation, the lifecycle gate, and that PostgreSQL rejects an attempted write inside the renderer's read-only transaction. The actual runtime smoke additionally exercises authenticated Telegram state, ranking, event claims and gameplay actions.

## Contract keys and provenance

| Key(s) | Source and current projection |
|---|---|
| `harv`, `seeds`, `seedsF`, `stakes`, `earned`, `stakeT`, `collects`, `remedios`, `aguas`, `avisos` | JSONB player aggregate with legacy floor/rounding/default rules |
| `now`, `weekEnds` | One supplied timestamp, `weekOf`, Argentina UTC-3 offset |
| `rules`, `crops`, `animalDefs`, `niveles`, `lvPct`, `maxFeedH`, `accel`, `stakeCd` | `createLegacyPublicStateConfig()`; environment-sensitive prices, rates, Stars values and cooldown |
| `level` | `farmerLevel()` on a detached copy; maps to legacy level/xp field names |
| `plots`, `water` | Read-only legacy plot shape, stored water deadlines and dry/death deadline |
| `animals`, `stock` | Per-animal timers/sickness/double state plus legacy group summaries and floored stock |
| `referidos` | `buildReferralSummary()` using referral/player SQL and app-link configuration |
| `lastAd`, `ads` | Provider quotas/cooldowns from durable `ad_log`; `lastAd` is null because the legacy value was process-local and is not persisted |
| `tutorial`, `achievements`, `milestones`, `badge` | Achievement domain, redemption count, coop membership and legacy reward catalogs |
| `weather`, `mods` | Weather projection and active event modifiers using the same timestamp |
| `decor`, `welcome`, `themes` | Legacy catalogs plus owned/placed/active player state |
| `coop` | `buildCoopView()`: membership, owner, score, ordered members and claim eligibility; null when not a member |
| `prizeM`, `prize` | Monthly/weekly podium lookup and claim watermark from relational score tables |
| `farmer` | Farmer domain view and warning projection |
| `daily`, `periodicas`, `racha` | Daily quest, pure periodic mission view and monthly login calendar |
| `events` | Active/paused event projection, gift-claim flag and remaining/ends fields; status transitions are projected, never written |
| `pedidos` | Pure weekly order projection from persisted orders and current animal modifier; generation belongs to lifecycle, not GET |

## Remaining gates

1. Run the dry-run import plan against the actual SQLite backup and reconcile every retained row count and source/target key.
2. Build golden public-state fixtures from all 13 source players and compare all 46 fields at fixed timestamps, including animals, water, farmer, ads, events, missions, referrals, rankings, decor and orders.
3. Complete the legacy lifecycle adapter and prove that the `estado` refresh reproduces the exact `act()` order without duplicate accrual or rewards.
4. Test renderer behavior for empty and populated relational tables, missing legacy optional fields, all event states, current/expired weekly orders, provider quotas and ranking claim windows.
5. Runtime smoke now covers signed Telegram GET state, authenticated admin reads, gameplay actions, idempotent replay and 404 dispatch; add deeper HTTP integration coverage for action-followed-by-refresh, retry conflict handling and banned players.
6. Game, animal, market, read, community, Stars, Ads callback and admin route adapters are mounted in the isolated PostgreSQL server. Their presence does not establish complete legacy parity; no production database has been changed.

## Non-negotiable renderer rules

- The renderer is read-only: no lifecycle, accrual, roll, JSONB mutation, event-status writes, order generation or rewards.
- All relational reads use the same read-only repeatable-read transaction client.
- All time-dependent fields use the one caller-supplied timestamp. No internal `Date.now()`.
- Never expose raw JSONB. Return only the 46-key public contract.
- Do not fabricate missing state or substitute process-local caches for durable history.
- Missing required configuration fails closed; no placeholder catalogs or rules.
