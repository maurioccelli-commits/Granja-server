# Simulador web — ficha de parcela y economía del segundo año

Fecha: 2026-12-16  
Rama: `feature/granja-mgr-independent-game-20261216`

## Cambios de interfaz

Se agrega una pantalla propia para la parcela P-001, accesible desde la navegación:
- 101 m², 42 plantas Heritage.
- Indicadores agregados de salud, capacidad productiva, producción acumulada y cosechas.
- Activos permanentes: parcela y plantas.
- Equipo básico de cuatro trabajadores asignado a la parcela.

Se amplía Economía para explicar el cambio al segundo año:
- Termina el paquete gratuito de bienvenida.
- El jugador compra los insumos y repone las herramientas/equipos necesarios.
- La parcela y las plantas no se recompran.
- Presupuesto provisional de referencia: agua 23.01; fertilizantes 20.64; tratamientos 20.24; malezas 8.39; herramientas 114.93; total 187.21 MGR.
- El 10% de la ganancia neta operativa se distribuye por igual entre cuatro trabajadores (2.5% cada uno); el jugador conserva el 90%.
- Si la ganancia neta operativa no es positiva, no hay participación ni deuda laboral.

## Ejemplo de referencia mostrado

Con 105 kg vendidos a 9.105 MGR/kg:
- Ventas: 956.025 MGR.
- Costos provisionales: 187.21 MGR.
- Ganancia neta operativa antes de participación: 768.815 MGR.
- Fondo laboral (10%): 76.8815 MGR.
- Cada trabajador: 19.220375 MGR.
- Jugador (90%): 691.9335 MGR.

Es un escenario ilustrativo de producción adulta completa, no una predicción ni una garantía de producción del segundo año.

## Límites explícitos

- Los importes son estimaciones de diseño; la lista de compras, cantidades y precios finales todavía debe calibrarse.
- La referencia de costos procede del estudio de UC Davis para frambuesa primocane en Central Coast de California (2023), escalado a 101 m², y de una estimación preliminar separada para herramientas. No representa una cotización nacional actual.
- El simulador sigue ejecutando solo el primer año. No se automatizan todavía compras, inventario, producción ni cobros del segundo año.
- No se deduce automáticamente el presupuesto de 187.21 MGR ni se paga todavía el fondo laboral en el ledger; la pantalla explica las reglas y muestra un ejemplo.
- Los valores individuales de cada planta no se inventan: la ficha usa indicadores agregados del lote.
- Todo continúa siendo simulación local en el navegador con Falso MGR; no conecta con backend, PostgreSQL, Telegram, TON ni token real.

## Criterios de aceptación

1. La navegación abre Mi granja, Parcela P-001, Economía, Almacén y personal, Actividad y Administración.
2. La ficha de parcela refleja día, kg y cosechas del estado local del primer ciclo.
3. Economía muestra claramente que el año dos deja de ser gratuito y que no se recompra la parcela ni las plantas.
4. La participación se calcula conceptualmente sobre ganancia neta operativa: 10% equipo / 90% jugador.
5. No se presenta el ejemplo de 105 kg como producción garantizada.
6. No se afirma que la liquidación del segundo año ya esté implementada.
