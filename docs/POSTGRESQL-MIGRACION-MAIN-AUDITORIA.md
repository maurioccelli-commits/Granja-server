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


## Inspección de la copia SQLite aportada (2026-12-12)

Archivo inspeccionado en modo solo lectura. SHA-256: `878c087fd7b60e521a9c17c82af879810d016eb832487acd0edb0ad0ba263919`. Tamaño: 794,624 bytes. SQLite 3.46.1.

### Integridad y estructura

- `PRAGMA integrity_check`: `ok`.
- `PRAGMA quick_check`: `ok`.
- `PRAGMA foreign_key_check`: 0 filas; **la base no declara constraints FOREIGN KEY**, por lo que esto no sustituye la reconciliación manual de referencias.
- 40 tablas, 21 índices explícitos, 0 triggers y 0 vistas.
- 3,958 filas en total.
- 7 columnas JSON inspeccionadas en `players`: cero valores JSON inválidos.
- Sin valores no finitos en los campos numéricos principales inspeccionados.

### Conteos por tabla

| Tabla | Filas |
|---|---:|
| ad_log | 685 |
| admin_log | 121 |
| alerts | 1 |
| codes | 53 |
| community_channels | 3 |
| community_claims | 11 |
| community_sponsors | 0 |
| coop_help_log | 0 |
| coop_members | 2 |
| coops | 1 |
| events | 4 |
| farm_activity | 2051 |
| market_abuse_events | 0 |
| market_admin_decisions | 0 |
| market_ledger | 17 |
| market_listings | 6 |
| market_player_notes | 0 |
| market_rate_limits | 27 |
| market_requests | 17 |
| market_restriction_log | 0 |
| market_restrictions | 0 |
| market_reviews | 1 |
| market_risk_events | 0 |
| mgr_exchange_ton_proof_challenges | 1 |
| mgr_exchange_trial_authorizations | 1 |
| mgr_ledger | 0 |
| mgr_meta | 3 |
| mgr_meta_nano | 1 |
| mgr_ton_proof_challenges | 0 |
| mgr_wallets | 0 |
| mgr_withdrawals | 0 |
| monetag_events | 266 |
| monetag_rewards | 254 |
| monetag_tickets | 256 |
| monthly | 11 |
| payments | 1 |
| players | 13 |
| redemptions | 129 |
| referrals | 7 |
| weekly | 15 |

### Discrepancia de jugadores

La tabla `players` contiene **13 registros**, no 12. Doce fueron creados antes del 9 de diciembre de 2026; el registro número 13 fue creado el **12 de diciembre de 2026 a las 20:20:35 UTC**. Los 13 están sin ban; 11 tienen `last_seen` distinto de cero y 2 lo tienen en cero. No se exponen identificadores ni nombres en este informe.

No es correcto borrar o excluir el registro más reciente automáticamente. Antes de fijar el total definitivo, hay que confirmar si ese registro adicional corresponde a una cuenta de prueba/administración o a un jugador real. Para la migración se conservarán los 13 hasta que exista una decisión documentada.

### Discrepancia MGR

En esta copia:
- `players.mgr_balance`: 0 saldos distintos de cero.
- `players.mgr_balance_nano`: 0 saldos distintos de cero.
- `mgr_ledger`: 0 filas.
- `mgr_wallets`: 0 filas.
- `mgr_withdrawals`: 0 filas.
- `mgr_meta.allocated_total`: 0.
- `mgr_meta_nano.allocated_total`: `"0"`.
- Hay una autorización de prueba Exchange con estado `issued` y una challenge de prueba; no son un saldo ni un asiento MGR.

Por tanto, esta copia **no contiene el saldo MGR personal que el usuario indicó que existe**. Puede tratarse de un saldo de Testnet/otra base o de una copia tomada antes de acreditarlo; no debe inferirse ni reconstruirse. Antes de migrar hay que confirmar que el backup corresponde al servicio/entorno de producción correcto y comparar el estado MGR desde la fuente de verdad correspondiente.

