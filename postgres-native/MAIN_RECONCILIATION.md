# Reconciliation against the current main branch

Audit date: 2026-12-13. This is a read-only comparison; no main-branch file or production deployment was changed.

## Git ancestry

- Merge base: `d4b79ee4405a1256814a8ce82c7d7d131f30e736`.
- PostgreSQL work branch at audit: `rebuild/postgresql-native-v1`.
- Main was 11 commits ahead of the work branch's merge base. The work branch contains its own later implementations of the same PostgreSQL files, so a blind merge/cherry-pick would create add/add conflicts and could regress newer work.
- The main-only commits reviewed were:
  - `bb7e2967e7f7ee7b7b43834f1554da9a0a8f76bc` — module inventory.
  - `d17ddf11265a53bc8670fb7a1b9fe3c1b91117fb`, `7e04fea82a510dbdb6a19d093c3f1592b2256dd8`, `9a10a285a320dbc6af526298238f2c49a1eaee22` — farmer harvest XP tests, level cap and exported XP helper.
  - `f2ab1436bed58bdaf40da01baabbe4d70abce825`, `3b95aab0b01ee57eda1da5bd7c19c85ad4dbcd6f` — Stars catalogue and price tests.
  - `f8a2e6557ee424a69bbf1320c1c8536c3736f248`, `0fd7472fe5587102d649bf54ca45122c2decde31` — Stars webhook and tests.
  - `05fc818b6f3d75e4b4ab946008b6741a808fdff5`, `924f021c5ecf6895f23f6759c4acf017cbcdfa05` — Stars product validation/rewards and tests.
  - `155910cc39d3789bbad3f5cc446212361f95dac1` — offline farmer processor.

## Reconciliation findings

| Main addition | PostgreSQL work-branch state |
|---|---|
| Farmer XP cap and helper | Present in `domains/farmer.js`; XP is capped at level 100 and has unit tests. |
| Farmer service | Present in a stricter version: requires all legacy callbacks, rejects async callbacks during synchronous replay, preserves a legitimate zero replay timestamp, runs daily roll at request time, and persists accumulated weekly score in the same player transaction. |
| Farmer automation | Work branch additionally schedules care per individual animal and globally prioritizes curing, then watering, then feeding. Tests cover fair distribution of limited water. |
| Stars catalogue | Present in a richer version with all 40 decoration IDs from `server.js`, configurable welcome price, exported water/remedy tables and exact legacy price formulas. |
| Stars purchase application | Present in a richer version with finalize hooks, transaction-scoped lifecycle preparation, individual animal timer synchronization, and seed provenance. |
| Stars webhook | Present with secret comparison, pre-checkout validation, charge confirmation, body-size-limited HTTP adapter and retry behavior tests. Still not mounted in the new server. |
| Domain module inventory | Work-branch domain documentation includes the additional modules. |

The current legacy source confirms that plot watering and animal-corral watering use the same `RULES.water` table: 12 hours costs 15 harvest or 1 Star; 24 hours costs 25 harvest or 2 Stars. The individual animal feature splits the legacy corral harvest tariff deterministically across animal records; it does not invent a different per-animal tariff. The Stars invoice for one corral uses the same 1/2 Star amount as one plot. Regression assertions were added for both durations.

## Do not merge blindly

The branch is intentionally kept separate from production. A normal merge of the 11 main-only commits is not the correct operation because the branch already has independent, more complete versions of the same added files. Before any eventual PR, compare the reconciled tree and tests, then resolve history in a controlled integration branch. No merge into `main`, deployment, data import or cutover is authorized by this audit.

## Remaining release blockers

- Complete the public `view(p)` contract, including DB-backed ads, referrals, events, weather, coops, admin and marketplace fields.
- Implement and mount the complete authenticated HTTP route surface; currently the new server only exposes health/readiness and returns 404 for gameplay routes. Generic action, cooperative, animal, Stars invoice/webhook and marketplace adapters are isolated and unmounted. The marketplace adapter now covers all five legacy endpoints with Telegram auth and bounded request bodies; the state endpoint invokes the player lifecycle before reading listings.
- Cooperative membership, list, visit, help and weekly reward workflows are now wired; visit/help lock both players in ascending BIGINT order, run the legacy pre-action lifecycle for the second player and commit both states/help log/ledger atomically. Marketplace application methods and all five isolated HTTP routes exist; legacy response parity, rate-limit parity and full player lifecycle behavior still need validation.
- Port event/admin/community/theme/decorative/TON/MGR read-only and action surfaces with feature gates.
- Build golden fixtures from legacy `view(p)` and each action; compare outputs and side effects field-by-field.
- Run PostgreSQL integration, concurrency, replay, backup/restore and migration dry-run suites against a disposable database before considering a production migration.

This document records coverage of the reviewed main-only commits; it is not a claim of complete legacy parity or migration readiness.
