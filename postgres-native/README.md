# Mini Granja — backend PostgreSQL nativo

Este directorio es un backend nuevo, paralelo al servidor SQLite de `main`. No se importa `server.js`, no se abre SQLite y no se modifica la base real.

## Principios
- PostgreSQL es la única fuente de verdad del backend nuevo.
- El proceso HTTP es stateless: el estado durable vive en PostgreSQL.
- `pg.Pool` con límites explícitos y timeouts; pool pequeño por réplica y capacidad total calculada contra max_connections.
- Una acción económica del jugador se ejecuta dentro de una transacción con bloqueo de la fila de ese jugador (`SELECT ... FOR UPDATE`).
- Cada mutación acepta un UUID de idempotencia y guarda su resultado en la misma transacción.
- Efectos externos (Telegram, Stars, AdsGram, TON) se despachan mediante outbox, nunca dentro de una transacción reintentable.
- Tareas periódicas usan leases con vencimiento y fencing token en PostgreSQL, no timers locales como coordinación.
- No se activa escalado horizontal hasta que los endpoints sean stateless y los jobs estén coordinados.
- No se conectará ni importará la base de producción SQLite durante el desarrollo.

## Fases
1. Infraestructura PostgreSQL, health/readiness, migraciones y pruebas de concurrencia.
2. Modelo de jugador, progreso offline y motor económico con reloj/RNG inyectables.
3. Migración de mecánicas de granja, staking, cultivos, animales y recompensas.
4. Cooperativas, mercado, rankings, códigos, eventos, AdsGram/Monetag y pagos.
5. TON/MGR con procedencia de semillas y bloqueos de red; inicialmente bloqueado.
6. Compatibilidad HTTP con Mini App y Telegram, pruebas de contrato y comparación golden contra SQLite.
7. Ensayo de importación con snapshot aislado; sin cutover automático.

El servicio Railway se crea sin despliegue hasta que el backend tenga un conjunto funcional de rutas y pruebas. La instancia PostgreSQL existente se mantiene vacía y aislada durante esta fase.
