# Public state parity — renderer inventory

This document is the implementation checklist for the legacy `view(p)` contract. It is deliberately an inventory, not a claim that the renderer is complete or mounted.

## Source of truth

Legacy implementation: root `server.js`, `const view = (p) => { ... }` and its helpers. The public contract is `postgres-native/application/public-state-contract.js`. `player-service.readState()` must continue to fail closed until every required key is supplied.

## Contract keys and provenance

| Key(s) | Legacy source / dependency | PostgreSQL-native source or remaining work |
|---|---|---|
| `harv`, `seeds`, `seedsF`, `stakes`, `earned`, `stakeT`, `collects`, `remedios`, `aguas`, `avisos` | Player state and legacy rounding/default rules | JSONB state; preserve legacy integer/fraction rounding exactly |
| `now`, `weekEnds` | Legacy clock, `weekOf`, Argentina UTC-3 offset | `domains/missions.js`; one supplied timestamp must be used consistently |
| `rules`, `crops`, `animalDefs`, `niveles`, `lvPct`, `maxFeedH`, `accel`, `stakeCd` | Legacy constants and configured Stars/bee/staking values | Existing domain catalogs; inject deployment configuration, never read process env ad hoc in renderer |
| `level` | `nivelGranjero(p)` | Needs exact farmer XP/level projection from `domains/farmer.js` |
| `plots`, `water` | Legacy plot projection, `aguaHasta`, dry/death deadline | `domains/farm.js`; verify old-save compatibility and identical deadlines |
| `animals`, `stock` | Per-group production, per-animal sickness/double/timer projection | `domains/animals.js`; retain individual animal IDs/care timers and legacy group summary fields |
| `referidos` | `refView(p)` plus inviter/invitee SQL counts | `buildReferralSummary()`; app-link/config and referral qualification semantics must be supplied |
| `lastAd`, `ads` | `lastAd` process cache plus per-provider hourly/daily counts and shared cooldown | Durable ad-log query/adapter is still required; do not fabricate lastAd from memory or return misleading quota values |
| `tutorial`, `achievements`, `milestones`, `badge` | `extraView(p)`, achievement progress and lifetime counters | `domains/achievements.js`; code-redemption and coop/decor counters require SQL context |
| `weather`, `mods` | `climaView()`, active events combined with weather | `domains/weather.js`, `legacy-modifiers.js`; query current event rows and use the same timestamp |
| `decor`, `welcome`, `themes` | Legacy catalogs plus owned/placed/active state | Catalog/config injection and state projection |
| `coop` | `coopView(p)`: membership, owner, member count, weekly score, ordered member list, reward eligibility | `buildCoopView()` exists; compare output shape against legacy `COOP` values and include null when not a member |
| `prizeM`, `prize` | Monthly/weekly podium lookup and claim watermark | `monthly_scores`, `weekly_scores`, legacy tie-break and claim windows; monthly query/view still needs implementation |
| `farmer` | `fmView(p)` plus `fmActivo` and `fmAvisos` | Farmer domain/service exists; exact view helper parity and warning computation still need implementation |
| `daily`, `periodicas`, `racha` | Daily quest state, periodic counters/claims, calendar streak | `domains/missions.js` and `domains/rewards.js`; periodic view exists, daily/calendar views and reward catalog need parity tests |
| `events` | Public active/paused events, gift claim status, starts/ends fields | `domains/weather.js` has `eventView`; query `game_events`, synchronize statuses transactionally, add player-specific gift claimed flag |
| `pedidos` | Weekly generated orders, completion, payout and current animal modifier | `domains/orders.js` / `buildOrdersView`; confirm exact list filtering and sell/pay rounding |
| `prize` | First unclaimed eligible weekly podium prize from last four weeks | `domains/rankings.js`; confirm ordering and return shape |

## Critical implementation rules

1. Renderer is a read-only projection. It must not initialize, roll, accrue, mutate JSONB, synchronize event statuses, or generate orders as a side effect of GET.
2. All database-backed components must use a consistent read snapshot. Prefer one read-only transaction with a stable isolation level, or explicitly document why a projection can tolerate cross-query drift.
3. Use the single caller-supplied `now` for every time-dependent field. Do not call `Date.now()` inside individual builders.
4. Do not expose internal JSONB wholesale. Only emit the documented public shape.
5. Do not mount game routes until the renderer, lifecycle, and route registry are complete and integration-tested.
6. Do not use process-local `lastAd` cache as a substitute for durable ad state; if the legacy value cannot be reconstructed, establish and test an explicit compatible null/summary policy.
7. Every required key must be backed by source data or an explicitly documented legacy default. No placeholder arrays, zero balances, fake event lists, or fabricated leaderboard positions.

## Completion gates

- [ ] Implement a read-only renderer with explicit dependencies and no mutation.
- [ ] Compare all 46 keys against golden fixtures generated from legacy `view(p)`.
- [ ] Cover no-coop, coop, inviter, invitee, no-ads, ad-quota, event gift, expired event, no-prize, weekly/monthly podium, farmer active/inactive, empty and populated farm.
- [ ] Verify stable snapshot behavior under concurrent score/event updates.
- [ ] Wire renderer into `createFarmApplicationService` and `createPlayerApplicationService`.
- [ ] Only then consider mounting authenticated game routes.