### Consecuencia para la migración

La copia supera las comprobaciones básicas de integridad SQLite, pero todavía no certifica migrabilidad sin pérdida:
1. Resolver la diferencia 12 visuales vs 13 filas, sin borrar datos.
2. Resolver el origen del saldo MGR que no aparece en esta copia.
3. Mapear las 40 tablas reales (incluidas cuatro tablas MGR adicionales a las 36 declaradas directamente en el inicializador principal).
4. Crear y probar importador PostgreSQL con preservación exacta de IDs, tipos, JSON, fechas, importes, estados e historiales; reconciliar referencias manualmente porque no hay FOREIGN KEY declaradas.
5. Ejecutar el ensayo completo sobre una instancia PostgreSQL aislada antes de cualquier corte.

**Estado actualizado: copia íntegra a nivel SQLite; migración productiva aún no autorizada ni lista.** No se modificó el archivo recibido ni la base de Railway.

### Estructuras de datos y detalles de importación

- Los campos JSON de `players` son válidos. `plots` es un array con longitudes históricas 3, 9 y 14; no normalizarlo ni rellenarlo durante la importación. `seeds`, `stakes`, `earned` y `collects` son arrays de 25 elementos; `animals` es un array de 5; `extra` es un objeto.
- También son JSON válidos los 53 `codes.rewards`, los 4 `events.params` y los 17 `market_requests.result`. Los campos `payload` de challenges son texto opaco (no JSON); copiarlos literalmente.
- La tabla interna `sqlite_sequence` conserva secuencias de 8 tablas AUTOINCREMENT: admin_log 121, alerts 1, coops 1, events 4, farm_activity 2051, market_ledger 17, market_reviews 1 y monetag_events 266. El importador debe fijar el valor de cada secuencia al máximo entre el valor guardado y el ID importado.
- `coops.name` tiene `COLLATE NOCASE UNIQUE`. PostgreSQL debe preservar esa unicidad sin depender de la collation por defecto del servidor (por ejemplo, índice único sobre `lower(name)` o una estrategia equivalente probada).
- La ausencia de claves foráneas en SQLite obliga a validar manualmente todas las referencias entre `players`, actividad, mercado, cooperativas, pagos, recompensas, referidos y MGR. No inventar constraints hasta medir los huérfanos existentes.



## Addenda de auditoría y aclaraciones (2026-12-12)

Este addendum prevalece sobre las dudas expresadas en las secciones anteriores.

### Aclaraciones confirmadas por el usuario

- El MGR mencionado está en la **billetera externa** del usuario y corresponde a una prueba de compra. No se esperaba encontrarlo en las tablas de saldo del juego. Los ceros observados en los campos y tablas MGR de esta copia no constituyen una discrepancia con esa prueba externa.
- El registro número 13 corresponde, según el usuario, a **AdsGram**, probablemente a una cuenta técnica de auditoría/verificación de anuncios. Se conserva íntegramente; no se borra ni se excluye. La atribución a AdsGram es información aportada por el usuario y no una clasificación demostrada por una marca técnica inequívoca en la fila. La migración debe conservar todas las filas y sus relaciones independientemente de su clasificación.

### Reconciliación referencial adicional sobre la copia SQLite

Se ejecutaron comprobaciones mediante LEFT JOIN, sin modificar el archivo, contra `players` para las columnas de jugador detectadas en actividad, administración, comunidad, cooperativas, mercado, MGR, Monetag, pagos, redenciones, referidos y rankings. Resultado: **cero referencias huérfanas** en las columnas examinadas.

También se comprobaron las relaciones entre `market_ledger.listing_id`, `market_reviews.listing_id` y `market_risk_events.listing_id` con `market_listings.id`; `coop_members.coop_id` con `coops.id`; `redemptions.code` con `codes.code`; y `community_claims.event_id` con `events.id`. Resultado: **cero referencias huérfanas** en esas relaciones examinadas.

