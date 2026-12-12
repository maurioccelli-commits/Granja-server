# Auditoría de preparación: migración PostgreSQL desde `main`

Fecha de auditoría: 2026-12-12  
Base inspeccionada: `main` en `d4b79ee4405a1256814a8ce82c7d7d131f30e736`  
Rama de trabajo: `work/postgresql-main-migration` (creada desde ese SHA)

## Alcance y seguridad

Esta auditoría es estática sobre el código de `main`. No se ha abierto ni modificado la base SQLite viva de Railway, no se han consultado sus filas y no se ha ejecutado ninguna migración sobre producción. El usuario informa que hay 12 jugadores reales y que MGR está cerrado al público; esa cifra es una referencia visual aportada por el usuario, no un recuento SQL de la base.

No desplegar, fusionar ni cambiar variables de producción como parte de esta preparación.

## Hallazgos confirmados en `main`

- El runtime importa `DatabaseSync` desde `node:sqlite` y `openDb()` crea/actualiza el esquema SQLite.
- `package.json` no declara `pg`; el runtime no tiene una conexión PostgreSQL.
- `server.js` contiene aproximadamente 318 llamadas `db.prepare()` y 99 `db.exec()`.
- El inicializador declara 36 tablas de juego/administración y 21 índices explícitos.
- El código usa transacciones SQLite y sintaxis/funciones específicas de SQLite; no es compatible con un simple cambio de cadena de conexión.
- La rama PostgreSQL anterior contiene un adaptador asíncrono, codec, repositorio/servicio de jugador y outbox, pero esos módulos no existen en `main` y el servicio de jugador todavía no está conectado a las rutas/runtime. Su PR #231 apunta a `test/railway-consumo-testnet`, no a `main`; no se debe fusionar ese PR en producción.

### Tablas declaradas por el inicializador de `main`

`players`, `payments`, `ad_log`, `monetag_tickets`, `monetag_rewards`, `monetag_events`, `farm_activity`, `referrals`, `community_channels`, `community_sponsors`, `community_claims`, `mgr_ledger`, `mgr_wallets`, `mgr_withdrawals`, `mgr_meta`, `market_listings`, `market_ledger`, `market_requests`, `market_reviews`, `market_rate_limits`, `market_abuse_events`, `market_risk_events`, `market_restrictions`, `market_restriction_log`, `market_player_notes`, `market_admin_decisions`, `weekly`, `events`, `admin_log`, `codes`, `monthly`, `coops`, `coop_members`, `coop_help_log`, `alerts`, `redemptions`.

La migración debe incluir todas las tablas y sus índices/constraints, no solamente `players`.

## Riesgos de compatibilidad

1. **API síncrona frente a asíncrona:** `DatabaseSync` permite `.get()`, `.all()` y `.run()` síncronos. `pg` es asíncrono. No se puede sustituir `db` por un pool sin propagar `await` y límites transaccionales por toda la ruta de ejecución.
2. **Estado compuesto del jugador:** el estado incluye columnas escalares y JSON serializado (`plots`, `seeds`, `stakes`, `earned`, `animals`, `collects`, `extra`) y migraciones históricas. Se requiere codec validado contra el esquema exacto de `main`.
3. **SQL específico de SQLite:** auditar y convertir `INSERT OR IGNORE`, `IS ?`, `rowid`, `last_insert_rowid()`, `PRAGMA`, `printf()`, `AUTOINCREMENT`, `COLLATE NOCASE` y cada cláusula `ON CONFLICT`. No aplicar traducciones automáticas sin pruebas.
4. **Atomicidad económica:** compras Stars, pagos, mercado, cosechas, semillas, recompensas, cooperativas, referidos, retiros y asientos deben permanecer en una misma unidad de trabajo. No permitir efectos externos (Telegram, TON, Ads) dentro de transacciones que puedan reintentarse.
5. **Tareas y timers:** antes de más de una instancia, timers y tareas de mantenimiento deben pasar a jobs durables con leases/fencing y deduplicación; una bandera en memoria no coordina réplicas.
6. **Cachés:** cachés en memoria no pueden ser fuente de verdad ni mantener contadores inconsistentes entre instancias.
7. **Identificadores y precisión:** validar IDs Telegram como BIGINT/entero exacto; no convertir importes MGR ni otros contadores de precisión a `Number` si pueden exceder el rango seguro.

