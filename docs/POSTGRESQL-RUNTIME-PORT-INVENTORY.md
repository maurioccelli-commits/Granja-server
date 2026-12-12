# Inventario de portado del runtime SQLite → PostgreSQL

Fecha: 2026-12-12  
Base congelada: `main` en `d4b79ee4405a1256814a8ce82c7d7d131f30e736`  
Archivo `server.js` auditado: blob `1c9295622bde750152be7d79a0498c6fbefd4c7d`  
Rama de trabajo: `work/postgresql-runtime-port-v1`

## Alcance y seguridad

Auditoría estática del `server.js` completo de `main` (4.423 líneas) y `package.json`. No se conectó la aplicación a PostgreSQL, no se leyó ni modificó la SQLite viva de Railway, no se desplegó y no se importaron datos reales. Este documento no autoriza un corte.

## Inventario confirmado

- Runtime usa `DatabaseSync` de `node:sqlite`; `pg` no figura en las dependencias runtime de `main`.
- Recuento léxico global previo: 320 llamadas `.prepare(` y 121 `.exec(`.
- En el escaneo de llamadas directas `db.prepare/exec`: 310 `prepare` y 99 `exec`. La diferencia se debe a llamadas preparadas/ejecutadas a través de otros identificadores y expresiones; no debe tratarse el recuento directo como inventario completo.
- 26 bloques `BEGIN IMMEDIATE` con `COMMIT/ROLLBACK`.
- Construcciones SQLite detectadas: `INSERT OR IGNORE` (4), `INSERT OR REPLACE` (2), `rowid` (incluye orden de códigos), `PRAGMA` (11), `COLLATE NOCASE` (1), `AUTOINCREMENT` (15), `IS ?` (1), `lastInsertRowid` (6).
- `openDb()` tiene efectos de escritura al arrancar: crea/actualiza esquema, añade columnas y transforma jugadores legacy; también recalcula staking cuando falta la marca `mgr_meta.staking_semillas`. En PostgreSQL esto debe convertirse en migraciones versionadas, no ejecutarse implícitamente al iniciar cada réplica.

## Transacciones que requieren portado explícito

| Línea main | Área / función | Riesgo y requisito PostgreSQL |
|---:|---|---|
| 817 | `pagoUnico` / pagos Stars | La comprobación SELECT→INSERT puede duplicar crédito concurrente. Reclamar `charge_id` con UNIQUE + `INSERT ... ON CONFLICT DO NOTHING RETURNING`; acreditar solo si insertó. |
| 1146 | `act` | Operación central de juego. Bloqueo de fila `players` por ID con `SELECT ... FOR UPDATE`; todas las lecturas/escrituras del jugador dentro de la misma transacción. |
| 1233 | `mercadoEstado` | Expiración y devolución de ofertas. Claim atómico de listings vencidos con `FOR UPDATE SKIP LOCKED` o transición condicional; ledger y devolución en la misma transacción. |
| 1260 | `mercadoPublicar` | Reclamar `request_id` mediante UNIQUE antes del efecto; validar inventario y crear listing/decremento de stock atómicamente. |
| 1294 | `mercadoComprar` | Bloquear listing y jugadores comprador/vendedor en orden determinista; actualizar stock condicionalmente; ledger, inventarios y request idempotente en una sola transacción. |
| 1328 | `mercadoCancelar` | Bloquear listing y vendedor; devolución y cambio de estado con condición `status='active'`. |
| 1347 | `mercadoCalificar` | UNIQUE de review y request idempotente; conservar atomicidad de compra/reseña. |
| 1571 | `acreditarGranjero` | Pago idempotente y actualización del estado del jugador en la misma transacción. |
| 1595 | `acreditarAgua` | Igual: claim único de pago antes de acreditar. |
| 1614 | `acreditarRiego` | Igual: claim único de pago y actualización del jugador. |
| 1668 | `avisosPendientes` | Claim/lease durable del aviso; evitar doble envío entre réplicas y no marcarlo enviado antes de tener política de reintento/outbox. |
| 1788 | `coopVisita` | Bloquear helper y owner por ID ascendente; evitar deadlocks y dobles ayudas. |
| 1832 | ayuda cooperativa | Bloqueo de ambos jugadores ordenado; registrar ayuda y cambios en la misma transacción. |
| 2243 | `acelerar` | Reclamar charge ID de forma única antes de aplicar el acelerador. |
| 2317 | `acreditarRiegoAnimal` | Reclamar charge ID y actualizar estado del animal atómicamente. |
| 2354 | `acreditarRemedio` | Reclamar charge ID y acreditar remedios en una transacción. |
| 2399 | `acreditarAnimal` | Reclamar charge ID y acreditar animales atómicamente. |
| 2413 | `acreditarPago` | Reclamar charge ID y actualizar semillas/jugador atómicamente. |
| 2475 | rate limiter | Reemplazar read-modify-write por UPSERT atómico o fila bloqueada; el contador debe ser consistente entre réplicas. |
| 2657 | nota administrativa de mercado | Insertar nota y audit log atómicamente; usar `RETURNING id`. |
| 2675 | decisión administrativa de mercado | Decisión y audit log atómicos; usar `RETURNING id`. |
| 2754 | restricción de mercado | UPSERT de restricción y log en la misma transacción. |
| 2770 | levantar restricción | Transición condicional y log atómicos; no leer estado fuera del lock. |
| 2860 | revisión de riesgo | Bloquear evento, transición y audit log atómicos. |
| 3408 | solicitud de retiro MGR | Bloquear jugador y wallet aprobada; comprobar saldo y reservarlo con actualización condicional; insertar retiro y ledger en la misma transacción. |
| 4273 | rechazo de retiro MGR | Transición `pending → rejected` condicional; reembolso y asiento ledger solo si la transición tuvo éxito. |