Alcance: se validaron las relaciones plausibles identificadas por nombre y estructura de columnas en la copia recibida. SQLite no declara FOREIGN KEY, por lo que esto no equivale a constraints referenciales formales ni sustituye la repetición de la reconciliación sobre el snapshot definitivo de producción.

### CI y estado del trabajo

- GitHub Actions para HEAD `07387434c10010832f39b8f6a5c88534f6bfdd0e`, run `49036980633`: `completed`, conclusión `success`.
- PR draft #232 permanece abierto y separado de `main`.
- No se ha integrado un runtime PostgreSQL en `main`; el PR de auditoría es documental. El éxito del CI valida las pruebas existentes en esa rama, no una migración PostgreSQL.
- La copia SQLite aportada sigue siendo la única fuente de datos inspeccionada; no se ha obtenido un snapshot vivo verificable directamente del volumen de producción.

### Estado de autorización

**Aprobación para comenzar una prueba controlada: CONDICIONADA; todavía no hay autorización para ejecutar una migración.** La integridad y las relaciones revisadas de la copia son favorables, pero falta construir y probar un migrador PostgreSQL real con destino aislado, y ejecutar importación/reconciliación completa de las 40 tablas. No se ha creado ni aprovisionado una base PostgreSQL, no se ha cambiado Railway y no se ha desplegado nada.

La siguiente puerta de aprobación será un ensayo reproducible sobre una instancia PostgreSQL desechable/aislada, usando una copia de SQLite y verificando: conteos por tabla, IDs y secuencias, tipos y precisión, JSON y texto opaco, unicidad case-insensitive, relaciones, saldos y ledger, idempotencia de reejecución, transacciones y rollback. Solo si todos los controles pasan se emitirá el OK para una prueba controlada de migración con datos copiados de producción. Ese OK no autorizará por sí solo un corte ni una migración en vivo.


### Recuento estático ampliado del runtime `main`

Se volvió a escanear el `server.js` completo de `main` (4.423 líneas; 333.313 caracteres) y se contrastó con `package.json`. Recuento léxico de llamadas:
- `.prepare(`: 320.
- `.exec(`: 121.
- `DatabaseSync` desde `node:sqlite`: presente.
- Dependencia `pg`: ausente.

Apariciones de construcciones SQLite que requieren revisión individual (recuento de texto, no equivalencia a sentencias ejecutadas):
- `INSERT OR IGNORE`: 4.
- `INSERT OR REPLACE`: 2.
- `rowid`: 1.
- `PRAGMA`: 11.
- `COLLATE NOCASE`: 1.
- `AUTOINCREMENT`: 15.
- `BEGIN IMMEDIATE`: 26.
- `IS ?`: 1.

El inicializador contiene 36 `CREATE TABLE` y 21 `CREATE INDEX` explícitos. El script `npm test` invoca 46 comandos Node (incluye una comprobación frontend repetida). El CI del commit de documentación `c3cabfcacc05189b5e2a19384992a12dc8020a37`, run `49037625161`, terminó `completed / success`.

Estos recuentos confirman que la migración del runtime no es un cambio de driver: exige portar y probar el acceso SQL, las transacciones explícitas y las 320/121 llamadas de base de datos, además de las migraciones implícitas al iniciar. El CI actual no valida esa conversión porque el código de runtime no fue modificado en esta rama.


### Auditoría de tipos dinámicos, claves y unicidad en la copia

