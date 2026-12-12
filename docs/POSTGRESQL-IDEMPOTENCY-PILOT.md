# Piloto de idempotencia económica PostgreSQL

## Estado

Implementación aislada en `work/postgresql-scalability`. No está conectada a las rutas del juego ni a ninguna base de datos de jugadores.

## Qué protege el prototipo

La tabla `operation_idempotency` conserva el alcance, la clave de solicitud, la huella de los datos solicitados y la respuesta final. La clave es única por alcance. La reserva de la clave, los cambios económicos y la respuesta quedan dentro de una misma transacción PostgreSQL.

- Repetir la misma clave y los mismos datos devuelve la respuesta ya guardada.
- Reutilizar una clave con datos distintos se rechaza.
- Si la transacción revierte, también revierte la clave; un reintento puede ejecutar la operación.
- Las cantidades económicas deben conservarse como enteros exactos (BIGINT en PostgreSQL y cadenas/BigInt en JavaScript al cruzar límites de precisión).

## Límites importantes

- La protección solo funciona cuando la aplicación entrega una clave estable para el mismo intento. Generar un UUID nuevo en cada toque no detecta el doble envío.
- La huella debe incluir los datos que cambian el efecto económico (jugador, operación, cantidad, activo/red y destino cuando corresponda), sin incluir secretos ni datos personales innecesarios.
- La función transaccional solo debe realizar operaciones de base de datos. No debe llamar a Telegram, TON, STON.fi ni otros servicios externos. Esos efectos se deben registrar en una bandeja de salida transaccional y procesar con reintentos e identificadores propios.
- La entrega de trabajos externos será al menos una vez; cada manejador debe ser idempotente. No se promete ejecución exactamente una vez de una llamada de red.
- Hace falta definir retención y limpieza de claves antes de producción. No borrar claves mientras un reintento válido todavía pueda llegar.
- Las respuestas guardadas deben excluir secretos y datos sensibles.

## Pruebas del piloto

El script `scripts/postgres-idempotency-test.js` prueba conversiones simultáneas, repetición de respuesta, clave reutilizada con importe distinto, rollback/reintento y dos solicitudes concurrentes del mismo retiro.

La primera ejecución detectó un error en el propio script: creaba dos veces la tabla de prueba `economic_test_ledger`. Se eliminó la creación duplicada. La corrección aún necesita una ejecución CI satisfactoria; no declarar el piloto aprobado hasta ver `POSTGRESQL_IDEMPOTENCY_OK`.

## Próximos pasos antes de integrar

1. Ejecutar el script corregido en PostgreSQL 16 aislado y revisar el resultado.
2. Ampliar pruebas con saldo insuficiente, dos claves diferentes para la misma operación, huella de jugador/importe/activo/destino, y restricciones del libro contable.
3. Definir la clave estable desde la interfaz/API y su ciclo de vida, sin confiar en UUID nuevo por reintento.
4. Diseñar outbox para notificaciones y efectos externos.
5. Conciliar saldos, reservas, libro contable y registros MGR/TON importados en una copia aislada.
6. Hacer migración gradual con copia verificable y plan de reversión.

## Seguridad de entornos

No se creó una base PostgreSQL en Railway, no se importaron datos reales, no se modificó el servidor activo y no se tocó Producción ni Testnet. Este piloto no autoriza despliegues, cambios de billeteras ni movimientos reales.
