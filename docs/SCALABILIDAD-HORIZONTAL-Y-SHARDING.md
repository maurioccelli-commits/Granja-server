# Plan de escalabilidad horizontal y preparación para múltiples PostgreSQL

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: diseño de arquitectura; no crea servicios, no cambia variables ni modifica producción.

## Objetivo operativo

Preparar Mini Granja para absorber picos inesperados y ampliar capacidad rápidamente sin rediseñar el juego durante una emergencia. El objetivo de 15 minutos aplica a ampliaciones previamente provisionadas y ensayadas (por ejemplo, aumentar réplicas de aplicación o workers); no se promete para migraciones de datos, creación de una nueva topología de bases o cambios de esquema.

No dimensionar hoy para el máximo teórico. Preparar interfaces, automatización, observabilidad, pruebas y procedimientos que permitan escalar cuando los datos indiquen que hace falta.

## Estado real que condiciona el plan

- La rama de trabajo contiene un adaptador PostgreSQL aislado y ensayos de migración; el servidor de juego actual sigue importando SQLite síncrono desde `node:sqlite`.
- `src/db/postgres.js` indica explícitamente que aún no está conectado al servidor.
- Los adaptadores de caché y la cola durable también están aislados; no asumir que ya atienden tráfico real.
- Por tanto, no activar réplicas de aplicación del juego actual como si fueran stateless: cada instancia puede mantener estado/archivos locales y no comparte SQLite.
- La migración PostgreSQL real debe preceder al escalado horizontal del runtime.

## Arquitectura objetivo por etapas

### Etapa A — Un PostgreSQL primario y varias instancias de aplicación

- PostgreSQL primario como única fuente de verdad de datos de juego.
- 2 o más instancias de aplicación sin estado local autoritativo.
- Balanceador/proxy con health checks, drenaje de conexiones y distribución de tráfico.
- Sesiones, presencia y rate limits compartidos o firmados y stateless; nunca SQLite local como coordinación entre hosts.
- Pools PostgreSQL pequeños y limitados por instancia. Definir presupuesto total: suma de pools de todas las réplicas + workers + tareas administrativas < límite seguro de conexiones; usar pooler si la plataforma/driver lo requiere.
- Workers independientes consumen trabajos durables desde outbox PostgreSQL. Handlers idempotentes y leases recuperables.
- Valkey opcional para caché efímera, no para economía ni cola durable.

Esta etapa debe ser el primer escalado real. Varias instancias de aplicación no requieren varias bases de datos.

### Etapa B — PostgreSQL primario + réplicas de lectura

- Primario recibe todas las escrituras y lecturas transaccionales.
- Réplicas físicas/administradas sirven consultas explícitamente tolerantes a retraso: analíticas, informes, historiales y vistas no críticas.
- Enrutamiento de lectura separado y medido; escrituras, saldos, inventario, pagos, MGR y lecturas read-after-write permanecen en primario.
- Monitorizar replication lag. Si excede el umbral, enrutar consultas sensibles al primario o degradar informes.
- Una réplica no es una segunda base independiente ni distribuye escrituras. No usarla como backup; mantener backups/PITR aparte.

### Etapa C — Separación vertical de cargas

Antes de sharding, separar por función cuando existan cargas medibles:
- Juego transaccional y economía.
- Analítica, agregados e informes.
- Historiales/eventos que puedan archivarse.
- Telemetría y logs técnicos.

Mover analítica/historial a otra base puede reducir competencia de I/O y CPU, pero exige definir propietario de cada dato, retención, consistencia y reconciliación. No duplicar saldos/inventarios como fuentes oficiales.

### Etapa D — Sharding horizontal de jugadores (solo cuando sea necesario)

- Definir una clave estable e inmutable de enrutamiento, basada en el ID global del jugador (no en nombre de usuario, Telegram username ni datos modificables).
- Crear un registro central de asignación: `player_id -> shard_id`, con versión/estado de migración y destino.
- Todas las tablas privadas del jugador llevan `player_id` y se enrutan al mismo shard.
- Mantener transacciones de una sola operación de jugador dentro de un único shard.
- Empezar con pocos shards y un directorio explícito; no codificar rangos rígidos de IDs. Preferir hash/rangos virtuales o buckets virtuales para poder mover grupos de jugadores sin reescribir el enrutador.
- Herramientas de movimiento: snapshot, captura de cambios (CDC/outbox), pausa breve o fencing del jugador, reconciliación de conteos y huellas, cambio atómico de asignación y rollback ensayado.
- No hacer doble escritura libre entre bases. Durante una migración, una sola ubicación es dueña de las escrituras en cada instante.
- Las operaciones entre jugadores de distintos shards (mercado, regalos, rankings, eventos comunitarios) se diseñan como flujos explícitos con ledger, outbox, idempotencia y estados; no fingir transacciones ACID entre bases independientes.

#### Datos globales y excepciones

