# Auditoría de idempotencia de operaciones económicas

Fecha: 2026-12-12
Rama: `work/postgresql-scalability`

## Alcance y límites

Revisión estática de `server.js` en la rama aislada. No se ejecutaron operaciones contra jugadores, wallets, TON, Telegram ni servicios Railway. No se modificó el flujo activo del juego. Esta auditoría identifica protecciones existentes y riesgos de solicitudes repetidas; no demuestra explotación en producción.

## Protecciones ya presentes

1. **Acciones ordinarias del juego:** `act()` envuelve la actualización del jugador en `BEGIN IMMEDIATE` / `COMMIT`. La escritura queda serializada en SQLite. Varias acciones también comprueban el estado resultante:
   - cosecha elimina la planta de la parcela;
   - misiones, bonus, racha y premios guardan marcas de cobro;
   - ayuda cooperativa registra cada ayuda dentro de la misma transacción;
   - anuncios reclaman un ticket de un solo uso y acreditan la recompensa dentro de la transacción.
2. **Telegram Stars:** `payments.charge_id` es clave primaria. `pagoUnico()` y los acreditadores específicos consultan ese identificador y escriben el beneficio y el pago en una transacción. Acelerador, agua, riego, animales, adornos, bienvenida y otros beneficios revisan el mismo identificador.
3. **Retiros MGR al cerrarse:** la transición de pendiente a pagado/rechazado, el asiento contable, el hash y el reembolso se ejecutan en una transacción. Se comprueba que el asiento original sea único y coincida con el importe. El hash pagado se vuelve a comprobar dentro de la transacción.
4. **Depósitos de comisión TON:** la verificación externa se realiza antes, pero la confirmación, consumo de crédito, débito MGR y cambio de estado se agrupan en una transacción; el cambio condicionado de estado debe afectar exactamente una fila.

## Riesgos que requieren corrección antes de escalar

### R1 — Conversión MGR: no hay clave de solicitud aportada por el cliente

En `convertirMgr()`, cada llamada crea una referencia nueva con UUID (`conv_<jugador>_<uuid>`). La transacción protege la contabilidad de cada llamada individual, pero no reconoce que dos llamadas HTTP con la misma intención sean el mismo intento. Si el jugador tiene semillas elegibles y margen en el límite diario, un doble toque o reintento puede convertir dos veces.

**Recomendación:** incorporar una clave de idempotencia estable por intento, guardada junto con el resultado. Misma clave + mismo jugador/operación/importe debe devolver el resultado anterior; misma clave con contenido distinto debe rechazarse. La clave y el asiento de conversión deben persistirse en la misma transacción. Mantener una referencia única en el libro contable como segunda defensa.

### R2 — Solicitud de retiro MGR: los reintentos pueden crear más de una solicitud

En `ton/retirar`, cada llamada genera un UUID nuevo (`mgr_<uuid>`). El saldo se descuenta correctamente dentro de cada transacción, pero dos solicitudes consecutivas válidas se interpretan como dos retiros distintos y pueden reservar saldo dos veces si hay saldo suficiente. No es doble pago on-chain automático, porque cada solicitud sigue el flujo de verificación/aprobación, pero sí puede generar solicitudes duplicadas y bloquear saldo adicional.

**Recomendación:** clave de idempotencia por intento de retiro; devolver el retiro ya creado ante reintentos. Añadir una protección de negocio para impedir retiros simultáneos equivalentes mientras haya una solicitud activa, o permitirlos explícitamente con una confirmación clara. No usar solo una restricción “un retiro pendiente por jugador” sin revisar el flujo de comisiones TON y las necesidades reales.

### R3 — Devoluciones Stars fallidas: quedan registradas como fallidas y requieren atención

Si el pago se recibió pero el beneficio ya no se puede aplicar, se reserva el `charge_id` en `payment_refunds` antes de llamar a Telegram. Esto evita que dos webhooks intenten devolver el mismo pago. Si Telegram falla, el registro pasa a `failed` y se crea una alerta; el webhook repetido no vuelve a intentarlo automáticamente. Hay herramientas administrativas de compensación, pero el reintento de devolución debe ser una operación explícita, auditada y segura.

**Recomendación:** crear un proceso de conciliación/reintento con estados claros, límite de intentos y revisión de la respuesta de Telegram. Nunca repetir una devolución a ciegas ni acreditar compensación y devolución para el mismo cobro.

## Casos de prueba aislados necesarios

1. Repetir dos veces la misma clave de conversión MGR en paralelo: una sola conversión, un solo débito de semillas, un solo asiento y mismo resultado devuelto a ambas solicitudes.
2. Repetir la misma clave de retiro MGR en paralelo: una sola solicitud y un solo débito de saldo.
3. Reutilizar una clave con importe o acción diferente: rechazo sin cambios contables.
4. Dos claves distintas del mismo jugador: comprobar la regla de negocio de retiros activos y los límites de conversión.
5. Repetir un webhook Stars con el mismo `telegram_payment_charge_id`: un solo beneficio.
6. Simular fallo de Telegram al devolver Stars: queda una sola devolución pendiente/fallida y no se acredita compensación automáticamente.
7. Provocar rollback en cada punto: saldo, libro contable, reserva, daily limit y outbox deben quedar todos juntos o ninguno.

## Decisión de migración

Estas garantías deben diseñarse desde el inicio en PostgreSQL, con restricciones únicas y transacciones. Para los flujos que producen notificaciones, el cambio económico y el registro de la tarea deben confirmarse juntos mediante outbox. La entrega de tareas sigue siendo al menos una vez: los efectos externos también necesitan claves idempotentes.

No conectar esta auditoría al servidor actual ni migrar datos hasta que los casos anteriores pasen en CI aislada y exista un plan probado de conciliación y recuperación.
