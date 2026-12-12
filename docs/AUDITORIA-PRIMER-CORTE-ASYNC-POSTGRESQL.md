# Auditoría del primer corte asíncrono PostgreSQL

Fecha: 2026-12-12  
Rama: `work/postgresql-scalability`  
Base de revisión: `server.js` en el HEAD de esta rama.

## Decisión

No conectar todavía una ruta real del juego a PostgreSQL. El repositorio transaccional de jugadores y el codec ya están probados en CI, pero el motor sigue siendo síncrono y sus operaciones económicas están acopladas a consultas SQLite. Cambiar solo el almacenamiento de la fila del jugador produciría una aplicación con dos fuentes de verdad o una transacción incompleta.

## Flujo central auditado

### `ensure(id, name)`

- Hace primero `get(id)`; si no encuentra jugador, crea un registro con semillas iniciales, parcelas, agua y procedencia de semillas.
- La secuencia actual es lectura y luego INSERT separado. SQLite serializa escrituras en el proceso actual, pero esta forma no debe trasladarse a PostgreSQL como un check-then-insert sin protección.
- En PostgreSQL la creación debe ser atómica: `INSERT ... ON CONFLICT DO NOTHING`, seguido de `SELECT ... FOR UPDATE` dentro de la misma transacción. El repositorio ya implementa esa protección básica.

### `act(id, name, fn)`

Cada acción central:
1. Invalida una caché local de modificadores.
2. Abre `BEGIN IMMEDIATE`.
3. Ejecuta `ensure`.
4. Liquida el trabajo diferido del granjero, acumula producción, actualiza misiones y pedidos.
5. Ejecuta la regla de negocio de la acción.
6. Guarda el jugador con `put`.
7. Confirma o revierte la transacción.

Esto no es solo una escritura de la fila `players`: helpers invocados durante la acción consultan o escriben otras tablas. Por ejemplo, la puntuación semanal/mensual, alertas, eventos, pagos y datos de cooperativas. El primer corte real deberá pasar un mismo cliente PostgreSQL transaccional por todo el grafo de consultas que participe en la operación.

### `put(p)`

- Valida y normaliza procedencia de semillas, apuestas y ganancias.
- Actualiza un subconjunto de columnas de `players`.
- El repositorio PostgreSQL actual persiste la fila completa. Antes de usarlo en una operación de juego hay que demostrar que las columnas no modificadas por el motor conservan su valor, y que no se sobrescriben cambios de otras rutas.

### `pagoUnico(id, chargeId, stars, fn)`

Tiene su propia transacción SQLite y combina la comprobación de idempotencia en `payments`, la actualización del jugador y la inserción del pago. Debe migrarse como unidad atómica; no es válido mover solo `players` y dejar `payments` en otro motor.

### Solicitudes autenticadas y lecturas

- `prepararSolicitud` llama a `ensure`, por lo que una solicitud autenticada puede crear al jugador y actualizar su nombre.
- `estado` llama a `act`: no es una lectura pura, liquida producción y persiste cambios.
- `proyectarEstado` evita esa liquidación, pero `view` todavía consulta otras tablas y proyecciones.
- Por lo tanto, no se debe migrar una ruta GET por su nombre HTTP sin auditar todos sus efectos y dependencias.

## Servicio asíncrono de unidad de trabajo (preparación, aún no runtime)\n\nSe añadió `src/db/postgres-player-service.js`. Encapsula repositorio + codec: bloquea y carga la fila en PostgreSQL, entrega el objeto de jugador decodificado al callback asíncrono, recalcula explícitamente la próxima notificación y vuelve a persistir la fila completa antes del commit. El cálculo de notificación se exige como dependencia para no conservar por accidente un `nt_at` obsoleto (el `put()` SQLite actual recalcula ese valor). El callback recibe el cliente transaccional y debe usarlo para toda consulta secundaria. No se importa desde `server.js` ni se expone en rutas; es una frontera de integración comprobable, no un runtime PG activo.\n\n## Criterios para el primer vertical slice ejecutable

El primer corte no debe ser un cambio de driver detrás de `DatabaseSync`. Debe ser una operación explícitamente asíncrona con:
- un solo origen de verdad para el jugador y todas las tablas relacionadas;
- un único cliente PostgreSQL dentro de la transacción;
- bloqueo por jugador y protección frente a creación concurrente;
- idempotencia para solicitudes repetidas;
- rollback probado si falla cualquier escritura secundaria;
- comparación de estado completo antes/después, incluyendo saldo, semillas, procedencia, inventario, tiempos y columnas legacy;
- prueba de dos procesos concurrentes, no solo dos promesas en un proceso;
- ninguna lectura posterior desde SQLite para ese jugador.

La primera operación candidata debe ser pequeña y sin efectos externos (por ejemplo, una operación de perfil/alta controlada), pero solo podrá exponerse en runtime cuando autenticación, carga de estado y todas las lecturas posteriores de ese flujo usen PostgreSQL. Hasta entonces, mantenerla como prueba de integración aislada.

## Bloqueos antes de multiinstancia

- No arrancar dos procesos del servidor actual: los timers, caches locales y el acceso SQLite síncrono todavía no forman un runtime multiinstancia seguro.
- No activar workers duplicados hasta que leases y fencing estén conectados al runtime y se hayan probado con caída/recuperación.
- No tratar Valkey como fuente de verdad ni como sustituto de transacciones.
- No cambiar producción, la rama `main`, ni ejecutar migraciones reales en esta fase.

## Resultado

El codec compartido y el repositorio PostgreSQL son una base probada, no una migración del motor. El principal bloqueo técnico no es ya convertir una fila JSON: es hacer transaccional y asíncrono el grafo completo de una acción del juego sin separar la economía de sus registros auxiliares.