Se inspeccionaron las clases de almacenamiento SQLite (`typeof`) de todas las columnas de las 40 tablas:
- **Cero anomalías de clase de almacenamiento** frente a la afinidad declarada en las columnas tipadas (en las filas existentes).
- El mayor entero absoluto observado fue `1797373801338`, dentro del rango entero de 64 bits; los IDs y timestamps deben importarse como BIGINT/entero de 64 bits, sin convertirlos a Number en JavaScript si el valor pudiera perder precisión.
- **Cero claves primarias nulas o duplicadas** en las tablas con clave primaria declarada.
- **Cero colisiones** en `lower(coops.name)` en la copia; aun así, el destino debe imponer y probar unicidad case-insensitive.
- Se relevaron los ocho valores de `sqlite_sequence` indicados en la sección anterior; deben restaurarse al mayor valor entre secuencia original e ID máximo importado.

Estas comprobaciones describen la copia recibida, no garantizan que el snapshot final de producción tenga exactamente los mismos valores.


### Addenda de infraestructura PostgreSQL (2026-12-12, verificación posterior)

La autorización del usuario permitió aprovisionar PostgreSQL para el entorno `production` de Mini Granja en Railway. El servicio creado quedó desplegado y verificado:

- Servicio `Postgres`, PostgreSQL 18 (server_version_num 180007), topología standalone, región IAD.
- Deployment `9cd8ae0f-ef29-49bd-a855-6f19bbd7e16b`: `SUCCESS`; servicio `Online`, 1/1 réplicas activas.
- Volumen persistente de 500 MB en `/var/lib/postgresql/data`; uso observado aproximado 83,6 MB.
- La auditoría confirma que la base está vacía: 0 tablas de usuario, 0 bytes de tablas e índices de usuario; los ~7,9 MB corresponden a estructura del sistema y WAL.
- Una conexión breve de auditoría, sin consultas bloqueadas, deadlocks, transacciones idle-in-transaction ni errores de checksum.
- PITR está desactivado y no hay horarios de backup configurados. No se ha activado PITR ni PgBouncer.
- No se creó proxy TCP público ni se expusieron credenciales.

La aplicación `Granja-server` continúa en su deployment existente `6c1374e9-71ba-4811-8a81-a2a4a6f7b20b`, `SUCCESS`, 1/1 réplicas online. Su configuración no tiene cambios staged y no se añadieron variables PostgreSQL a la aplicación. Los nombres de variables inspeccionados no incluyen `DATABASE_URL`. No se conectó la aplicación a esta base, no se modificó SQLite y no se ejecutó importación.

La auditoría de la instancia vacía encontró:
- Advertencia: `pg_stat_statements` no está instalado; por ahora no hay estadísticas de tiempos por sentencia. Es una mejora de observabilidad para una fase posterior, no un impedimento para importar.
- `work_mem=4MB` y `random_page_cost=4` son valores por defecto. No se cambiaron parámetros del servidor ni se realizaron ajustes fuera del ámbito de soporte de Railway.
- 100 conexiones máximas configuradas; 1 conexión observada durante la auditoría.

**Estado actualizado:** PostgreSQL de producción está creado y online, pero permanece vacío y desconectado de la aplicación. La auditoría de la copia SQLite sigue siendo favorable en sus controles ejecutados; todavía falta construir el importador, probarlo en un destino aislado y reconciliar el snapshot definitivo. No hay autorización para corte ni migración live.


### Importador de ensayo y pruebas PostgreSQL 18 (2026-12-12)

Se añadió `scripts/sqlite-to-postgres-rehearsal.mjs`, aislado del runtime (`server.js` no lo importa ni lo ejecuta). El importador ofrece:
- `--plan`: abre el snapshot en modo de solo lectura, calcula SHA-256, inventario de tablas/filas/secuencias y muestra DDL traducido; no necesita conexión PostgreSQL.
- `--apply --confirm-empty-target`: exige `DATABASE_URL`, rechaza un esquema `public` que ya tenga tablas y ejecuta creación de esquema, importación, índices, secuencias y reconciliación dentro de una única transacción. Ante un error revierte la transacción.
- Importa en lotes; lee enteros SQLite como BigInt; convierte INTEGER a BIGINT, REAL a DOUBLE PRECISION y BLOB a BYTEA; mantiene TEXT sin parsear ni reserializar.
- Convierte todas las PK INTEGER a identity `GENERATED BY DEFAULT`, preservando la posibilidad de generar rowid cuando el INSERT omite el ID. Restaura las secuencias al máximo entre el ID importado y `sqlite_sequence`.
- Preserva PK, UNIQUE, CHECK e índices explícitos; no inventa FOREIGN KEY.
- Para `coops.name`, reemplaza `COLLATE NOCASE UNIQUE` por índice único sobre `lower(name COLLATE "C")`. Esto replica el plegado ASCII de SQLite NOCASE y no pliega letras acentuadas/no ASCII.
- Los hashes de reconciliación son independientes del orden de filas y de la collation de la base destino.

