# Inventario inicial del esquema SQLite

Fecha: 2026-12-12
Rama: work/postgresql-scalability

Este inventario se extrajo del bloque de inicialización `openDb()` de `server.js`. Es una primera fotografía, no el inventario final: los módulos auxiliares también crean o validan tablas (en particular MGR, reservas, tarifas y respaldos) y deben agregarse antes de diseñar el esquema PostgreSQL definitivo.

## Tablas declaradas directamente en server.js

Se identificaron 27 tablas:

| Área | Tablas |
|---|---|
| Jugadores | `players` |
| Pagos | `payments`, `payment_refunds`, `payment_compensations` |
| Recompensas por anuncios | `ad_log`, `ad_tickets` |
| MGR | `mgr_ledger`, `mgr_wallets`, `mgr_withdrawals`, `mgr_meta`, `mgr_daily_conversions`, `mgr_wallet_challenges` |
| Mercado | `market_listings`, `market_ledger`, `market_requests`, `market_reviews` |
| Ranking y eventos | `weekly`, `monthly`, `events` |
| Administración y comunidad | `admin_log`, `codes`, `coops`, `coop_members`, `coop_help_log`, `alerts`, `redemptions`, `code_attempts` |

## Índices declarados directamente en server.js

Se identificaron 13 índices nombrados explícitamente:
`payment_compensations_player`, `ad_log_player`, `ad_ticket_one_pending_player`, `ad_ticket_lookup`, `mgr_ledger_player`, `mgr_withdrawals_player`, `market_active`, `market_seller`, `market_ledger_listing`, `market_reviews_seller`, `weekly_score`, `coop_help_log_helper_day`, `coop_help_log_owner`.

Además existen claves primarias, restricciones únicas y restricciones CHECK dentro de las definiciones de tablas.

## Decisiones de conservación

- Mantener las identidades de jugador y las relaciones históricas.
- Mantener cada registro de pago, devolución, compensación y recompensa; no reconstruirlos a partir del saldo actual.
- Mantener los movimientos del mercado y sus solicitudes idempotentes, no solo las ofertas activas.
- Mantener los libros MGR y TON relacionados, junto con reservas, auditorías, estados de retiros y hashes.
- Mantener las marcas temporales y los datos serializados de cada granja sin redondear ni reinterpretar.
- Traducir restricciones e índices a PostgreSQL de forma explícita; no depender de que el motor nuevo los infiera.

## Pendientes antes de crear el esquema PostgreSQL

1. Extraer las tablas y restricciones creadas por `mgr-accounting.js`, `mgr-reserve-accounting.js`, `mgr-ton-fees.js`, `mgr-backup-recovery.js`, `railway-usage.js` y otros módulos.
2. Capturar todas las columnas finales después de las migraciones incrementales de `openDb()`, no solo las columnas iniciales.
3. Registrar claves foráneas existentes o ausentes y decidir cuáles pueden añadirse sin romper datos históricos.
4. Clasificar columnas por tipo y precisión, especialmente importes, timestamps, identificadores y JSON.
5. Convertir este inventario en migraciones PostgreSQL versionadas y pruebas automáticas de esquema.
