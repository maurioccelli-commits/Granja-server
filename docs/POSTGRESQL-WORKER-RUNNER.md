# Ejecución segura de trabajos PostgreSQL

Rama: `work/postgresql-scalability`

## Qué se añadió

`src/jobs/worker-runner.js` ejecuta un trabajo que ya fue reclamado por la cola:
- Busca el manejador correspondiente al tema.
- Solo marca el trabajo como completado si el manejador termina correctamente y el trabajador conserva el bloqueo.
- Ante un error, registra el error mediante el callback y solicita un reintento con espera limitada.
- Si otro trabajador recuperó el trabajo, el trabajador anterior no puede completarlo ni reprogramarlo: el almacén rechaza el token antiguo.
- Un tema sin manejador no se descarta silenciosamente; queda sujeto al mismo circuito de reintentos y límite de intentos.

## Límite importante: mensajes externos

La cola garantiza entrega al menos una vez, no exactamente una vez. Si Telegram acepta un mensaje y el proceso se interrumpe antes de guardar la finalización, el mensaje podría repetirse en un reintento. Por eso no se activará el envío real hasta diseñar una estrategia idempotente por tipo de aviso, registrar resultados y aceptar explícitamente los casos donde Telegram no ofrece una clave de idempotencia.

## Validación

`scripts/postgres-worker-runner-test.js` cubre éxito, error temporal, manejador inexistente, agotamiento de intentos y pérdida del bloqueo. Estas pruebas usan un almacén simulado; complementan, pero no sustituyen, la prueba de integración PostgreSQL de la cola.

## Seguridad operativa

No está conectado a `server.js`, no programa tareas reales, no llama a Telegram, no requiere dominio público ni servicio Railway. No modifica SQLite, R2, Testnet o Producción.
