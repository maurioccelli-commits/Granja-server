# Economía del segundo año y participación del personal — Mini Granja MGR

**Estado:** diseño de trabajo. Las reglas identificadas como propuestas o pendientes no están aprobadas.
**Rama:** `feature/granja-mgr-independent-game-20261216`
**Alcance:** simulador web de Falso MGR; no modifica economía real ni producción.

## 1. Punto de partida observado

La primera simulación anual terminó con:
- 42 plantas Heritage en parcela P-001 de 101 m².
- 8 cosechas y 60.375 kg vendidos.
- Precio de prueba: 9.105 MGR/kg.
- Ingresos brutos y saldo: 549.714375 MGR.
- Costos visibles al jugador: 0, porque el paquete de bienvenida cubrió el primer año.

Los 549.714375 MGR son ingresos brutos, no beneficio neto. El primer año no permite inferir rentabilidad ordinaria porque no liquidó consumos, reposiciones ni remuneración.

## 2. Activos que no se vuelven a comprar

Para el segundo año, si siguen en propiedad y en condiciones de uso:
- La parcela P-001.
- Las 42 plantas Heritage.

No se debe cobrar otra vez la compra de parcela ni los plantines originales. Una expansión o reemplazo futuro sí sería una operación diferente.

## 3. Costos operativos a considerar

Antes de calcular participación laboral, descontar:
1. Agua de riego.
2. Abonos y fertilizantes.
3. Plaguicidas y tratamientos fitosanitarios.
4. Reposición de los cuatro equipos/herramientas que terminan su vida útil anual: riego, aplicación de fertilizante, pulverización y cosecha.
5. Otros consumibles estrictamente necesarios que se incorporen al calendario, solo cuando estén definidos y cuantificados.

No inventar cantidades ni precios. Consumos, precios y durabilidad/costo comercial de herramientas siguen pendientes de calibración. La lista no incorpora un impuesto, alquiler de tierra ni costo financiero porque no están definidos para esta primera versión.

## 4. Participación del personal — regla aprobada

Se conserva la organización aprobada de cuatro trabajadores básicos por parcela:
- Riego.
- Fertilización.
- Aplicación de tratamientos.
- Cosecha.

Se reemplaza el salario fijo por participación variable: el conjunto de los cuatro trabajadores recibe el **10% de las ganancias** de la parcela, calculadas después de descontar los costos operativos no laborales. El jugador conserva el 90% restante del excedente. Para evitar circularidad contable, primero se descuentan los costos operativos no laborales y luego se calcula el fondo laboral:

`excedente_pre_participacion = ingresos_por_ventas - costos_operativos`

`fondo_laboral = max(excedente_pre_participacion, 0) * 0.10`

`participacion_individual = fondo_laboral / 4`

`beneficio_propietario = excedente_pre_participacion - fondo_laboral`

Si el excedente es cero o negativo, el fondo laboral es cero; no se crea deuda ni saldo negativo de salarios. Si el resultado es positivo, cada trabajador recibe una cuarta parte del fondo laboral.

El porcentaje aprobado es fijo: 10% del excedente positivo total. Los cuatro trabajadores comparten ese fondo en partes iguales: 2,5% del excedente para cada uno. La participación es proporcional, no una suma fija: si la ganancia es 10 MGR, el fondo laboral es 1 MGR y cada trabajador recibe 0,25 MGR; si la ganancia es 1.000 MGR, el fondo es 100 MGR y cada trabajador recibe 25 MGR. Si no hay ganancias positivas después de costos, no hay participación ni deuda laboral.

## 5. Reglas económicas de protección

- No volver a cobrar parcela ni plantines iniciales.
- No permitir que la participación laboral supere el excedente positivo disponible.
- No distribuir participación sobre ingresos brutos.
- Registrar costos, participación y beneficio del propietario como movimientos separados y auditables.
- Redondear importes a nueve decimales y evitar aritmética de punto flotante para el ledger.
- Si falla una compra o una tarea por falta de insumos, no descontar el insumo ni generar producción atribuida a esa tarea.
- Mantener SIMULATION/Falso MGR completamente separado de cualquier saldo real.

## 6. Pendientes antes de habilitar el segundo año

1. Calibrar consumo de agua, fertilizantes y tratamientos para las 42 Heritage.
2. Definir precios de esos insumos y costo de reposición de los cuatro equipos.
3. Confirmar el comportamiento productivo del segundo año. La curva lineal 15%→100% del prototipo solo distribuyó la primera producción de prueba; no debe extrapolarse automáticamente como regla agronómica del segundo año.
4. Comparar porcentajes laborales posibles (por ejemplo 15%, 20% y 25%) con costos y producción; son escenarios de análisis, no decisiones.
5. Definir el porcentaje final y los criterios de aceptación.
6. Implementar la liquidación del segundo año en el simulador después de cerrar los parámetros anteriores.

## 7. Estado de implementación

Este documento registra el diseño de trabajo. El simulador actual sigue limitado al primer año, con costos de bienvenida cubiertos y sin liquidación de participación laboral. No se han modificado los cálculos ni el código del simulador para simular un segundo año.
