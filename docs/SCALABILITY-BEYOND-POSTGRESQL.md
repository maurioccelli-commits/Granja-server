# Plan de escalabilidad integral de Mini Granja

Fecha: 2026-12-12
Rama: work/postgresql-scalability
Estado: planificación basada en inspección del servidor; no cambia el comportamiento del juego.

## Objetivo

Preparar el juego para crecer a miles de jugadores activos con estabilidad, evitando que una única parte saturada detenga a todas las demás. PostgreSQL es necesario para la concurrencia y la integridad de datos, pero el trabajo incluye también servidor, tareas de fondo, consultas, integraciones externas, interfaz y observabilidad.

## Hallazgos concretos de la revisión actual

1. El servidor principal concentra autenticación, rutas, juego, pagos, mercado, operaciones MGR, TON, copias y tareas programadas en un único proceso Node.
2. El acceso actual a SQLite es síncrono. Mientras una operación de base tarda, el proceso principal no puede atender otras solicitudes. Migrar a PostgreSQL debe acompañarse de acceso asíncrono bien limitado y un conjunto de conexiones controlado.
3. El middleware de cada solicitud autenticada ejecuta `game.estado()` y actualiza `last_seen`; la ruta de estado vuelve a ejecutar `game.estado()`. Ese flujo realiza trabajo de juego y escrituras repetidas incluso antes de conocer la operación solicitada. Debe rediseñarse con cuidado porque el estado también avanza producción y progreso temporal.
4. La ruta de estado calcula el total de jugadores y los activos con consultas de conteo. Si se consulta con mucha frecuencia, la métrica comunitaria puede convertirse en trabajo repetido innecesario.
5. El proceso principal ejecuta también tareas periódicas de respaldo, recuperación y sincronización R2. Algunas tareas hacen operaciones de archivos y base que pueden competir con el tráfico del juego.
6. Las rutas de TON y STON.fi realizan llamadas a servicios externos. La latencia o caída de un proveedor puede prolongar solicitudes de usuarios si no se aíslan con límites de tiempo, circuit breakers y procesos desacoplados.
7. Las notificaciones y llamadas a Telegram se ejecutan desde el servidor principal; el envío masivo o los reintentos deben estar limitados para no bloquear ni saturar el juego.
8. El servidor sirve archivos estáticos desde el mismo proceso. Es mejor separar la entrega de recursos estáticos del procesamiento de acciones de juego cuando el tráfico lo justifique.

## Cambios recomendados, por prioridad

### A. Reducir trabajo innecesario por solicitud
- Separar autenticación y registro liviano de actividad del cálculo completo de la granja.
- Ejecutar la actualización del estado solo en rutas que realmente necesitan calcularlo, una sola vez por solicitud.
- Actualizar actividad de jugadores con frecuencia limitada (por ejemplo, solo si pasó un intervalo), evitando una escritura por cada llamada.
- Actualizar el contador de comunidad con una cadencia corta y cachear el resultado; no contar todos los jugadores en cada consulta.
- Evitar que las consultas de lectura escriban datos salvo cuando el avance de juego lo requiera explícitamente.

### B. Preparar el servidor para concurrencia
- Migrar a PostgreSQL con operaciones asíncronas y límites de conexiones.
- Mantener transacciones cortas; no sostener una transacción mientras se consulta Telegram, TON, STON.fi u otro servicio.
- Evitar bloqueos por jugador cuando sea posible y usar bloqueos/actualizaciones atómicas solo en operaciones que realmente compiten por el mismo recurso.
- Introducir límites de solicitudes por usuario/IP y protección frente a ráfagas, sin penalizar el uso normal.
- Aplicar límites de tamaño y validación estricta a todas las entradas.

### C. Separar tareas de fondo
- Crear un trabajador independiente para notificaciones, recordatorios, sincronizaciones, comprobaciones y tareas demoradas.
- Usar una cola persistente con reintentos controlados, deduplicación y registro de fallos.
- Procesar pagos y recompensas con patrón de entrega idempotente: una misma notificación externa no puede acreditar dos veces.
- Mantener las operaciones económicas críticas dentro de una transacción atómica; la cola nunca debe sustituir al libro contable.
- Mover respaldos, verificaciones de recuperación y retención R2 fuera del camino de las solicitudes del jugador y programarlos en ventanas de baja actividad.

