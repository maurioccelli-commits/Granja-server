# Resultado de validación PostgreSQL aislada — 12/12/2026

Rama: `work/postgresql-scalability`
Commit validado: `210c04b4406428629a2e18139fd1060112890c68`
GitHub Actions run: `48999453224`
Estado: **SUCCESS**
Entorno: PostgreSQL 16 efímero dentro de GitHub Actions. No Railway, no datos reales, no Telegram.

## Resultado de las etapas

Todas las etapas terminaron correctamente:

1. Inventario del esquema SQLite creado en memoria.
2. Comprobaciones PostgreSQL: conexión, BIGINT exacto, commit, rollback, unicidad y 100 escrituras concurrentes.
3. Cola durable: deduplicación, rollback conjunto, reclamo exclusivo, renovación de bloqueo, reintentos y recuperación tras interrupción.
4. Ejecutor de trabajadores: éxito, error temporal, manejador ausente, agotamiento de intentos y pérdida del bloqueo.
5. Idempotencia económica: solicitudes simultáneas duplicadas, repetición segura, clave reutilizada con contenido distinto y rollback.
6. Concurrencia escalonada: 100, 250, 500, 1.000 y 2.000 solicitudes de escritura.

## Medición de concurrencia PostgreSQL

Pool de conexiones: 16.

| Solicitudes simultáneas | Mismo registro: lote | Mismo registro: p95 | Registros distintos: lote | Registros distintos: p95 |
|---:|---:|---:|---:|---:|
| 100 | 76,4 ms | 75,2 ms | 20,8 ms | 20,2 ms |
| 250 | 58,5 ms | 56,1 ms | 37,4 ms | 36,4 ms |
| 500 | 158,5 ms | 144,2 ms | 62,3 ms | 59,3 ms |
| 1.000 | 224,4 ms | 215,3 ms | 275,1 ms | 267,1 ms |
| 2.000 | 429,1 ms | 408,2 ms | 141,0 ms | 130,5 ms |

Todas las escrituras esperadas se conservaron:
- Mismo registro: 100, 250, 500, 1.000 y 2.000.
- Registros distintos: 200, 500, 1.000, 2.000 y 4.000.

Los tiempos no son perfectamente crecientes porque son mediciones de un runner compartido y una prueba sintética; no deben interpretarse como capacidad garantizada ni como una comparación directa entre escenarios.

## Qué demuestra y qué no

**Demuestra:** que las operaciones SQL ensayadas mantienen integridad bajo competencia, que el reclamo de un trabajo no se duplica entre dos trabajadores, y que los reintentos y bloqueos tienen protecciones básicas.

**No demuestra:** que Mini Granja ya use PostgreSQL; que las rutas HTTP del juego escalen a esos niveles; que Railway soporte esa carga; que Telegram, TON, anuncios o servicios externos respondan a ese ritmo; ni que una infraestructura con varias instancias esté lista.

## Advertencias observadas

- PostgreSQL registró una violación de clave única provocada intencionalmente por la prueba de unicidad; la prueba esperaba ese rechazo y terminó correctamente.
- Apareció una advertencia de obsolescencia de Node en las acciones de GitHub usadas por el workflow. No falló la ejecución, pero conviene actualizar las acciones de CI en una tarea separada.
- La cola entrega al menos una vez. Si Telegram acepta un mensaje y el trabajador se interrumpe antes de guardar la confirmación, puede existir un duplicado en el reintento. No se promete entrega exactamente una vez.

## Próxima fase

Antes de conectar avisos y códigos reales, construir pruebas aisladas del flujo completo de outbox:
- Telegram simulado: éxito, fallo temporal y fallo permanente.
- Interrupción antes del envío y después de aceptación sin confirmación guardada.
- Desactivación de avisos mientras hay tareas pendientes.
- Dos programadores compitiendo por el mismo ciclo de código automático.
- Publicación fallida que no debe marcarse como publicada.
- Republicación administrativa con historial auditable.

Después, integrar por dominios en una rama aislada y repetir pruebas; Testnet requerirá validación separada. Producción permanece fuera de alcance sin autorización expresa.