#### Ensayos automatizados

El CI de la rama de trabajo ejecutó PostgreSQL 18.7 efímero (GitHub Actions; no Railway):
- Prueba pequeña: importación, igualdad de contenido, BIGINT por encima de `Number.MAX_SAFE_INTEGER`, IDs generados, secuencias, unicidad case-insensitive, rechazo de segunda importación en destino no vacío: **SUCCESS**.
- Prueba de esquema completo: las 40 definiciones de tabla y los 21 índices explícitos extraídos del esquema de la copia auditada, más el índice único case-insensitive; se importaron 41 filas sintéticas con tipos y restricciones representativos. Verificó conteos, hashes, secuencias, constraints y el comportamiento ASCII/no ASCII de NOCASE: **SUCCESS**.
- Prueba de planificación read-only: **SUCCESS**.
- El workflow de tests general se encontraba ejecutándose al redactar esta addenda; su conclusión debe verificarse por separado.
- PR draft de trabajo: #239 (`work/postgresql-importer-rehearsal-v7`). No fusionado.

#### Comprobaciones adicionales del snapshot recibido

Sobre el archivo SHA-256 `878c087fd7b60e521a9c17c82af879810d016eb832487acd0edb0ad0ba263919`:
- 40 tablas, 3.958 filas, 21 índices explícitos, 0 triggers y 0 vistas.
- Se recorrieron los valores no nulos de las columnas con afinidad TEXT: **cero NULs y cero secuencias UTF-8 inválidas** en la copia.
- Esto reduce un riesgo de incompatibilidad con PostgreSQL TEXT, pero solo certifica esa copia, no un snapshot futuro.

#### Compatibilidad pendiente en el runtime

El importador no es todavía una migración del juego. El runtime `main` sigue usando `node:sqlite` y acceso síncrono:
- 320 llamadas léxicas a `.prepare(` y 121 a `.exec(`; `pg` no estaba integrado en `server.js`.
- 26 transacciones `BEGIN IMMEDIATE`, 4 `INSERT OR IGNORE`, 2 `INSERT OR REPLACE`, 11 `PRAGMA`, 15 declaraciones `AUTOINCREMENT`, una comparación `IS ?`, seis usos de `lastInsertRowid` y un uso explícito de `rowid` (paginación de códigos).
- Cada llamada de base de datos y su cadena de llamadas deben migrarse a async/await y pool PostgreSQL; no basta con cambiar el driver. Las transacciones necesitan bloqueo/aislamiento equivalentes, y los side effects de Telegram/TON/Ads no deben quedar dentro de transacciones reintentables.
- `coops` tiene una consulta de nombre `WHERE name=?` en el runtime (línea 1765 del snapshot main); en PostgreSQL debe usar la misma normalización ASCII que el índice, o una cooperativa existente con mayúsculas distintas no será encontrada antes del INSERT.
- `lastInsertRowid` debe migrarse a `INSERT ... RETURNING id`; el uso de `rowid` en la lista de códigos requiere conservar un ordinal de legado o definir y aprobar un orden nuevo determinista.
- `INSERT OR REPLACE` requiere revisar semántica y convertirse a UPSERT explícito; no sustituirlo mecánicamente.
- Deben probarse idempotencia, aislamiento de concurrencia, jobs/timers y operaciones multiinstancia antes de aumentar réplicas.

