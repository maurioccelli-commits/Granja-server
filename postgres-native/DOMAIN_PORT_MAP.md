# PostgreSQL-native domain port map

The PostgreSQL backend is a parallel implementation. The production SQLite server is not imported by this entrypoint. The modules listed as extracted below are isolated rule modules with tests; they are **not yet wired to all PostgreSQL application services or HTTP routes**.

## Existing gameplay inventory and extraction status

| Domain | Legacy source | Current PostgreSQL-native status |
|---|---|---|
| Farm/inventory | players row: plots, seeds, stakes, earned, animals, extra JSON | Player aggregate JSONB, row locking and transactional application service composition exist; complete legacy lifecycle hooks and HTTP routes remain pending |
| Crops/water/harvest/provenance | sembrar, cosechar, addSeeds, takeEligibleSeeds | Extracted to `crops.js`, `seeds.js`, `farm.js`; planting now preserves legacy growth multiplier, plot metadata and RNG draw order; watering preserves the lifetime counter and double-crop draw; harvest applies event multiplier and integer rounding. Application handlers now cover planting, harvesting, dry-plot removal, plot purchase, seed purchase and watering; handlers are composed with the transaction runner. The service now also accrues animal production, tracks daily missions and farmer XP, updates weekly/monthly score tables, wires transactional animal purchase/feed/water/collect/sell handlers, and appends signed resource deltas to `game_ledger` in the same transaction. The full legacy offline farmer/referral/order lifecycle and remaining parity checks are pending |
| Animals/feed/disease | ANIMALS, accrue, feeding, watering, cure/death | Each animal now has a stable per-group ID and independent feed/water expiry. Legacy group timers are copied once to each existing animal during JSONB state normalization. Application actions preserve legacy group feeding/watering for existing clients and add individual feeding/watering, feeding all hungry animals across groups, and watering all thirsty animals across groups, plus cure, remedy purchase, collection, sale, levels and names. Bulk water harvest cost is allocated across animals so watering a whole species group preserves its existing group tariff. The legacy group action still consumes one water unit per 12 hours; new individual and global bulk actions consume one unit per animal per 12 hours. Mobile card projection exposes each animal's name, level, hunger, thirst, sickness and deadlines. Farmer offline actions now target individual animals; HTTP routes and frontend wiring remain pending |
| Weekly animal orders | pedidosSemana, pedidosView, delivery | Extracted to `orders.js`; full legacy edge-case parity and service wiring remain |
| Staking | accrue, cooldown | Extracted to `staking.js`; application handlers now cover stake/unstake/claim with eligible/excluded provenance and cooldown. Ledger integration and complete legacy lifecycle remain pending |
| Missions/streaks/calendar | roll, track, periodView, claims | Extracted to `missions.js` and `rewards.js`; transaction integration remains |
| Achievements/tutorial | achProg, badgeDe, claims | Extracted to `achievements.js`; DB-backed counters must be supplied by application services |
| Premium offline farmer | granjeroTrabaja, fmProximo, fmTrabajar | Extracted to `farmer.js` with injected clock, accrual, planting, payout and provenance callbacks; not yet connected to the PostgreSQL player-action service |
| Weather/live events | climaEn, climaView, evSync, mods | Extracted to `weather.js`; event persistence/admin routes remain |
| Referrals | refCheck, refView, vincular/cobrar | Extracted to `referrals.js`; relational referral transaction handlers remain |
| Co-ops/help | coops, coop_members, coop_help_log | Extracted to `coops.js`; multi-player transaction service and durable help-log writes remain |
| Weekly/monthly ranking | weekly, monthly, prize claims | Extracted to `rankings.js`; PostgreSQL ranking queries and score-write service remain |
| Telegram authentication | validarTelegram | HMAC initData verifier extracted to `auth/telegram.js`; HTTP middleware and route integration remain |
| Codes/redemptions | codes, redemptions | PostgreSQL redemption handler is wired into the farm application service. Code row is locked `FOR UPDATE`; per-code max uses, one redemption/player, rolling 24h cap (10/player), start/end/status checks, reward caps, seed eligibility, plot/water grants and `game_ledger` are in the player transaction. Durable failed-attempt limiter (5 failures/10 min), legacy security alerts and PostgreSQL integration tests are present. Admin create/pause/activate/publish queue handlers and a fail-closed injected-authorization admin service are implemented and audited. A leased outbox worker claims with `FOR UPDATE SKIP LOCKED`, calls Telegram outside transactions, retries with backoff and marks terminal failures dead. Authenticated HTTP routes and worker startup remain pending; delivery is at-least-once |
| Ads | ad_log, Adsgram callback, Monetag postback | PostgreSQL tickets persist Adsgram (10 min) and Monetag (48 h); provider rotation, per-provider hourly/daily limits and shared 30 s cooldown are implemented. Seed rewards are eligible; water/remedy/acceleration rewards, mission tracking, 90% alerts, durable `ad_log`, `ad_rewards` idempotency and Monetag event logging (including unmatched ymid) are wired. Constant-time secret checks protect both callbacks. Integration tests exercise real PostgreSQL transactions. Authenticated HTTP routes, provider SDK/webhook deployment and monetization dashboard remain pending |
| Market | listings, ledger, requests, reviews, risk/restriction tables | PostgreSQL service now supports publish, buy, cancel, expiry/refund, reviews, state projection, 2% fee, 10 active offers, 5 publications/10 min, 72 h expiry, 1M item cap, 1B unit-price cap, request hash/idempotency and advisory serialization. Cross-player buys lock buyer/seller rows in ascending BIGINT order; seed provenance is split proportionally and gifts stay excluded. Manual market restrictions, immutable admin audit, notes/decisions and risk review require injected fail-closed admin authorization. Legacy risk signals (8 repeat trades/10 min, reciprocal trades, 3-account cycles, 5-counterparty hub) are ported. Unit and PostgreSQL integration tests cover transactions, fees, provenance, expiry, reviews and repeated-trade alerts. HTTP route wiring, background expiry worker startup and full legacy lifecycle remain pending |
| Stars/payments | Telegram payment handlers | Legacy invoice payload parser and price catalog ported (welcome, seeds, accelerator, bee, water, plot/animal watering, farmer plans, remedies and decor); transactional payment service locks the player, validates injected product availability, records charge IDs idempotently, persists rejected successful charges without credit, and commits state/payment/activity together. PostgreSQL tests cover concurrent duplicate callbacks and invalid/reused charge IDs; the secret-protected webhook handler has unit tests for pre-checkout answers and retry-on-database-failure. Per-product availability/reward handlers and mounting this authenticated webhook handler in the HTTP listener remain pending; no payment webhook is exposed. |
| MGR | wallet, withdrawals, nano ledger, seed provenance | Schema and feature gate foundation exist; all operations remain OFF until separately approved |

