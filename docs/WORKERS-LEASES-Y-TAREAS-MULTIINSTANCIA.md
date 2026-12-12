# Diseño de ejecución única de tareas al escalar a varias instancias

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: auditoría estática y diseño; no cambia timers ni ejecuta tareas.

## Hallazgo crítico

Hoy el arranque del proceso inicia temporizadores y tareas auxiliares junto con el servidor HTTP. Si se levantan N réplicas del mismo servicio sin separar roles, cada réplica puede ejecutar el mismo ciclo. El booleano `corriendo` de `iniciarAvisos` y `iniciarCodigos` solo evita solapamientos dentro de un proceso; no coordina procesos diferentes.

Esto impide considerar seguro el escalado horizontal del runtime actual, incluso antes de resolver SQLite.

## Tareas detectadas en server.js

| Tarea | Frecuencia/activación observada | Riesgo con varias réplicas | Diseño requerido |
|---|---|---|---|
| Mantenimiento de eventos | Se inicia al escuchar HTTP mediante `startEventMaintenance(game)` | Dos procesos podrían evaluar/cerrar/crear el mismo ciclo | Worker único lógico con lease PostgreSQL y operación idempotente |
| Avisos Telegram | Cada 60 s si hay BOT_TOKEN | Dos procesos pueden reclamar/enviar el mismo aviso; el flag local no coordina | Outbox durable, claim con `FOR UPDATE SKIP LOCKED`, idempotencia y reintentos |
| Códigos automáticos y publicación | Cada 30 s si hay BOT_TOKEN y CODES_CHAT | Dos procesos pueden generar/publicar el mismo código o duplicar publicaciones | Separar generación de publicación; lease/claim durable y clave idempotente |
| Recuperación R2 | Primera comprobación a los 120 s y luego cada 24 h si R2 está configurado | Todas las réplicas podrían descargar/restaurar y verificar la misma copia a la vez | Rol backup/recovery único; lease global; nunca correr desde réplicas web |
| Backups incrementales locales/R2 | Cada 6 h | Duplicación de copias, carga de disco/R2 y carreras de retención | Un solo servicio de backup, lock global y coordinación con snapshots |
| Webhook Telegram | Se registra al iniciar si hay configuración | Varias réplicas intentando registrar la misma URL; normalmente no multiplica el webhook, pero exige endpoint compartido y deduplicación de updates | Registrar webhook en despliegue/control-plane; endpoints idempotentes y deduplicación persistente |

Las frecuencias y condiciones anteriores se extraen del código actual. No implican que todas las tareas hayan causado duplicados en el despliegue actual.

## Topología objetivo

- **Web replicas:** HTTP, autenticación, validación y operaciones solicitadas por jugadores. Sin timers de negocio, backup ni recuperación.
- **Worker de juego:** mantenimiento de eventos, liquidaciones programadas y generación de códigos. Puede tener varias réplicas solo cuando cada tarea use leases/claims compartidos.
- **Worker de notificaciones:** consume outbox y envía Telegram. Entrega al menos una vez; handlers idempotentes y deduplicación. No afirmar exactly-once frente a Telegram.
- **Worker de backups:** copia local/R2, verificación de recuperación y retención. Un solo ejecutor lógico.
- **PostgreSQL:** fuente compartida para datos, outbox, leases, claims, locks y deduplicación.
- **Valkey:** opcional para coordinación efímera/rate limits, nunca la única garantía de ejecución o de no duplicación.

## Contrato mínimo de leases

Cada tarea programada debe tener:
- `task_name` estable y clave de ciclo/periodo.
- `owner_id` por proceso, `lease_until` y `heartbeat_at`.
- Adquisición atómica en PostgreSQL; una réplica no puede asumir propiedad mientras el lease vigente pertenece a otra.
- Renovación periódica y vencimiento tras caída.
- Fencing token monotónico para impedir que un worker antiguo siga escribiendo tras perder el lease.
- Registro durable del ciclo completado y clave idempotente por efecto.
- Métricas de owner, edad del lease, duración, reintentos, fallos y última finalización.

Un lease evita ejecución simultánea normal, pero no convierte un envío externo en exactly-once. Para Telegram, guardar intención en outbox y reconciliar el resultado incierto.

## Orden de implementación

1. Extraer todos los timers de `server.js` a un módulo de roles, manteniendo por defecto el modo monolítico actual.
2. Añadir flags explícitas para habilitar web, worker y backup; la configuración de producción actual debe conservar el comportamiento hasta una migración controlada.
3. Implementar leases PostgreSQL y pruebas con dos procesos reales compitiendo por el mismo ciclo.
4. Migrar avisos y publicaciones a outbox/claims idempotentes.
5. Probar caída del propietario, expiración del lease, fencing del proceso antiguo, reintento y resultado externo ambiguo.
6. Solo entonces habilitar varias réplicas web y uno o más workers.

## Criterios de aceptación multiinstancia

- Dos workers no completan dos veces el mismo ciclo.
- Si el propietario cae, otro toma el trabajo tras vencer el lease.
- Un propietario antiguo no puede confirmar efectos después de perder el fencing token.
- Dos consumidores no acreditan dos veces una recompensa ni publican dos veces el mismo código.
- Una réplica web reiniciada no dispara backups ni recuperación R2.
- Las pruebas usan PostgreSQL compartido real en CI y procesos independientes; mocks de locks no bastan.

## Límites

No se modificaron timers, configuración, datos, R2, Telegram, Railway ni despliegues. Esta auditoría no demuestra que el sistema actual tenga duplicaciones activas; demuestra que los guardas locales actuales no bastan para coordinar futuras réplicas.