**Estado y decisión:** el importador y el esquema completo superaron ensayos con datos sintéticos en PostgreSQL 18.7. Aún no se ha ejecutado el importador con las 3.958 filas reales del snapshot en PostgreSQL, no se ha obtenido un snapshot vivo actual del volumen de producción, no se ha portado el runtime, y no se han activado backups/PITR en el PostgreSQL Railway. Por tanto, esto es un avance técnico sustancial, pero **NO es todavía un OK para cambiar la base de datos**. No modificar producción ni fusionar el PR hasta superar los siguientes gates: importación de snapshot real en destino aislado; reconciliación de cada fila y secuencia; pruebas completas del runtime portado; ensayo de rollback/repetición; backup verificable y procedimiento de cutover/rollback con ventana y criterios de abortar.


### Auditoría de concurrencia: reemplazo de BEGIN IMMEDIATE

Se revisaron los 26 bloques `BEGIN IMMEDIATE` del runtime main. SQLite serializa escritores a nivel de base; PostgreSQL permitirá concurrencia real, por lo que cambiar solo la sintaxis de BEGIN dejaría carreras. La migración de runtime debe implementar, como mínimo:

| Área | Riesgo actual al pasar a PostgreSQL | Control requerido |
|---|---|---|
| Acción de granja (`act`) | Dos acciones simultáneas del mismo jugador pueden leer el mismo saldo/parcelas y sobrescribirse | Transacción por acción + `SELECT players ... FOR UPDATE` del jugador antes de calcular/acreditar |
| Stars/pagos (`payments.charge_id`) | El patrón SELECT y luego INSERT puede acreditar dos veces bajo concurrencia | INSERT idempotente con UNIQUE + `ON CONFLICT DO NOTHING RETURNING`; acreditar solo si se insertó |
| Mercado publicar/comprar/cancelar | Dos compradores pueden reservar el mismo stock; cancelación y expiración pueden competir | Bloquear listing con `FOR UPDATE`, validar y actualizar stock dentro de la misma transacción; bloquear players por ID en orden determinista |
| Mercado requestId | Reintentos simultáneos pueden ejecutar dos veces antes de guardar el resultado | Reclamar requestId con INSERT único antes del efecto y guardar respuesta en la misma transacción |
| Cooperativas / ayuda | Acciones simultáneas sobre dos jugadores pueden pisar estado o provocar deadlocks | Bloquear ambos players ordenados por ID; bloquear la membresía/cooperativa pertinente |
| Avisos y expiración | Dos instancias podrían procesar el mismo jugador/listing | `FOR UPDATE SKIP LOCKED`, leases o claim atómico con estado/worker |
| Rate limits | Dos requests pueden leer el mismo contador y superar el límite | UPSERT atómico por (player_id,bucket) y update condicionado |
| Retiros MGR | Dos solicitudes pueden descontar simultáneamente un mismo saldo; rechazo y pago pueden competir | Bloqueo del player/withdrawal, transición condicional de estado y ledger en la misma transacción |

Los side effects externos (Telegram, TON, AdsGram/Monetag) deben ejecutarse fuera de una transacción que pueda reintentarse. Para procesos que necesitan una llamada externa y luego confirmar el resultado, usar estados intermedios idempotentes/outbox, no mantener locks de DB durante la red.

#### Diferencias de SQL localizadas que requieren portado