## Reglas de conversión SQL

1. No sustituir el driver sin convertir toda frontera síncrona a asíncrona. Propagar `await` desde repositorios hasta handlers, callbacks, jobs y tests.
2. Cada operación transaccional debe adquirir un client del pool, ejecutar BEGIN/COMMIT/ROLLBACK en ese mismo client y liberarlo en `finally`.
3. `lastInsertRowid` → `INSERT ... RETURNING id`; no inferir IDs con MAX().
4. `rowid` de `codes` → columna explícita `sqlite_rowid` preservada por importador y consulta ordenada por esa columna.
5. `IS ?` → `IS NOT DISTINCT FROM $1`.
6. `INSERT OR IGNORE` → `ON CONFLICT (...) DO NOTHING`, especificando conflicto y resultado esperado.
7. `INSERT OR REPLACE` requiere decidir semántica exacta; no traducirlo automáticamente a UPSERT porque SQLite REPLACE puede borrar/reinsertar y disparar efectos distintos.
8. `COLLATE NOCASE` en cooperativas → comparación/índice probado equivalente a NOCASE ASCII, sin collation implícita del host.
9. `PRAGMA user_version` y `sqlite_master` → tabla explícita de schema migrations / catálogo PostgreSQL; no emular PRAGMA.
10. `AUTOINCREMENT` → identity y secuencia restaurada al máximo entre secuencia histórica e ID importado.
11. Los parámetros `?` deben convertirse a placeholders PostgreSQL `$1...` de forma consciente; no reemplazo textual ingenuo (consultas dinámicas, strings y SQL multilínea).
12. No usar `Number` para IDs/contadores/valores MGR que puedan exceder `Number.MAX_SAFE_INTEGER`; normalizar BIGINT como string o BigInt en límites bien definidos.

## Concurrencia, side effects y escalado

- Las transacciones SQLite serializaban escritores a nivel base; PostgreSQL exige locks por fila, condiciones atómicas, orden determinista y manejo de deadlocks/reintentos.
- Efectos externos Telegram, TON, AdsGram y Monetag no deben ocurrir dentro de transacciones que puedan reintentarse. Usar outbox durable, claves idempotentes y estados de entrega.
- Timers, tareas periódicas, mantenimiento, avisos y expiración de mercado deben coordinarse con leases/fencing y deduplicación en DB; una bandera en memoria no coordina réplicas.
- No habilitar múltiples réplicas hasta completar esta capa. Las cachés en memoria no pueden ser fuente de verdad ni mantener contadores económicos.

## Gates de aceptación antes de migración

- [ ] Runtime PostgreSQL completo en rama aislada; SQLite sigue como opción de rollback.
- [ ] Tests de repositorios y handlers con PostgreSQL real temporal.
- [ ] Regresión de todas las funciones de juego, administración, comunidad, pagos, Ads, mercado, cooperativas y MGR.
- [ ] Pruebas concurrentes: doble webhook Stars, doble requestId, compra simultánea de última unidad, ayuda mutua, rate limit, doble retiro/rechazo y doble job.
- [ ] Pruebas de fallos en cada punto transaccional y rollback atómico.
- [ ] Outbox/leases probados con más de una instancia simulada.
- [ ] Ensayo de importación con snapshot SQLite reciente en PostgreSQL desechable: hashes por tabla, conteos, PK, secuencias, JSON, referencias, importes y estados idénticos.
- [ ] Backup/restore de PostgreSQL demostrado y rollback ensayado; SQLite/R2 original intactos.
- [ ] Ensayo de corte en Railway aislado y observabilidad suficiente.
- [ ] Revisión final sin errores críticos/altos y autorización expresa para ventana de producción.

## Estado

**NO LISTO PARA MIGRAR.** Esta rama solo contiene el inventario y plan de portado. No modifica `main`, no modifica Railway y no cambia la fuente de datos. El importador de ensayo del PR #241 es independiente y continúa sin fusionarse. No se debe conectar la aplicación a PostgreSQL hasta completar los gates anteriores.


## Auditoría de reutilización del piloto PostgreSQL de Testnet (#231)

Se inspeccionó el PR #231 (`work/postgresql-scalability` → `test/railway-consumo-testnet`). Contiene piezas útiles (pool PostgreSQL, codec, repositorio/servicio de jugador, migrador, outbox/worker, idempotencia y pruebas concurrentes), pero **no es una base directamente integrable en `main`**:

