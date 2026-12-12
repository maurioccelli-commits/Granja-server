# Mini Granja scalability and PostgreSQL migration

## Safety rules

- This work is isolated on `work/postgresql-scalability`.
- Do not merge this branch into `main` or deploy it to either Railway service as part of this work.
- Do not connect to, modify, or migrate either live SQLite database during development.
- Keep the existing SQLite files and Cloudflare R2 backups intact until a separately approved migration has been verified.
- Keep the production and Testnet environments, credentials, storage, and player data separate.
- Do not provision paid infrastructure without first presenting the expected recurring cost and obtaining approval.

## Goal

Prepare Mini Granja for sustained growth and high simultaneous activity, with correctness of player state, purchases, rewards, market trades, cooperative actions, and MGR accounting taking priority over raw request throughput.

A successful migration is not just a server that starts. It must preserve every player's state and pass functional, concurrency, recovery, and reconciliation checks.

## Confirmed findings in the current application

1. The server imports Node's synchronous `DatabaseSync` SQLite driver in `server.js`.
2. The database is opened and its schema/migrations are initialized in `openDb()`.
3. The schema is created and incrementally altered at application startup.
4. The application contains many direct synchronous SQL calls in the game and HTTP request paths.
5. The game-state operation wraps work in `BEGIN IMMEDIATE`, performs player progression and persistence, and commits. It is therefore a write operation, not a read-only state lookup.
6. The authenticated API middleware invokes the game-state operation before routing; the state endpoint invokes it again. A state refresh can consequently perform redundant writes.
7. Other state-changing areas include payments, ad rewards, market trades, cooperative help, events, redemptions, and MGR accounting. They must be reviewed individually; changing only the state endpoint is insufficient.
8. The existing game stores some player collections as JSON text in the player row. The migration must preserve their exact meaning and must not silently lose provenance or fractional precision.

## Target architecture

- PostgreSQL as the authoritative relational database for the scalable service.
- A bounded connection pool with explicit timeouts and graceful shutdown.
- Asynchronous database access throughout request handling; no synchronous database calls on the Node event loop.
- Read-only operations that do not advance game progression or write player rows.
- Explicit write transactions for each game action, with appropriate row locking and database constraints.
- Idempotency keys and unique constraints for payments, reward callbacks, market requests, and other retryable operations.
- Indexes based on measured query patterns, not speculative blanket indexing.
- Health checks, structured operational logs, query/latency monitoring, and database connection monitoring.
- Automated backups and a tested restore procedure before any production cutover.

## Migration approach

### Phase 1 — Inventory and behavior baseline
- Enumerate all tables, columns, indexes, constraints, SQL call sites, and transaction boundaries.
- Map every player-facing action to the state it reads and changes.
- Record current functional test coverage and add missing regression tests around economy and MGR invariants.
- Identify large JSON player fields that should become relational tables only where doing so improves integrity or queryability.

### Phase 2 — PostgreSQL foundation
- Add PostgreSQL driver and configuration without changing the default SQLite behavior.
- Create versioned, repeatable PostgreSQL schema migrations.
- Add a database adapter/repository boundary and migrate one bounded area at a time.
- Add integration tests against a disposable PostgreSQL instance in CI.
- Keep the new path disabled unless an explicit test-only configuration enables it.

### Phase 3 — Critical operations
Migrate and verify, in order:
1. Player identity and core farm state.
2. Harvesting, planting, watering, animal feeding, and collection.
3. Inventory, seed provenance, staking, and rewards.
4. Purchases, Telegram Stars payment receipts, and refunds/compensations.
5. Market listings, trades, fees, and request idempotency.
6. Cooperatives, events, rankings, and daily/weekly progression.
7. MGR ledger, conversions, reserves, wallets, and withdrawals.

Each area must have parity tests against the existing SQLite behavior before proceeding.

### Phase 4 — Data migration and reconciliation
- Export from a consistent SQLite snapshot, never from a live database while writes continue.
- Import into a separate PostgreSQL database.
- Compare row counts, per-player balances and inventories, seed provenance, payment records, market state, and MGR ledger totals.
- Require zero unexplained differences; do not use approximate checks for token balances.
- Preserve the original SQLite database and R2 backups for rollback.

### Phase 5 — Load, failure, and recovery tests
- Test realistic mixtures of reads and writes, not just a synthetic read-only benchmark.
- Increase concurrency in controlled stages and record latency percentiles, error rates, pool saturation, and database CPU/memory.
- Test duplicate callbacks, conflicting actions on one player, reconnect storms, database restart, transient connection loss, and restore from backup.
- Establish capacity limits and scaling triggers from observed results. Do not claim support for thousands of simultaneous players until the workload has actually been tested at that scale.

### Phase 6 — Testnet-only rehearsal
- Use a dedicated PostgreSQL database and credentials for the Testnet service only.
- Run the complete functional suite and a migration rehearsal with isolated test data.
- Verify backups and rollback.
- No production cutover is included in this phase.

### Phase 7 — Production plan (separate approval required)
- Present measured results, expected recurring costs, maintenance/backup plan, migration window, and rollback steps.
- Production remains on its existing database until an explicit approval is given for a controlled cutover.

## Acceptance criteria

- All existing automated tests pass.
- New PostgreSQL integration and migration tests pass.
- No duplicate payment/reward/trade can credit value twice under retries or concurrency.
- Conflicting writes to one player's state remain consistent.
- Exact MGR accounting and seed provenance are preserved.
- A restored database passes the same integrity checks.
- Load-test report states the tested concurrency and workload honestly; no extrapolated guarantee.
- Testnet and production are demonstrably isolated.
- No production database or player data is changed during development.


## Estado actualizado de preparación de migración — 2026-12-12

Se completó una primera cadena de ensayo, aislada de Railway:

1. Traducción ejecutable del esquema actual: PostgreSQL 16 creó 37 tablas, 257 columnas y 66 índices.
2. Huellas de datos por tabla con BIGINT exacto, texto/JSON, números, NULL y binarios.
3. Importador transaccional SQLite → PostgreSQL: orden por claves foráneas, lotes, comparación de huellas, secuencias identity y rollback total ante errores.
4. Auditoría económica MGR en origen y destino: reservas, subpresupuestos, saldos por jugador, conversiones diarias, asignación total, retiros, créditos y comisiones TON.
5. Preflight de copia SQLite en solo lectura, con integridad y claves foráneas.
6. CLI de migración con copia de trabajo, confirmación explícita del destino y esquema PostgreSQL nuevo.

La prueba completa usa PostgreSQL 16 efímero y datos sintéticos; verifica que un entero corrupto aborta la migración y no deja tablas parciales. La fuente SQLite no se modifica.

**Lo que todavía no está terminado:** no se ha abierto una copia real de Testnet ni de Producción; no se ha provisionado PostgreSQL en Railway; no se ha conectado el runtime del juego al driver PostgreSQL; no se ha migrado tráfico ni datos reales. El servidor sigue dependiendo de operaciones SQLite sincrónicas en muchos dominios. La migración de datos ya tiene una herramienta de ensayo, pero el refactor asíncrono de la aplicación y la validación con una copia real son bloqueos previos al corte.

La estrategia sigue siendo: backup congelado → preflight → copia de trabajo y migraciones SQLite → ensayo PostgreSQL Testnet → conciliación y restauración → migración final en ventana de corte → cambio de runtime solo después de todas las pruebas. La base SQLite y sus backups R2 deben conservarse hasta validar la vuelta atrás.