## Advertencia específica MGR

`mgr-live-migration.js` es una migración distinta: convierte importes MGR históricos `REAL` a nano-MGR en SQLite. No es la migración de SQLite a PostgreSQL. Además, su rutina de producción usa por defecto `expectedPlayers = 12` y exige que **todos** los jugadores tengan saldo MGR cero. Como el usuario informa que su propia cuenta es la única con saldo MGR, esa rutina no debe ejecutarse ni reutilizarse para esta migración PostgreSQL. El saldo, ledger, wallets, retiros y metadatos MGR deben conservarse y conciliarse sin alteraciones.

La configuración actual de `main` mantiene `mgrTransactionsEnabled: false`; la migración PostgreSQL no debe habilitar MGR ni cambiar esa protección.

## Secuencia obligatoria antes de migrar producción

1. Congelar el SHA base y obtener un backup consistente del SQLite de producción (incluido WAL), con copia independiente fuera del volumen.
2. Verificar el backup con integridad SQLite, SHA-256, restore completo y recuento de las 36 tablas.
3. Construir un inventario de esquema desde la base real; comparar columnas, tipos, índices, constraints, triggers y versión SQLite con el esquema PostgreSQL destino.
4. Crear migrador repetible e idempotente que importe primero a un esquema PostgreSQL aislado, nunca a producción.
5. Conciliar por tabla: conteos, claves, referencias, saldos, JSON, fechas, ranking, marketplace, pagos, semillas y procedencia.
6. Conciliar MGR por jugador y globalmente: balances, ledger, allocated_total, conversiones diarias, wallets y retiros (pending/paid/rejected), hashes y precisión de 9 decimales. No asumir saldo cero.
7. Ejecutar regresión funcional y pruebas de concurrencia/idempotencia sobre PostgreSQL con datos anonimizados/copias.
8. Ensayar rollback completo y cambio de conexión en una réplica aislada de Railway. Mantener SQLite intacto y listo para volver atrás.
9. Solo después de aprobación explícita para la ventana operativa, hacer corte con escrituras detenidas, snapshot final, delta final, reconciliación y verificación post-cambio.

## Estado

**No listo para migrar en vivo todavía.** El primer bloqueo es la ausencia de integración PostgreSQL en `main`; el segundo es la falta de una copia verificable de la base de producción para ensayar el mapeo real. Esta rama sirve como línea de preparación basada en `main`; no cambia el servicio de producción.

## Migraciones implícitas al abrir SQLite

`openDb()` no es una apertura neutral: además de crear tablas/índices y agregar columnas históricas con `ALTER TABLE`, ejecuta transformaciones de datos. Convierte jugadores antiguos que todavía tienen `seeds IS NULL` a los arreglos JSON actuales y, si falta `mgr_meta.staking_semillas`, recalcula cosecha y reinicia arreglos de staking para todos los jugadores antes de escribir esa marca. Por eso el snapshot de origen debe tomarse con el servidor en un estado controlado y el migrador PostgreSQL debe reflejar el esquema efectivo después de estas transformaciones, sin volver a aplicarlas ni perder el valor anterior.

La apertura también agrega columnas por intentos `ALTER TABLE ... ADD COLUMN` que capturan cualquier error como “ya existe”. En PostgreSQL, estas migraciones deben ser explícitas, versionadas y transaccionales; no replicar el patrón de ignorar cualquier error, porque podría ocultar un fallo real de permisos o de sintaxis.