## Transaction boundaries

1. Verify Telegram WebApp initData before resolving a player.
2. Player action: begin transaction, lock player row, claim (player_id, request_id), verify payload hash, apply one domain transition, append `game_ledger` deltas/outbox, update state/version, complete request, commit.
3. Shared actions (market/co-op/code redemption) lock all affected rows in stable ascending ID order.
4. Never hold a database transaction open across Telegram, ad-provider, TON, or Stars network calls.
5. Read-only endpoints must not call the mutating action preparation path. In the current SQLite source, `estado` calls `act(id,name,()=>{})`, whose lifecycle is `granjeroTrabaja → accrue → roll → fmLimpiar → handler → pedidosSemana → refCheck → save`. The HTTP dispatcher also prepares state before routing, so the legacy path can prepare twice. The PostgreSQL `application/player-service.js` now provides separate `mutate()` and `readState()` boundaries; lifecycle hooks remain injectable and are not yet wired to legacy-equivalent services.

## Compatibility gates

- Preserve gameplay constants, reward amounts, timers, rounding, random-event probabilities, and frontend route/response shapes.
- Preserve seed provenance: admin gifts and Stars-purchased seeds remain excluded from MGR conversion.
- Preserve the technical AdsGram player/account and every existing player record during a future migration.
- Do not import production data, cut over the live bot, or enable MGR Mainnet during construction.
- Do not scale replicas until stateful paths, scheduler and outbox consumers are multi-instance safe.
- Budget DB connections as replica count multiplied by per-process pool size, plus worker pools. A single PostgreSQL primary is not HA by itself.

## Completion gates

- [ ] Domain behavior compared against the SQLite source with golden fixtures, including randomness ordering and rounding.
- [ ] All player API routes and Telegram webhook/payment flows implemented.
- [x] Telegram Stars parser, legacy price catalog and transactional/idempotent payment-recording service tested against PostgreSQL; product availability/reward wiring and webhook route remain pending.
- [x] Generic player application boundary separates transactional mutations from read-only state projections; lifecycle hook wiring and gameplay handlers remain pending.
- [x] Farm and staking action handlers are composed through the PostgreSQL player transaction runner; complete legacy lifecycle hooks and the remaining domain services are still pending.
- [x] Player action idempotency, concurrent replay, rollback and transactional `game_ledger` writer are tested against ephemeral PostgreSQL 16.\n- [x] Promotional-code failed-attempt limit is persisted in PostgreSQL and atomically reserves concurrent attempts; 24h redemption cap and per-code usage are transactional.\n- [x] Admin code create/activate/deactivate/publish queue handlers validate legacy limits and write audit records; a fail-closed admin application boundary requires injected authorization.\n- [x] Telegram code publisher uses leased outbox jobs, `SKIP LOCKED`, external calls outside transactions, exponential retries and terminal dead-letter status; worker startup and HTTP routes remain pending.\n- [x] Adsgram/Monetag tickets, rewards, provider callbacks, provider-specific limits, shared cooldown and durable event logs are covered by unit and PostgreSQL integration tests; public HTTP route integration and dashboard remain pending.\n- [ ] Other durable rate limits, outbox consumers and lease/fencing tested.
- [ ] PostgreSQL integration tests cover rollback, replay, concurrency and multi-player locking.
- [ ] Frontend contract tests pass unchanged.
- [ ] Load/soak tests and backup/restore drill pass.
- [ ] Dry-run migration reconciles players, resources, seed provenance, referrals, market, co-ops, MGR ledgers and payments.
- [ ] Explicit approval before production import or cutover.
