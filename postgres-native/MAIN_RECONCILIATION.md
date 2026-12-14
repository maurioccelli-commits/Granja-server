# Reconciliation against the current main branch

Audit date: 2026-12-14. This is a read-only comparison; no main-branch file or production deployment was changed.

## Git ancestry

- Merge base: `d4b79ee4405a1256814a8ce82c7d7d131f30e736`.
- PostgreSQL work branch at audit: `rebuild/postgresql-native-v1`; current integration candidate is `test/postgresql-full-suite-20261214` (904 commits ahead, 11 behind as of the latest audit).
- The current candidate is 904 commits ahead of `main` and 11 commits behind it (diverged), with merge base `d4b79ee4405a1256814a8ce82c7d7d131f30e736`. The PostgreSQL implementation contains its own later implementations of the same PostgreSQL files, so a blind merge/cherry-pick would create add/add conflicts and could regress newer work.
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
| Stars webhook | Present with secret comparison, pre-checkout validation, charge confirmation, body-size-limited HTTP adapter and retry behavior tests. The native composition mounts it only when `STARS_ENABLED=true` and `WEBHOOK_SECRET` is configured; leave disabled until provider rehearsal passes. |
| Domain module inventory | Work-branch domain documentation includes the additional modules. |

The current legacy source confirms that plot watering and animal-corral watering use the same `RULES.water` table: 12 hours costs 15 harvest or 1 Star; 24 hours costs 25 harvest or 2 Stars. The individual animal feature splits the legacy corral harvest tariff deterministically across animal records; it does not invent a different per-animal tariff. The Stars invoice for one corral uses the same 1/2 Star amount as one plot. Regression assertions were added for both durations.

## Do not merge blindly

The integration candidate still diverges from `main` by the 11 main-only commits listed above; the compared tree confirms the PG-native implementation is additive and independently developed. The main-only XP cap/helper, offline farmer, Stars catalogue, validation/reward and webhook behavior have corresponding PostgreSQL ports/tests. The isolated server mounts Stars invoice/webhook routes only when `STARS_ENABLED=true`; they remain disabled by default and require provider rehearsal. The current test branch passes 421 PostgreSQL integration tests plus full legacy/exchange/runtime/backup CI (run `49211974579`, commit `9d57c0dadf457f512072e1780628aaf83c1947b2`). A separate temporary rehearsal branch then ran the native importer against the actual SQLite backup and passed canonical row-hash reconciliation for every mapped table plus the 13-player, fixed-time public-state oracle (run 49200313388). The real testnet R2 upload/download/restore drill passed on 2026-12-14; production R2 retention/versioning, recurring scheduling, RPO/RTO and production environment rehearsal remain outstanding. The source-to-target canonical row hashes matched for every imported/mapped table. The post-action view comparison reported only the known test-coop clean rebuild and active-farmer lifecycle deltas associated with the owner-approved individual-animal-care implementation. These are expected behavior/projection differences, not evidence of rows lost during import; canonical row hashes matched before lifecycle replay. Individual-care resource accounting and scheduling remain subject to dedicated behavior tests, not legacy grouped-care equivalence. The reusable audit/oracle scripts are now included in this candidate branch. Full provider parity, production R2 retention/versioning, recurring backup scheduling, measured RPO/RTO and production environment rehearsal remain outstanding. Do not blindly merge/cherry-pick. Before any eventual PR, compare the reconciled tree and tests, then resolve history in a controlled integration branch. No merge into `main`, production deployment, data import or cutover is authorized by this audit.

## Remaining release blockers

- Repeat the 46-field public `view(p)` golden comparison against a fresh final production snapshot; the supplied December 12 snapshot passed for all 13 players.
- Finish remaining HTTP parity: admin market moderation, events and codes are now mounted; manual/automatic code publication uses a leased Telegram outbox worker. Verify exact frontend contracts for all legacy routes, provider callbacks, and remaining operational endpoints. The marketplace adapter now covers all five legacy endpoints with Telegram auth and bounded request bodies; the state endpoint invokes the player lifecycle before reading listings.
- Cooperative membership, list, visit, help and weekly reward workflows are now wired; visit/help lock both players in ascending BIGINT order, run the legacy pre-action lifecycle for the second player and commit both states/help log/ledger atomically. Marketplace application methods and all five isolated HTTP routes exist; legacy response parity, rate-limit parity and full player lifecycle behavior still need validation.
- Port event/admin/community/theme/decorative/TON/MGR read-only and action surfaces with feature gates.
- Build golden fixtures from legacy `view(p)` and each action; compare outputs and side effects field-by-field.
- Continue PostgreSQL integration, concurrency, replay, full-data backup/restore and migration dry-run suites against a disposable database before considering a production migration.

This document records coverage of the reviewed main-only commits; it is not a claim of complete legacy parity or migration readiness.
