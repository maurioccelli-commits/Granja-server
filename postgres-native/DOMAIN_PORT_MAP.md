# PostgreSQL-native domain port map

The PostgreSQL backend is a parallel implementation. The production SQLite server is not imported by this entrypoint.

## Existing gameplay inventory and target

| Domain | Existing source behavior | PostgreSQL target |
|---|---|---|
| Farm/inventory | players row: plots, seeds, stakes, earned, animals, extra JSON | versioned players.state JSONB aggregate; row lock per action |
| Offline farmer | granjeroTrabaja, accrue, stepPlots | deterministic transitions on player entry/action only |
| Crops/water/harvest/provenance | sembrar, cosechar, addSeeds, takeEligibleSeeds | pure rules + aggregate transition + ledger |
| Animals/feed/disease/orders | ANIMALS, accrue, pedidosSemana | pure rules + aggregate transition |
| Staking | accrue, cooldown | pure transition + ledger |
| Missions/streaks/achievements | roll, track, periodView | aggregate; claims idempotent |
| Referrals | referrals | relational referrals table |
| Co-ops/help | coops, coop_members, coop_help_log | relational; multi-player locks in ascending player ID order |
| Weekly/monthly ranking | weekly, monthly | relational indexed score tables |
| Codes/redemptions | codes, redemptions | relational; lock code row during redemption |
| Ads | ad_log/provider events | durable provider event IDs and rate limits |
| Market | listings, ledger, requests, reviews, risk/restriction tables | relational; lock listing and players in stable order |
| Events/admin | events, admin_log, alerts | relational game_events/admin_audit/alerts |
| Stars/payments | Telegram payment handlers | unique provider/external payment ID; verify before credit |
| MGR | wallet, withdrawals, nano ledger, seed provenance | separate feature gate, OFF by default |

## Transaction boundaries

1. Verify Telegram WebApp initData before resolving a player.
2. Player action: begin transaction, lock player row, claim (player_id, request_id), verify payload hash, apply one domain transition, append ledger/outbox, update state/version, complete request, commit.
3. Shared actions (market/co-op/code redemption) lock all affected rows in stable ascending ID order.
4. Never hold a database transaction open across Telegram, ad-provider, TON, or Stars network calls.
5. Read-only endpoints must not call the mutating action preparation path. In the current SQLite source, estado calls act and the HTTP dispatcher also calls it before routing; this behavior must not be carried into the new backend.

## Compatibility gates

- Preserve gameplay constants, reward amounts, timers, rounding, random-event probabilities, and frontend route/response shapes.
- Preserve seed provenance: admin gifts and Stars-purchased seeds remain excluded from MGR conversion.
- Preserve the technical AdsGram player/account and every existing player record during a future migration.
- Do not import production data, cut over the live bot, or enable MGR Mainnet during construction.
- Do not scale replicas until stateful paths, scheduler and outbox consumers are multi-instance safe.
- Budget DB connections as replica count multiplied by per-process pool size, plus worker pools. A single PostgreSQL primary is not HA by itself.

## Completion gates

- [ ] Domain functions ported and parity-tested against SQLite fixtures.
- [ ] All player API routes and Telegram webhook/payment flows implemented.
- [ ] Durable rate limits, idempotency, outbox consumers and lease/fencing tested.
- [ ] PostgreSQL integration tests cover rollback, replay, concurrency and multi-player locking.
- [ ] Frontend contract tests pass unchanged.
- [ ] Load/soak tests and backup/restore drill pass.
- [ ] Dry-run migration reconciles players, resources, seed provenance, referrals, market, co-ops, MGR ledgers and payments.
- [ ] Explicit approval before production import or cutover.
