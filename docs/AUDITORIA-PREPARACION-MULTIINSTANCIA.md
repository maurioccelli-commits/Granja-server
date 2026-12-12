# Auditoría de preparación multiinstancia del runtime SQLite

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: auditoría estática del código; no se cambió el runtime ni se desplegó.

## Hallazgos confirmados en server.js

### 1. El runtime sigue ligado a SQLite síncrono
- Importa `DatabaseSync` desde `node:sqlite`.
- Las operaciones del juego usan `db.prepare(...).get/all/run`, `db.exec` y transacciones SQLite `BEGIN IMMEDIATE`.
- El adaptador `src/db/postgres.js` es asíncrono y declara que todavía no está importado por `server.js`.
- Conclusión: duplicar hoy el servicio de juego en varias máquinas no crea una arquitectura multiinstancia segura. Cada proceso no comparte automáticamente su archivo SQLite ni sus transacciones.

### 2. Hay estado efímero por proceso en el camino HTTP
En la fábrica del servidor HTTP existen:
- `lastSeenWriteCache`: Map local por proceso que limita la escritura de `players.last_seen` a una vez cada 10 segundos por jugador y proceso.
- `communityStatsCache`: objeto local con totales comunitarios almacenados hasta 5 segundos.
- `game.iniciarSolicitud()`: invalida cachés de configuración/proyección en memoria al comienzo de cada solicitud.
- Estos elementos no deben convertirse en fuente de verdad ni en coordinación entre instancias. Al migrar, presencia y agregados deberán tener semántica explícita compartida, tolerante a pequeñas diferencias temporales.

### 3. La preparación de solicitud no es una lectura pura
`game.prepararSolicitud(id, name)` ejecuta `ensure(id, name)`, puede crear al jugador y actualizar su nombre. Por eso no puede tratarse como middleware stateless sin una transacción/repo de jugador bien definido. Debe conservarse la semántica de primer ingreso y bloqueo de cuentas.

### 4. El avance económico está explícitamente separado
- `rutasRequierenEstadoActualizado` enumera rutas que llaman a `game.estado`.
- Las demás pasan por `prepararSolicitud`; las acciones mutadoras llaman a `act` o implementan su propia transacción.
- `game.proyectarEstado(id)` existe como proyección de lectura pura del estado persistido, pero no sustituye por sí sola la liquidación de progreso offline.
- No cambiar esta separación sin pruebas que cubran producción offline, primer ingreso, cosechas, animales, granjero y recompensas.

### 5. El servidor realiza varias responsabilidades en el mismo proceso
El mismo `server.js` contiene rutas de juego, operaciones de mercado, pagos, anuncios, TON/MGR, administración, backups y tareas auxiliares. El escalado horizontal debe separar primero los límites de responsabilidad y los workers, evitando que cada réplica arranque tareas programadas duplicadas.

## Bloqueos antes de habilitar dos instancias

1. Una sola base PostgreSQL debe ser la fuente de verdad de los datos de juego.
2. Repositorios asíncronos deben reemplazar gradualmente las operaciones SQLite en cada dominio.
3. Las tareas programadas y mantenimientos deben tener un único líder o locks/leases compartidos.
4. Los workers deben reclamar trabajos con leases y handlers idempotentes; no ejecutar la misma tarea por cada réplica web.
5. Presencia, rate limits, sesiones y agregados deben tener contratos compartidos o explícitamente aproximados.
6. Cada instancia debe tener identidad, health/readiness, límites de concurrencia y presupuesto de pool PostgreSQL.
7. Las pruebas multiinstancia deben verificar que dos procesos no creen dos veces jugadores, recompensas, notificaciones ni ciclos programados.

## Orden seguro de migración por dominio

- Primero: esquema/versionado, configuración global y lecturas verdaderamente no mutadoras.
- Segundo: identidad, creación de jugador y lecturas de perfil con transacciones explícitas.
- Tercero: estado de granja y liquidación offline con cursor/idempotencia.
- Cuarto: inventario, mercado y operaciones económicas.
- Quinto: pagos, anuncios, notificaciones y MGR/TON.
- Finalmente: dos instancias web y workers compartiendo PostgreSQL, luego prueba de caída y recuperación.

No se selecciona una ruta como “solo lectura” por su nombre HTTP: `ensure`, `prepararSolicitud`, `game.estado` y validaciones pueden producir escrituras o liquidar economía. Cada ruta necesita una auditoría de efectos.

## Verificación y límites

Esta revisión es estática sobre `server.js` y los adaptadores existentes. No es una prueba de runtime PostgreSQL, no prueba dos instancias, no modifica la base de datos ni afirma que el servicio sea escalable actualmente.

La prueba de dos instancias solo se considerará aprobada cuando se ejecute el servidor con repositorios PostgreSQL reales y dos procesos independientes contra el mismo PostgreSQL efímero, con operaciones de juego concurrentes y fallos inyectados.
