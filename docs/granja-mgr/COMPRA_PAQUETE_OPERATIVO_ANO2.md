# Compra del paquete operativo del segundo año — simulador web

Fecha: 2026-12-16  
Rama: `feature/granja-mgr-independent-game-20261216`

## Comportamiento implementado

El simulador local permite comprar el paquete operativo anual de P-001 una vez que se completa el primer año de bienvenida.

La compra:
- Se habilita únicamente al completar el día 12.
- Cuesta 187.21 Falso MGR, según el presupuesto provisional vigente.
- Requiere saldo suficiente; si no alcanza, no realiza ningún débito.
- Se ejecuta una sola vez por simulación. Los clics repetidos no vuelven a cobrar.
- Descuenta el saldo con precisión de nueve decimales.
- Registra el gasto acumulado y cinco líneas contables en el ledger/actividad: agua y riego (23.01), fertilizantes (20.64), tratamientos fitosanitarios (20.24), control de malezas (8.39) y reposición de herramientas/equipos (114.93 MGR). Las cinco líneas suman 187.21 MGR y se debitan en una única compra.
- Representa la adquisición anual conjunta de agua, fertilizantes, tratamientos fitosanitarios, control de malezas y reposición de herramientas.

## Qué no hace todavía

- El desglose anterior es contable: no representa litros, kilos, unidades físicas ni existencias de almacén. Las cantidades y presentaciones comerciales aún deben definirse; por tanto, no se habilita todavía el control de stock ni el bloqueo de labores por falta de insumos.
- No automatiza las labores ni el calendario productivo del segundo año.
- No inicia cosechas del segundo año: la curva de producción de ese ciclo no está cerrada.
- No calcula todavía una liquidación real del 10% laboral. La regla aprobada permanece: 10% de ganancia neta operativa, dividido en cuatro participaciones iguales del 2.5%; si no hay ganancia positiva, no hay reparto.
- No conecta con API, PostgreSQL, Telegram ni token real. Todo ocurre en localStorage del navegador.

## Regla económica preservada

`ganancia_neta_operativa = ventas - costos_operativos`

`fondo_laboral = max(ganancia_neta_operativa, 0) × 0.10`

Cada trabajador recibe 25% del fondo laboral (2.5% de la ganancia neta) y el jugador conserva 90% de la ganancia neta positiva.

## Criterios de aceptación

1. Antes del día 12, el botón de compra está bloqueado.
2. Al completar el primer año, se habilita si el saldo alcanza 187.21 MGR.
3. Con saldo insuficiente, no hay débito ni cambio de inventario.
4. Con saldo suficiente, se descuenta exactamente 187.21 MGR y se registra un gasto.
5. Una segunda pulsación no vuelve a cobrar.
6. El estado sobrevive a una recarga del navegador porque se guarda localmente.
7. La compra no implica que el segundo año productivo ya esté implementado.

## Presentación en almacén

La pantalla Almacén distingue la cobertura del primer año (incluida en bienvenida) de la compra requerida para el segundo. Tras la compra muestra “Compra registrada” y aclara que el desglose es contable, no un inventario físico. No se muestran cantidades disponibles ni se habilitan bloqueos de labores por stock hasta definir consumos por tarea y presentaciones de compra.
