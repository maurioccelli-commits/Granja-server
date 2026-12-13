# PostgreSQL domain modules

Each module owns one cohesive game domain. Domain rules are deterministic where possible and do not open database connections, read HTTP requests, verify Telegram payloads, or call external services.

## Current modules

| Module | Responsibility | Main operations |
|---|---|---|
| `crops.js` | Crop catalogue and validation | crop definitions, unlock validation |
| `seeds.js` | Seed inventory and provenance | add/take lots, eligible/excluded accounting |
| `farm.js` | Plot lifecycle | plant, grow, water, harvest |
| `staking.js` | Seed staking | accrual and provenance split |
| `animals.js` | Animal lifecycle and production | normalize, feed quota, add, heal, accrue, disease/death |
| `missions.js` | Daily, streak and periodic missions | Argentina calendar, roll, progress, period view |
| `orders.js` | Weekly animal orders | generate, rotate, view, deliver and reward |
| `farmer.js` | Premium farmer and offline simulation | level/XP, task scheduling, action execution, warnings and offline catch-up |
| `weather.js` | Weather and live event modifiers | deterministic forecast, event lifecycle, historical effects and modifier stacking |
| `achievements.js` | Achievements, tutorial and streak milestones | progress, badge, one-time claims and reward callbacks |
| `coops.js` | Cooperative membership and player help | naming, membership, ownership transfer, weekly rewards, visit views and watering/curing help |
| `referrals.js` | Referral qualification and rewards | secure ID parsing, onboarding gift, qualification, harvest payouts and milestones |
| `rewards.js` | Daily and periodic reward claims | daily quests, daily bonus, monthly calendar and weekly/fortnightly/monthly tiers |
| `rankings.js` | Weekly and monthly leaderboards | exact ID tie-breaks, podium selection, four-week/three-month claim windows and payouts |

## Architecture rules

1. Keep one module per cohesive domain, not one giant file and not one file for every tiny helper.
2. A domain module must not import the HTTP server, Telegram SDK, SQLite, or environment-specific service clients.
3. Inject time, randomness and external policy/configuration so behavior can be tested deterministically.
4. Database writes belong in application services/repositories and must use the caller's PostgreSQL transaction.
5. Cross-domain actions are orchestrated by an application service inside one transaction; for example, a harvest may update farm state, inventory, achievements, rankings and ledger together.
6. Keep `gameplay.js` as a temporary compatibility barrel while imports are migrated. New code should import the narrow domain module directly.
7. Do not change legacy behavior based on intuition. Port source rules and add parity tests before replacing a domain.

## Planned modules

`marketplace.js`, `payments.js`, `ads.js`, `mgr.js`, `admin.js`, plus API route and worker modules.