- El PR apunta a la rama Testnet, no a `main`, y cambia 119 archivos, incluido `server.js`; no fusionarlo como bloque en producción.
- Su documentación de inventario describe un esquema de 37 tablas/257 columnas después de backfills y módulos auxiliares propios. El snapshot real auditado para el `main` de producción contiene 40 tablas/3.958 filas. Se necesita reconciliar la diferencia tabla por tabla y columna por columna, no asumir que el DDL del piloto es el esquema productivo.
- `src/db/postgres-player-repository.js` y `src/db/player-state-codec.js` de ese piloto no incluyen `players.mgr_balance_nano` en su lista/codificación de campos. La copia directa omitiría un campo económico presente en el esquema actual. Tampoco debe considerarse suficiente conservar solo `mgr_balance` REAL.
- El piloto añade dominios y tablas de reservas/subpresupuestos MGR, comisiones TON, reembolsos/compensaciones y workers que deben contrastarse con los módulos realmente presentes en `main`; no se importarán tablas de una rama ajena ni se asumirán equivalentes.
- El piloto usa una versión de esquema de prueba diferente y su CLI de migración requiere revisar sus precondiciones/etiquetas antes de cualquier uso. No se ejecutó su CLI contra el archivo SQLite real ni contra Railway.

### Componentes que sí pueden servir como referencia

- El patrón `Pool` + `withTransaction(client)` de `src/db/postgres.js` es válido como frontera de conexión si se revisan límites globales de conexiones y cierre limpio.
- El codec de jugador es una referencia de compatibilidad, pero debe ampliarse para preservar `mgr_balance_nano` y cualquier columna productiva adicional, sin normalizar arrays históricos ni alterar procedencia de semillas.
- El patrón de repositorios por agregado, outbox y leases es reutilizable conceptualmente, siempre que se adapte al esquema y a las rutas de `main`.
- Las pruebas sintéticas de concurrencia sirven como prueba de componentes, no como evidencia de que las rutas completas del juego estén preparadas para varias instancias.

### Evidencia y límites del piloto

El documento de resultados del PR #231 informa pruebas en PostgreSQL 16 efímero (no Railway): integridad transaccional, idempotencia, cola durable y escenarios sintéticos de 100 a 2.000 solicitudes. El propio informe aclara que no demuestra escalabilidad de las rutas HTTP reales, del runtime del juego ni de servicios externos. La cola garantiza entrega al menos una vez, no exactamente una vez para efectos externos.

**Decisión:** no fusionar PR #231 en `main`, no fusionar PR #241, y no conectar módulos de ninguno de los dos hasta adaptar esquema, codec, SQL y runtime a la base congelada de producción y ejecutar regresión completa.


## Revalidación del snapshot SQLite auditado

Snapshot local disponible: `mini-granja-backup-20261212T215921Z-b495fa506e26.sqlite`.

- SHA-256: `878c087fd7b60e521a9c17c82af879810d016eb832487acd0edb0ad0ba263919`.
- Reejecutado con el mismo runtime Node `node:sqlite` que usa el importador: `integrity_check=ok`, `quick_check=ok`.
- 40 tablas, 255 columnas, 21 índices explícitos y 3.958 filas.
- 0 vistas, 0 triggers, 0 tablas virtuales, 0 relaciones FOREIGN KEY declaradas.
- 0 columnas con valores TEXT que contengan byte NUL.
- Tipos declarados: 148 INTEGER, 95 TEXT, 12 REAL; 0 tipos no contemplados por el traductor de este snapshot.
- 31 columnas PK INTEGER; 15 tablas AUTOINCREMENT.
- Se mantienen los ocho high-water marks de `sqlite_sequence`; importador ahora también tolera fuentes sin `sqlite_sequence`.
- Las 255 columnas se recorrieron para preflight NUL con `typeof(...)=text` e `instr(CAST(... AS BLOB), X'00')`.

El CI del PR #242 ahora cubre adicionalmente BLOB → BYTEA, rechazo explícito de texto NUL, fuente sin `sqlite_sequence`, protección por defecto contra destinos remotos y rollback tras insertar filas cuando falla el índice case-insensitive de cooperativas. Esto sigue siendo CI sintético: el snapshot real no se ha importado en PostgreSQL.

## Estado actualizado de infraestructura

La base Railway `Postgres` está Online (PostgreSQL 18.7, standalone, 1 réplica). Lectura de estado: 0 tablas de usuario, 0 bytes en tablas e índices; el espacio reportado corresponde a catálogos/sistema y WAL. No tiene backups programados y PITR está desactivado. Los servicios `Granja-server` (main) y `Granja-MGR-Testnet` continúan Online, cada uno con 1 réplica.

No se ha creado un segundo PostgreSQL aislado para importar este snapshot porque implicaría otro recurso/posible coste; tampoco se utilizó la base de producción como entorno de prueba. El ensayo de importación real sigue bloqueado hasta disponer de un PostgreSQL desechable/aislado y una copia de producción reciente. Antes de migrar se debe configurar y demostrar backup/restore, sin asumir que PITR está disponible sin coste.