### D. Proteger integraciones externas
- Añadir timeouts, reintentos limitados con espera progresiva y circuit breaker para TON, STON.fi, Telegram y proveedores de anuncios.
- Cachear solo información externa de lectura y con vencimiento; nunca cachear como definitivo un saldo, firma, pago o confirmación que requiere validación fresca.
- Separar el estado de un proveedor externo de la disponibilidad del juego: si STON.fi o una RPC falla, la granja y las demás funciones deben seguir funcionando.
- Controlar concurrencia por proveedor para no generar ráfagas que provoquen límites o caídas.

### E. Mejorar lecturas y datos
- Revisar cada consulta frecuente con mediciones reales y planes de consulta.
- Agregar índices solo cuando las mediciones demuestren que ayudan.
- Paginar historiales, mercado, ranking y paneles administrativos; nunca cargar historiales completos sin límite.
- Cachear catálogos, reglas y datos públicos poco cambiantes.
- Mantener saldos y cantidades económicas en unidades enteras exactas; no usar conversiones de coma flotante.
- Crear vistas/resúmenes derivados para estadísticas costosas, actualizados en segundo plano y reconciliables.

### F. Preparar crecimiento horizontal
- Hacer que el servidor no dependa de memoria local para sesiones, bloqueos, colas ni datos compartidos.
- Guardar archivos persistentes y respaldos en almacenamiento compartido apropiado, no en el disco efímero de una instancia.
- Separar API, trabajador de tareas y entrega de archivos estáticos.
- Solo después de estas medidas, probar dos o más instancias API detrás del balanceador. No escalar réplicas mientras queden dependencias de estado local que puedan duplicar tareas o romper sesiones.
- Definir apagado ordenado, health checks y readiness checks para despliegues sin interrumpir partidas.

### G. Observabilidad y capacidad
- Medir latencia p50/p95/p99 por ruta, errores, solicitudes por segundo, jugadores activos, saturación de CPU/memoria, conexiones de base, esperas y consultas lentas.
- Crear alertas antes de llegar a saturación y registrar trazas por operación sin almacenar secretos ni datos privados innecesarios.
- Ejecutar pruebas graduales de 100, 250, 500, 1.000 y más usuarios concurrentes, incluyendo acciones reales y mezclas de lectura/escritura.
- Simular fallos de PostgreSQL, Telegram, TON, STON.fi, R2 y reinicios; verificar que los reintentos no dupliquen recompensas ni pagos.
- Medir el costo y capacidad de cada etapa para escalar con criterio, no sobredimensionar desde el principio.

## Orden de implementación propuesto

1. Completar auditoría de rutas, tablas, trabajos periódicos e integraciones.
2. Incorporar pruebas de regresión para rutas críticas y reglas temporales del juego.
3. Eliminar trabajo repetido de las solicitudes autenticadas, primero en pruebas automatizadas y luego solo en Testnet.
4. Construir la nueva persistencia PostgreSQL y migrar progresivamente los dominios con validación exacta.
5. Separar trabajos de fondo y añadir límites/aislamiento a servicios externos.
6. Optimizar consultas, índices, cachés y paginación según mediciones.
7. Separar API, trabajadores y archivos estáticos; preparar varias instancias.
8. Ejecutar pruebas de carga, resiliencia y recuperación con datos sintéticos y después con una copia protegida de Testnet.
9. Evaluar capacidad y costos. Producción solo con autorización expresa, ventana de cambio y reversión ensayada.

## Reglas de seguridad

- No desplegar cambios en Producción ni cambiar sus variables o datos durante esta etapa.
- No provisionar servicios pagos sin aprobación expresa del costo.
- No eliminar SQLite ni copias R2; conservarlas hasta que PostgreSQL haya superado conciliación y restauración.
- No habilitar nuevas transacciones de Exchange, wallet o MGR como parte de la escalabilidad.
- Ninguna optimización puede alterar recompensas, tiempos de cultivo, inventarios, procedencia de semillas, pagos, mercado o libro contable.
- No afirmar capacidad para miles de jugadores hasta probarla con cargas representativas y medir los límites reales.

## Resultado esperado

Una arquitectura en la que el juego principal siga respondiendo aunque una tarea de fondo o un proveedor externo esté lento; las operaciones económicas se procesen una sola vez; las consultas comunes sean livianas; y se puedan agregar instancias de servidor sin duplicar trabajos ni perder estado.