No todo debe fragmentarse por jugador:
- Configuración global, catálogo y temporadas: servicio/dataset global cacheable.
- Índices de búsqueda y rankings: proyecciones/lecturas derivadas, reconstruibles.
- Economía y transferencias entre jugadores: requieren ledger auditable y protocolo explícito. No dividir saldos/tesorería MGR hasta tener modelo transaccional revisado.
- Mercado global: separar anuncios/índices de mercado de la liquidación de compra; definir un flujo idempotente que reserve y liquide correctamente entre shards.
- Auditoría: conservar IDs globales, shard de origen, correlación y orden temporal.

## Contratos que deben quedar listos en el código

1. Repositorios asíncronos por dominio; los handlers HTTP no deben conocer detalles del motor ni construir SQL ad hoc.
2. Contexto de solicitud con `playerId`, `shardId`, `requestId` y versión de asignación.
3. Enrutador de repositorios que resuelve el shard desde un directorio cacheable con versión; invalidación segura y fallback al directorio autoritativo.
4. Interfaces separadas para primario, réplicas de lectura y datasets analíticos.
5. Presupuesto global de conexiones configurable por rol/instancia; límites y timeouts explícitos.
6. Outbox transaccional por shard y consumidores con idempotencia global mediante claves estables.
7. Migraciones de esquema versionadas y aplicables de forma compatible (expand/contract) a todos los shards.
8. Métricas por instancia, pool, shard y dominio: throughput, p50/p95/p99, event-loop delay, CPU/RAM, pool wait, query time, lock wait, replication lag, retries, queue age/depth y errores.
9. Health checks distintos: liveness, readiness (incluye DB disponible) y degradación opcional de caché.
10. Feature flags y runbooks versionados para ampliar/retirar réplicas, workers y capacidad DB.

## Pruebas y criterios de aceptación

- Dos o más instancias de aplicación contra el mismo PostgreSQL de ensayo: login, sesiones, cosecha, compra, inventario y economía consistentes.
- Reiniciar o eliminar una instancia no pierde progreso ni trabajos.
- Prueba de desconexión/caída de Valkey: economía y login siguen funcionando con degradación controlada.
- Pool total acotado; sin tormenta de conexiones al aumentar réplicas.
- Lecturas desde réplica respetan política de consistencia y detectan replication lag.
- Ensayo de movimiento de jugador entre shards: inventario, animales, parcelas, monedas, MGR, historial, trabajos y auditoría coinciden antes/después.
- Operaciones multi-jugador entre shards: fallos/reintentos no duplican ni pierden valor.
- Pruebas de carga reproducibles para 1k, 5k, 20k y escenarios mayores; distinguir registrados, concurrentes, requests/s y mezcla de operaciones.
- Pruebas de caos: caída de instancia, reinicio worker, DB lenta, pool agotado, réplica retrasada y proveedor externo no disponible.
- Cero datos reales de producción en pruebas de carga; fixtures sintéticos y entornos aislados.

## Runbooks: qué puede escalar en ~15 minutos

### Acciones preparadas para minutos
- Aumentar réplicas de aplicación dentro de límites preconfigurados.
- Aumentar workers independientes.
- Ajustar límites de concurrencia dentro de valores probados.
- Retirar instancias no saludables y validar recuperación.
- Activar/desactivar cachés derivadas mediante feature flag.

### Acciones que NO deben prometerse en 15 minutos
- Crear y poblar un nuevo shard de PostgreSQL.
- Migrar jugadores o tablas grandes.
- Cambiar claves de particionamiento.
- Recuperar una base corrupta sin restauración y reconciliación.
- Modificar transacciones económicas distribuidas.

Estas operaciones requieren plan, ensayo, backups y ventanas de cambio controladas.

## Orden recomendado de implementación

1. Completar repositorios PostgreSQL asíncronos y migración sin pérdida; PostgreSQL aún no está conectado al runtime.
2. Hacer que el runtime funcione con una sola instancia y PostgreSQL como fuente de verdad.
3. Integrar outbox/workers y notificaciones transaccionales.
4. Integrar Valkey opcional con fallback probado.
5. Eliminar dependencias de estado local y ejecutar pruebas multiinstancia contra el mismo PostgreSQL.
6. Instrumentar y automatizar escalado de aplicación/workers.
7. Añadir réplica de lectura solo cuando las métricas justifiquen su costo.
8. Añadir separación analítica si reduce carga medible.
9. Implementar directorio de shards y pruebas de movimiento antes de necesitar el primer shard adicional.
10. Activar sharding real solo cuando métricas sostenidas y límites del primario lo justifiquen.

## Restricciones de seguridad y costos

- No crear recursos pagos ni introducir facturación sin autorización explícita.
- No cambiar variables, dominios, despliegues o bases de producción durante esta fase.
- No retirar SQLite, volúmenes ni backups R2 hasta completar migración, reconciliación y recuperación demostrada.
- Mantener test y producción aislados, incluidas claves, cachés, colas y bases.
- Todo cambio se desarrolla en `work/postgresql-scalability`, se prueba en CI/entorno aislado y se revisa antes de cualquier promoción.
