# Inventario inicial del esquema SQLite

Fecha: 2026-12-12
Rama: work/postgresql-scalability

Este inventario se valida automáticamente en CI creando una base SQLite `:memory:`, ejecutando `openDb()`, inicializando reservas con saldo histórico cero y aplicando el ensayo de migración nano-MGR. No abre bases Railway ni lee datos reales.

## Tablas declaradas directamente en server.js

Se identificaron 27 tablas en `server.js`:

| Área | Tablas |
|---|---|
| Jugadores | `players` |
| Pagos | `payments`, `payment_refunds`, `payment_compensations` |
| Recompensas por anuncios | `ad_log`, `ad_tickets` |
| MGR | `mgr_ledger`, `mgr_wallets`, `mgr_withdrawals`, `mgr_meta`, `mgr_daily_conversions`, `mgr_wallet_challenges` |
| Mercado | `market_listings`, `market_ledger`, `market_requests`, `market_reviews` |
| Ranking y eventos | `weekly`, `monthly`, `events` |
| Administración y comunidad | `admin_log`, `codes`, `coops`, `coop_members`, `coop_help_log`, `alerts`, `redemptions`, `code_attempts` |

## Tablas adicionales de módulos auxiliares

- Reservas y subpresupuestos MGR (`mgr-reserve-accounting.js`): `mgr_reserve_accounts`, `mgr_reserve_ledger`, `mgr_ecosystem_budgets`, `mgr_ecosystem_budget_ledger`.
- Comisiones TON (`mgr-ton-fees.js`): `mgr_ton_fee_requests`, `mgr_ton_fee_deposits`, `mgr_ton_fee_credit_ledger`, `mgr_ton_fee_settlements`, `mgr_ton_fee_adjustments`.
- Migración nano-MGR (`scripts/mgr-migration-dryrun.mjs`): añade `players.mgr_balance_nano`, `mgr_ledger.mgr_delta_nano`, `mgr_withdrawals.amount_nano`, `mgr_daily_conversions.amount_nano` y la tabla `mgr_meta_nano`.

## Índices declarados directamente en server.js

Se identificaron 13 índices nombrados explícitamente:
`payment_compensations_player`, `ad_log_player`, `ad_ticket_one_pending_player`, `ad_ticket_lookup`, `mgr_ledger_player`, `mgr_withdrawals_player`, `market_active`, `market_seller`, `market_ledger_listing`, `market_reviews_seller`, `weekly_score`, `coop_help_log_helper_day`, `coop_help_log_owner`.

Además existen claves primarias, restricciones únicas y restricciones CHECK dentro de las definiciones de tablas.

## Resultado verificado en CI

El workflow `PostgreSQL isolated pilot` ejecutó `scripts/sqlite-schema-inventory.mjs` y confirmó la estructura final versionada nano-MGR: **37 tablas, 257 columnas y 50 índices** (incluye índices automáticos de claves primarias y únicas). La estructura legacy anterior al backfill nano-MGR contiene 36 tablas y 251 columnas. La prueba de inventario termina con `SQLITE_SCHEMA_INVENTORY_OK`; el mismo workflow también superó conexión PostgreSQL, BIGINT exacto, commit/rollback, cola durable, idempotencia económica y concurrencia.

Los importes de comisiones TON se almacenan actualmente como texto decimal y deben permanecer texto en la primera migración PostgreSQL. Las columnas nano-MGR de SQLite `INTEGER` deben ser `BIGINT` en PostgreSQL, no `INTEGER` de 32 bits.

## Decisiones de conservación

- Mantener las identidades de jugador y las relaciones históricas.
- Mantener cada registro de pago, devolución, compensación y recompensa; no reconstruirlos a partir del saldo actual.
- Mantener los movimientos del mercado y sus solicitudes idempotentes, no solo las ofertas activas.
- Mantener los libros MGR y TON relacionados, junto con reservas, auditorías, estados de retiros y hashes.
- Mantener las marcas temporales y los datos serializados de cada granja sin redondear ni reinterpretar.
- Traducir restricciones e índices a PostgreSQL de forma explícita; no depender de que el motor nuevo los infiera.

## Pendientes antes de crear el esquema PostgreSQL

1. Traducir la fotografía final de 37 tablas/257 columnas/50 índices a migraciones PostgreSQL versionadas.
2. Revisar claves foráneas existentes o ausentes y decidir cuáles pueden añadirse sin romper datos históricos.
3. Normalizar las unidades de tiempo antes de cambiar enteros a tipos temporales.
4. Mantener las columnas nano como enteros exactos de 64 bits y los valores nano-TON textuales hasta una conversión validada.
5. Añadir pruebas automáticas que comparen el esquema PostgreSQL con esta fotografía.
