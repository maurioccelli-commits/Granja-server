# Auditoría del almacén de trabajos PostgreSQL: fencing tokens

## Estado verificado

La rama `work/postgresql-scalability` ya contiene:

- `src/jobs/postgres-job-store.js`: outbox durable, deduplicación por `(topic, dedupe_key)`, reclamación con `FOR UPDATE SKIP LOCKED`, renovación, finalización, reintentos y recuperación de trabajos cuyo bloqueo quedó obsoleto.
- `src/jobs/worker-runner.js`: ejecución con semántica at-least-once y reconocimiento explícito de pérdida del bloqueo.
- `src/db/migrations/001-background-jobs.sql`: tabla e índices de la cola.
- `scripts/postgres-job-store-test.js`: pruebas contra PostgreSQL real de CI, incluyendo dos reclamaciones concurrentes, recuperación tras caída y rechazo de finalización por el trabajador anterior.

El mecanismo actual usa `lock_token` como identidad del propietario. Cuando se recupera una tarea obsoleta, el token cambia, lo que impide que el propietario anterior complete o renueve la fila de la cola. Esto protege la transición de estado de la cola.

## Brecha que queda

Un token aleatorio de propietario no es un fencing token monotónico. Si un trabajador antiguo queda pausado durante una operación externa, pierde su bloqueo y luego se reanuda, la condición SQL impide que marque el trabajo como completado, pero no puede deshacer ni impedir por sí sola un efecto externo que ya haya iniciado.

Por eso no se debe afirmar que la cola garantiza ejecución exactamente una vez ni que el lock token por sí solo evita todos los efectos tardíos. Para operaciones externas, los handlers deben ser idempotentes y los destinos que admitan control de versión deben rechazar generaciones antiguas.

## Diseño recomendado para el siguiente cambio

1. Añadir `fencing_token BIGINT NOT NULL DEFAULT 0` a `background_jobs` mediante una migración nueva y compatible con bases ya creadas. No editar una migración ya aplicada como sustituto de una migración incremental.
2. Incrementar `fencing_token = fencing_token + 1` atómicamente en cada nueva reclamación, tanto para tareas pendientes como para tareas recuperadas después de una caída.
3. Devolver el fencing token en el resultado de `claim`. El controlador debe conservar juntos `id`, `lock_token` y `fencing_token`.
4. Exigir ambos valores en `renew`, `complete` y `retry`. Una generación anterior nunca puede renovar, completar ni reprogramar la tarea.
5. Propagar el fencing token al contexto del handler. Para cualquier efecto externo que admita versión/condición, usarlo como generación y rechazar operaciones con una generación menor que la ya aceptada.
6. Mantener deduplicación/outbox para notificaciones y pagos. En Telegram, si el envío fue aceptado pero se perdió la respuesta, la entrega externa puede ser ambigua; aplicar reconciliación y deduplicación donde exista una clave de negocio, sin prometer exactly-once.
7. Probar con dos conexiones PostgreSQL independientes: A reclama; vence el lease; B recupera e incrementa la generación; A intenta renovar/completar/reintentar y recibe false/null; B conserva el control. Repetir incluyendo expiración y renovación concurrentes.
8. Probar la migración incremental desde el esquema 001 ya existente y verificar que los trabajos actuales conservan estado, intentos, claves y payloads.

## Condiciones de seguridad y despliegue

- No conectar el almacén a `server.js` todavía.
- No activar más de un worker ni mover timers existentes en esta etapa.
- No ejecutar migraciones sobre Railway ni sobre bases de datos de jugadores.
- El cambio de esquema y su prueba deben ocurrir en el PostgreSQL efímero de GitHub Actions.
- Antes de integrar workers reales, definir lease duration, heartbeat, timeout del handler, política de reintentos, dead-letter review y métricas.
- La semántica garantizable es entrega at-least-once con deduplicación/idempotencia; exactly-once para efectos externos no es una promesa válida.

## Conclusión

La cola existente es una base reutilizable y ya prueba exclusión mutua de reclamaciones. La mejora pendiente no es reemplazarla por otro sistema de leases, sino agregar fencing monotónico y probar la recuperación con un propietario obsoleto. Esta auditoría es de código y diseño; no modifica el runtime ni declara pruebas nuevas de fencing como aprobadas.


## Implementación preparada en la rama (12-12-2026)

Se añadió el cambio de código aislado, pendiente de validación CI:

- Nueva migración incremental `002-background-jobs-fencing.sql`: añade `fencing_token BIGINT NOT NULL DEFAULT 0` y una restricción no negativa. Es repetible y no reemplaza ni modifica la migración 001.
- Cada reclamación nueva incrementa el contador de forma atómica y devuelve la generación al trabajador.
- `renew`, `complete` y `retry` exigen el par `lock_token + fencing_token`; un propietario anterior no puede modificar la fila tras la recuperación.
- El ejecutor de trabajos valida el token de generación y lo transmite a la finalización/reintento.
- Las pruebas PostgreSQL verifican migración desde un esquema previo, repetición segura de la migración, dos reclamaciones concurrentes, aumento de generación y rechazo de renovar/finalizar/reintentar desde el trabajador antiguo.
- La simulación de notificaciones también aplica la migración nueva para probar el runner con el esquema actualizado.

**Estado:** cambios comprometidos en `work/postgresql-scalability`; las ejecuciones de GitHub Actions asociadas aún están pendientes/en curso. No se declara aprobada la prueba PostgreSQL hasta que el workflow `PostgreSQL isolated pilot` termine correctamente. No se desplegó ni conectó el módulo a `server.js`.
