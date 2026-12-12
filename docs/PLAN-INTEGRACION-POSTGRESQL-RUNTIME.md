# Plan de integración real de PostgreSQL en el runtime

Estado: auditoría estática de `work/postgresql-scalability`. No habilita despliegues ni cambios en producción.

## Conclusión ejecutiva

La conexión PostgreSQL existente (`src/db/postgres.js`) es un adaptador asíncrono aislado; no es un reemplazo compatible con el contrato que hoy consume el juego. La aplicación principal está construida alrededor de `node:sqlite` y `DatabaseSync`. No debe intentarse una sustitución superficial ni un proxy que oculte la asincronía.

La siguiente fase correcta es una migración incremental del contrato de persistencia y de los límites transaccionales, manteniendo el runtime actual sin cambios hasta que exista un primer vertical funcional completo en un entorno aislado.

## Evidencia observada

En `server.js` de la rama auditada:

- Se importa `DatabaseSync` desde `node:sqlite`.
- `openDb()` crea el esquema SQLite, ejecuta migraciones de datos al iniciar y devuelve la conexión síncrona.
- `createGame(db)` usa el contrato síncrono de SQLite directamente: lecturas `.prepare(...).get()/all()`, escrituras `.run()` y bloques `db.exec("BEGIN IMMEDIATE"/"COMMIT"/"ROLLBACK")`.
- Recuento estático del archivo: 268 llamadas `db.prepare(...)`, 114 llamadas `db.exec(...)`, 29 referencias literales a `BEGIN IMMEDIATE` y 108 llamadas a métodos `game.*` en el servidor. Son recuentos de texto, no una clasificación semántica ni una prueba de ejecución.
- El callback HTTP ya es `async`, pero el archivo contiene 97 métodos `game.*` distintos y ninguna llamada `await game.*`; el motor del juego y sus operaciones de base de datos siguen siendo síncronos. La conversión debe propagarse por todas las rutas, webhooks, tareas y administradores que los invocan.
- `get()`, `ensure()`, `put()` y `act()` forman un núcleo acoplado: cargan/deserializan jugador, garantizan su existencia, persisten inventario/progreso y ejecutan una acción económica dentro de una transacción.
- `prepararSolicitud()` puede crear jugadores o actualizar su nombre; no es una lectura pura.
- `estado()` llama a `act()` y liquida progreso. `proyectarEstado()` es una proyección separada, pero no sustituye todas las rutas ni todas las lecturas con efectos.
- `openDb()` mezcla creación de esquema, migraciones estructurales y migraciones de datos. Ese trabajo debe salir del arranque HTTP y pasar a migraciones explícitas, versionadas y verificables.

## Decisión técnica

No crear una interfaz falsa que exponga `prepare().get()/run()` síncronos sobre PostgreSQL. El driver `pg` devuelve promesas; bloquear el event loop, hacer consultas sincrónicas por debajo o mantener SQLite como autoridad paralela sería una regresión de disponibilidad y consistencia.

Tampoco activar doble escritura SQLite/PostgreSQL. Durante cada fase debe existir una única autoridad para las entidades migradas y una frontera de corte inequívoca.

## Secuencia de implementación

### 0. Congelar y clasificar el contrato actual

1. Mantener `main`, producción Railway, servicio Testnet desplegado y sus volúmenes intactos.
2. Inventariar cada consulta por dominio y efecto: lectura pura, lectura con liquidación, escritura, operación económica, tarea automática, administración y efectos externos.
3. Marcar todas las transacciones actuales y sus invariantes; especialmente saldo/inventario, mercado, pagos Stars, MGR, retiros, recompensas y procedencia de semillas.
4. Separar SQL de las funciones de negocio antes de cambiar el driver.

### 1. Extraer repositorios asíncronos por agregado

Crear repositorios con operaciones de dominio, no un clon genérico de SQLite:

- jugadores y estado serializado;
- inventario/procedencia y liquidación offline;
- mercado y libro contable;
- pagos/reembolsos y recompensas;
- MGR, reservas, wallets y retiros;
- cooperativas, ranking, eventos y administración.

Cada operación que modifica varios registros debe aceptar una transacción PostgreSQL explícita (cliente transaccional) y no adquirir conexiones independientes en mitad de una operación.

### 2. Convertir el núcleo de juego a async

1. Introducir un contrato asíncrono de repositorios y convertir primero `get/ensure/put/act` en un vertical aislado.
2. Mantener el cálculo puro (proyecciones, fórmulas, reglas, serialización) independiente del driver.
3. Convertir a `async` los métodos públicos que dependen de persistencia y propagar `await` por todos sus llamadores HTTP, webhook, admin y workers.
4. Evitar transacciones que abarquen llamadas de red. Telegram, TON, R2 y proveedores externos deben coordinarse mediante outbox/estados idempotentes, no dentro de una transacción SQL abierta.

### 3. Primer vertical funcional, pequeño y de extremo a extremo

Elegir un flujo de jugador de bajo riesgo pero representativo: crear/cargar jugador, lectura de proyección, una acción no económica, persistencia, reinicio del proceso y relectura. Ejecutar la lógica real de `createGame` sobre PostgreSQL, no solo pruebas del esquema o del repositorio.

Después añadir, por orden, liquidación offline, siembra/cosecha, inventario/procedencia, mercado y finalmente flujos de pago/MGR. Ningún flujo económico se considera migrado hasta probar concurrencia, idempotencia, rollback y reconciliación.

### 4. Migración y corte

- Exportación SQLite de solo lectura y snapshot verificado.
- Migración repetible hacia una base PostgreSQL vacía o identificada inequívocamente.
- Comparación de conteos, claves, inventarios, saldos, libro contable, referencias y hashes canónicos por jugador.
- Ensayo de interrupción y reanudación; comprobar que la fuente SQLite no cambia.
- Ventana de corte con escrituras detenidas, snapshot final, migración delta/final, validación y cambio de conexión.
- Rollback solo antes de aceptar escrituras nuevas en PostgreSQL. Una vez aceptadas, no volver a SQLite sin reconciliación inversa explícita.

## Criterios de aceptación antes de cualquier despliegue

- El servidor real de test utiliza PostgreSQL como única fuente de verdad para los dominios declarados.
- Pruebas HTTP reales ejercitan rutas representativas y las operaciones de `createGame` sobre PostgreSQL.
- Dos o más instancias pueden ejecutar acciones concurrentes sin duplicar recompensas, perder inventario ni sobrescribir progreso.
- Las liquidaciones offline son deterministas e idempotentes ante reintentos y reinicios.
- Pagos, retiros y operaciones MGR conservan invariantes contables y auditoría.
- No hay timers de negocio duplicados por instancia; workers coordinados por leases/fencing y efectos externos protegidos por outbox/idempotencia.
- Se han ensayado fallos de PostgreSQL, pérdida de conexión, rollback, migración interrumpida y recuperación.
- La restauración desde backup se prueba en una base separada.

## Límites de esta fase

Este documento no modifica el runtime ni los datos. No se ha conectado el juego a PostgreSQL real, no se ha migrado ninguna base de jugadores, no se ha desplegado la rama en Railway y no se ha tocado producción. El piloto CI existente demuestra componentes aislados, no la ejecución integral del juego sobre PostgreSQL.
