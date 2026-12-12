# Conciliación económica antes de migrar a PostgreSQL

## Objetivo

Demostrar en una copia aislada que los saldos visibles, los saldos reservados y el libro de movimientos cuentan la misma historia. Este control debe ejecutarse antes y después de importar datos, y después de pruebas concurrentes.

## Reglas que deben cumplirse

1. **Saldo reconstruible:** el saldo de cada jugador debe poder reconstruirse desde el saldo inicial y todos los asientos confirmados, sin depender de valores aproximados.
2. **Disponible y reservado:** cada reserva debe estar vinculada a una operación identificable. Una reserva activa reduce el disponible; una reserva liberada o liquidada deja de contarse como activa.
3. **Retiros:** cada retiro debe tener una única transición válida. Pendiente, pagado, rechazado y cancelado no pueden coexistir para el mismo retiro. Un retiro pagado debe tener asiento contable y referencia de liquidación verificable.
4. **Conversiones MGR:** cada conversión debe registrar origen, cantidad exacta, destino y referencia única. Las semillas de regalo administrativo deben permanecer fuera del saldo convertible.
5. **Precisión:** MGR en nano-unidades debe conservarse como entero exacto. No convertir a números decimales de JavaScript para cálculos o conciliaciones.
6. **Referencias únicas:** depósitos, pagos, retiros, conversiones, reembolsos y eventos externos deben impedir que una misma referencia económica se aplique dos veces.
7. **Sin movimientos huérfanos:** todo asiento debe apuntar a una operación existente; toda operación liquidada debe tener los asientos que exige su tipo.
8. **Sin cambios silenciosos:** ajustes administrativos deben identificar motivo, actor, fecha, valor anterior y nuevo, y asiento compensatorio cuando corresponda.

## Escenarios de prueba aislada

- Dos compras simultáneas que intentan gastar el mismo saldo.
- Dos conversiones simultáneas con la misma clave y con claves diferentes.
- Dos retiros simultáneos con el mismo intento y con intentos distintos.
- Rechazo de retiro y devolución de reserva exactamente una vez.
- Fallo entre reserva y confirmación, seguido de reintento.
- Repetición de webhook de pago o devolución.
- Importes grandes y valores superiores al límite de precisión numérica habitual.
- Semillas regaladas por administración frente a semillas obtenidas jugando.
- Reinicio del proceso mientras hay tareas externas pendientes.
- Importación repetida de la misma copia: debe detectarse y no duplicar movimientos.

## Informe de conciliación que se debe generar

Por jugador y por activo, comparar:

- saldo inicial importado;
- créditos confirmados;
- débitos confirmados;
- reservas activas;
- saldo disponible;
- saldo total reconstruido;
- diferencia (debe ser cero).

Además, comparar totales globales, cantidad de operaciones por estado, referencias duplicadas, operaciones huérfanas, valores fuera de precisión y semillas por procedencia.

## Condición para avanzar

No integrar ni migrar datos reales si existe cualquier diferencia no explicada. Las diferencias legítimas deben documentarse y resolverse mediante asientos de ajuste auditables, nunca editando saldos a mano para hacer coincidir el informe.

## Alcance actual

Este documento define los controles del piloto. No se ha ejecutado contra datos de jugadores, SQLite de Testnet ni Producción. No se ha conectado a Railway ni habilitado movimientos económicos reales.
