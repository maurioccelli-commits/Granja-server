# Simulador web del primer ciclo — Mini Granja MGR

**Estado:** prototipo web jugable para simulación económica inicial.  
**Rama:** `feature/granja-mgr-independent-game-20261216`  
**Entorno:** navegador; almacenamiento local mediante `localStorage`.  
**No es:** backend productivo, Telegram Mini App conectada, panel administrativo seguro ni ledger PostgreSQL.

## Qué permite probar

- Parcela de referencia P-001: 101 m², 42 plantas Heritage.
- Reloj manual de 12 días por año de juego.
- Ocho cosechas distribuidas en los días 1, 2, 4, 5, 7, 8, 10 y 12.
- Mercado simulado que compra toda la fruta a 9.105 MGR/kg.
- Saldo Falso MGR con redondeo a nueve decimales.
- Resumen económico, libro de ventas, inventario/personal informativos, registro de actividad.
- Panel administrativo local para avanzar un día, ejecutar el año o reiniciar la simulación.
- Persistencia del estado en el navegador para continuar después de recargar.

## Hipótesis explícita de la curva

Para producir una primera estimación, la capacidad de la parcela progresa linealmente desde 15% al inicio hasta 100% al final de los 12 días. La producción anual de referencia es 105 kg. Cada una de las ocho cosechas representa la producción media de capacidad entre los límites de su intervalo:

`kg_i = 105 × ((r_i + r_{i+1}) / 2) / 8`

donde `r_i = 0.15 + 0.85 × i / 8`.

El total anual del escenario de salud excelente es 60.375 kg. A 9.105 MGR/kg, el ingreso bruto estimado es 549.714375 MGR. Los importes de cada venta se redondean a nueve decimales antes de acreditarse.

Esta curva lineal y la distribución temporal son una **hipótesis de simulación**, no una curva agronómica aprobada ni una modificación de la regla de entrada productiva. Se usan para empezar a sacar cuentas y poder comparar escenarios.

## Límites deliberados

- No hay login ni autenticación administrativa: los controles son visibles en el navegador y no protegen datos de servidor.
- No hay API, PostgreSQL, worker, Telegram, wallet, TON, token real, depósitos ni retiros.
- Falso MGR es solo una simulación local; no es transferible ni convertible.
- El paquete de bienvenida cubre el primer año y no entrega saldo inicial.
- El escenario conserva salud al 100% y no simula enfermedades, deterioro, mortalidad ni escasez.
- Los consumos de agua, fertilizante y plaguicidas no se descuentan porque sus cantidades todavía no están calibradas.
- Los salarios y el reemplazo de herramientas no se liquidan en el primer año cubierto por el paquete.
- La interfaz presenta indicadores agregados; no modela todavía el crecimiento físico individual ni el motor completo de salud.
- Los datos pertenecen a un solo navegador y pueden borrarse al limpiar sus datos del sitio o usar otro dispositivo.

## Siguiente paso técnico

Validar el total de producción e ingresos con distintos perfiles de salud, revisar la curva con la decisión agronómica final y luego trasladar el cálculo a servicios Rust/PostgreSQL transaccionales. El panel administrativo de servidor deberá incorporar roles, permisos, auditoría y separación estricta entre simulación y producción antes de gestionar cuentas reales.
