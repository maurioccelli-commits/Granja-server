# Mini Granja — backend PostgreSQL nativo

Este directorio es un backend nuevo, paralelo al servidor SQLite de `main`. No se importa `server.js`, no se abre SQLite y no se modifica la base real.

## Principios

- PostgreSQL es la única fuente de verdad del backend nuevo.
- El proceso HTTP es stateless: el estado durable vive en PostgreSQL.
- `pg.Pool` tiene límites explícitos y timeouts; el pool por réplica debe presupuestarse contra `max_connections`.
- Una acción económica del jugador se ejecuta dentro de una transacción con bloqueo de la fila de ese jugador (`SELECT ... FOR UPDATE`).
- Cada mutación acepta un UUID de idempotencia y guarda su resultado en la misma transacción.
- Efectos externos (Telegram, Stars, AdsGram, TON) se despachan mediante outbox, nunca dentro de una transacción reintentable.
- Tareas periódicas usan leases con vencimiento y fencing token en PostgreSQL, no timers locales como coordinación.
- No se activa escalado horizontal hasta que los endpoints sean stateless y los jobs estén coordinados.
- No se conectará ni importará la base de producción SQLite durante el desarrollo.

## Estado comprobado

- Infraestructura PostgreSQL, migraciones versionadas, health/readiness y pruebas de integración con PostgreSQL efímero están creadas.
- Reglas aisladas en módulos: cultivos, semillas/procedencia, parcelas, staking, animales, pedidos, misiones, granjero offline, clima/eventos, logros, cooperativas, referidos, recompensas y rankings.
- Verificación HMAC de Telegram WebApp initData implementada como módulo independiente. Se agregó un adaptador HTTP de cuidado animal con autenticación, resolución de identidad por `telegram_user_id`, validación de JSON y límites de cuerpo; conserva `/api/animal/alimentar` y `/api/animal/regar` por corral y agrega `/api/animal/alimentar-individual`, `/api/animal/regar-individual`, `/api/animal/alimentar-todos` y `/api/animal/regar-todos`. También se modificó la Mini App para mostrar estado por animal, botones individuales en la ficha y acciones masivas globales (12/24 h, cosecha o agua de stock). **El adaptador todavía no está montado en `postgres-native/server.js`**: hacerlo antes de completar el ciclo legacy y la proyección completa del estado podría procesar acciones con preparación incompleta. No se habilitó ni desplegó.
- Telegram Stars: parser de facturas heredadas, catálogo de precios contrastado con las fórmulas SQLite y servicio transaccional de confirmación con bloqueo de jugador, idempotencia por `telegram_payment_charge_id`, registro durable de pagos completados/rechazados y pruebas PostgreSQL de reenvío concurrente. La validación de disponibilidad por producto y aplicación de cada recompensa todavía no están conectadas. Hay un handler de webhook aislado, con secreto compartido y semántica de reintento, pero aún no está montado en el listener HTTP; no se reciben pagos en este backend.
- La última ejecución de CI comprobada ejecutó **219 pruebas: 219 aprobadas, 0 fallidas**, con PostgreSQL 16; además, CI valida la sintaxis JavaScript embebida de la Mini App. Incluye autenticación, rutas individuales/masivas y una prueba de integración real contra PostgreSQL que verifica aislamiento, ledger e idempotencia.
- La batería PostgreSQL comprueba reintentos idempotentes, solicitudes concurrentes duplicadas, rollback conjunto de estado/ledger/claim, separación read-only/mutación y paridad de siembra, riego y cosecha (metadatos, multiplicadores, contadores, redondeo y orden de sorteos), y handlers transaccionales de granja/staking con preservación de procedencia y cooldown, escritura del ledger económico en la misma transacción, canje de códigos promocionales con bloqueo de código/cupo y límites durables de intentos fallidos.
- `gameplay.js` es un barrel temporal de compatibilidad; el código nuevo debe importar módulos específicos.
- Se añadió `application/player-service.js`: registro explícito de acciones, hooks de preparación/finalización dentro de la transacción y una vía `readState()` separada que solo consulta PostgreSQL y renderiza una proyección sobre una copia del estado. También se añadió `application/legacy-lifecycle.js`, que codifica el orden exacto de `act()` del servidor SQLite: inicialización/nivel y política de cuenta, sincronización de nombre, granjero offline, acumulación, rotación diaria, limpieza de avisos, acción, regeneración de pedidos semanales, calificación de referido y marca de última actividad. El adaptador exige los diez callbacks y falla cerrado si falta cualquiera; `farm-service.js` permite inyectarlo, pero no se activa hasta que estén implementados y contrastados todos los pasos PostgreSQL.
- Pruebas del servicio verifican que `readState()` no ejecuta hooks mutantes, que el orden de hooks de una acción se conserva y que las rutas no registradas fallan cerradas. Los códigos promocionales ya tienen handlers transaccionales de canje y administración: `FOR UPDATE` sobre el código, control de cupos y canjes por jugador/día, premios con procedencia de semillas, ledger, contador persistente de intentos fallidos, alertas heredadas, creación validada, activación/desactivación y cola de publicación. El publicador Telegram usa outbox con leases, `SKIP LOCKED`, reintentos y llamadas de red fuera de transacciones. La entrega externa es al menos una vez: una caída después de enviar y antes de confirmar puede requerir deduplicación del mensaje en la integración Telegram. Adsgram y Monetag tienen tickets persistentes, recompensas idempotentes, límites por proveedor, cooldown compartido, callbacks autenticados y eventos durables. El mercado ya tiene servicios PostgreSQL transaccionales para publicar, comprar, cancelar, vencer ofertas, calificar y conservar la procedencia elegible/excluida de semillas; comisión del 2%, topes heredados, idempotencia, bloqueos de dos jugadores ordenados, restricciones manuales y revisión de riesgo están cubiertos. La detección heredada de comercio repetido, recíproco, cíclico y cuentas centrales también fue portada. La autorización administrativa se inyecta y falla cerrada. Las rutas HTTP, el arranque de workers y el ciclo completo de preparación del jugador siguen pendientes.
- **Este servicio es una frontera de aplicación extensible, no una implementación completa del juego:** el adaptador que fija el orden legacy ya existe y tiene pruebas, pero sus implementaciones PostgreSQL aún no están conectadas. El hook por defecto sigue siendo parcial; no equivale a paridad. Los handlers tampoco están conectados a rutas HTTP. El servidor expone health/readiness y no está listo para recibir jugadores.

## Fases restantes

1. Completar la comparación de reglas con el SQLite original usando fixtures, incluyendo redondeos y orden de sorteos aleatorios.
2. Construir servicios de aplicación por acción, con transacciones, bloqueos, ledger, idempotencia y outbox.
3. Completar rutas HTTP de mercado, Adsgram/Monetag, pagos Stars, administración general y MGR; conectar los workers al ciclo de ejecución.
4. Completar el ciclo de preparación legacy y la proyección pública del estado; después montar el adaptador HTTP de animales y extender el middleware/rutas al resto del juego, manteniendo intacto el contrato de la Mini App.
5. Añadir pruebas de rollback, replay, concurrencia, locks entre jugadores, contratos frontend y carga/soak.
6. Hacer un ensayo de importación aislado y reconciliar todos los saldos antes de pedir autorización para cualquier migración real.

El servicio Railway nuevo se mantiene sin despliegue hasta que haya un backend funcional con rutas, servicios y pruebas completas. La instancia PostgreSQL permanece aislada. No se ha importado ningún jugador ni se ha hecho cutover.