- `pagoUnico`, `acreditarPago`, y demás rutas de pago usan SELECT previo + INSERT; el índice UNIQUE por sí solo no evita la doble acreditación sin un insert atómico.
- `lastInsertRowid` aparece seis veces; reemplazar por `RETURNING id` y mantener BIGINT como string/BigInt hasta la frontera segura.
- La consulta de códigos usa `ORDER BY created DESC, rowid DESC`; conservar el rowid histórico en una columna explícita o aceptar y documentar un nuevo desempate.
- `alerts.player_id IS ?` usa semántica de igualdad compatible con NULL; en PostgreSQL se debe usar `IS NOT DISTINCT FROM`.
- Las dos operaciones `INSERT OR REPLACE` deben convertirse a UPSERT con actualización explícita de columnas; no equivalen a un REPLACE genérico.
- La consulta de cooperativas por nombre debe aplicar `lower(name COLLATE "C") = lower($1 COLLATE "C")` para mantener el mismo comportamiento que el índice único.

Esta lista cubre los 26 bloques transaccionales encontrados por búsqueda estática y las construcciones SQLite específicas enumeradas en la sección anterior. No sustituye pruebas de carrera bajo carga ni una revisión del call graph async/await.


### Resultado final de CI y verificación de producción (2026-12-12)

En el HEAD de ensayo `d75d9c79f874d1d81729839a6bc66354a782782b`:
- Workflow `PostgreSQL migration rehearsal`, run `49040064063`: **completed / success**. Incluye PostgreSQL 18 efímero, plan read-only, importación pequeña y esquema completo 40 tablas / 21 índices.
- Workflow general `Tests`, run `49040064071`: **completed / success**. La batería completa existente más el nuevo test de planificación pasó.
- Workflow `MGR Exchange checks`, run `49040064061`: **completed / success**.
- PR #240 está abierto como draft y no fusionado. La documentación de auditoría y concurrencia está en la misma rama.

Nueva comprobación de Railway production:
- `Postgres` sigue Online, deployment SUCCESS, 1/1 réplicas.
- La base sigue vacía: cero tablas de usuario, cero bytes de tablas e índices; no se ha importado ninguna fila.
- PITR desactivado y sin horarios de backup.
- `Granja-server` y `Granja-MGR-Testnet` siguen Online, 1/1 réplicas, sin despliegues fallidos ni cambios staged.
- `Granja-server` sigue en el deployment de main existente; no tiene `DATABASE_URL` ni otra variable de conexión PostgreSQL. No se cambió su configuración ni su volumen SQLite.

**Resultado:** la batería del proyecto y los ensayos automatizados de importación/esquema están aprobados. La prueba de esquema completo usa filas sintéticas y no contiene los datos reales de los jugadores. La importación real del snapshot de 3.958 filas en un PostgreSQL aislado, el portado async del runtime y el ensayo de concurrencia/rollback de la aplicación siguen siendo gates obligatorios. No se recomienda cambiar la base aún.


### Preservación explícita del rowid de códigos

El importador ahora conserva también el rowid oculto de SQLite que usa el panel de códigos para desempatar `created DESC, rowid DESC`. En PostgreSQL se materializa como `codes.sqlite_rowid` identity; el importador carga el valor original y restaura su secuencia. El portado del runtime debe cambiar esa consulta a `ORDER BY created DESC, sqlite_rowid DESC`. La prueba de esquema completo comprueba que el valor histórico sobrevive y que la secuencia continúa.


### CI final del ensayo con rowid legado

En el HEAD de código `32d6ab26a13484e4f7286be0b98812a981cf98a3`:
- PostgreSQL migration rehearsal run `49040237772`: **completed / success**.
- Tests run `49040237752`: **completed / success**.
- El ensayo de 40 tablas verifica ahora `codes.sqlite_rowid` y la continuidad de su identity, además de los demás controles descritos.
- PR draft #241 permanece sin fusionar.

#### Protección de la base Railway antes de datos reales

La lectura actual de Railway confirma que el servicio Postgres no tiene backups de volumen ni schedules configurados y que PITR está desactivado. No se activaron porque su disponibilidad/coste depende del plan y no quiero generar un cargo o alterar el servicio sin una decisión informada. Antes de importar un snapshot real debe existir una copia recuperable comprobada del destino y una estrategia de rollback independiente; el backup SQLite/R2 de origen debe conservarse intacto.
