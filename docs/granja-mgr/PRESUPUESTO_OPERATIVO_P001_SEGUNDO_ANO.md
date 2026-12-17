# Presupuesto operativo de referencia — parcela P-001, segundo año

**Estado:** estimación de trabajo; no es una tarifa aprobada ni un gasto ya cargado al simulador.
**Mercado de referencia:** Estados Unidos, California Central Coast como benchmark agrícola.
**Parcela:** 101 m² = 0,024957 acres; 42 plantas Heritage.
**Conversión contable:** 1 USD = 1 MGR virtual.
**Fuente agronómica:** UC Davis / UC Cooperative Extension, *2023 Sample Costs to Produce and Harvest Fresh Market Raspberries, Primocane Bearing – Central Coast Region*, tabla de Production Year 2. El estudio describe una explotación comercial grande y prácticas de California; la escala por superficie es una referencia, no una factura exacta para una parcela pequeña.

## 1. Costos variables de referencia escalados a 101 m²

Se usa el costo por acre de la tabla del segundo año multiplicado por 0,024957 acres.

| Rubro del estudio | USD/acre | Escala P-001 (MGR) |
|---|---:|---:|
| Riego por goteo | 922 | 23,01 |
| Fertilización (dos programas) | 827 | 20,64 |
| Manejo de enfermedades, insectos y ácaros | 811 | 20,24 |
| Liberación de ácaros depredadores | 704 | 17,57 |
| Control manual de malezas | 336 | 8,39 |
| Asesor fitosanitario (PCA) | 140 | 3,49 |
| **Subtotal benchmark escalado** | **3.840** | **95,85** |

La tabla incluye costos de materiales y servicios de una operación comercial, no solo productos comprados. En el juego se deben mapear las tareas a nuestro equipo de cuatro trabajadores sin duplicar la mano de obra: no volver a cargar como servicio externo una labor ya cubierta por los trabajadores asignados. Los 704 USD de ácaros depredadores son una estrategia específica del estudio, no un insumo obligatorio; se mantiene como referencia separada y no se debe aplicar automáticamente.

## 2. Herramientas y equipos

Estimación minorista previa para reposición anual del kit simplificado:
- Equipo de riego: 72,51 MGR.
- Aplicador de fertilizante: 11,97 MGR.
- Pulverizador: 17,47 MGR.
- Tijera de cosecha: 12,98 MGR.
- Total orientativo: 114,93 MGR.

Estos importes no proceden de la tabla agrícola UC Davis. Son una estimación de compra minorista y deben verificarse con proveedores y especificaciones equivalentes. Además, el modelo aprobado de vida útil de un año se aplica a las cuatro herramientas del juego; el estudio UC Davis indica que algunos componentes de riego pueden durar varios años. Para la simulación se mantiene la regla de juego acordada hasta que se decida cambiarla.

## 3. Presupuesto provisional para el simulador

Para evitar duplicar partidas, el presupuesto base excluye los servicios de asesoría y la liberación de ácaros depredadores, que no son obligatorios en el MVP. Incluye agua, fertilización, manejo fitosanitario y malezas:

| Partida | MGR/año |
|---|---:|
| Agua | 23,01 |
| Fertilizantes | 20,64 |
| Tratamientos fitosanitarios | 20,24 |
| Control de malezas (material/servicio de referencia) | 8,39 |
| Reposición de herramientas (estimación minorista) | 114,93 |
| **Total provisional** | **187,21** |

El subtotal alternativo si se incluye liberación de ácaros depredadores asciende a 204,78 MGR. La asesoría PCA agregaría 3,49 MGR si se incorpora como servicio separado. No sumar automáticamente ambas opciones al escenario base.

**Corrección de la estimación conversacional anterior:** el total 201,73 MGR no era consistente con la suma de sus propias partidas redondeadas. Esta versión reemplaza esa cifra y distingue los elementos opcionales. La cifra provisional de trabajo para el escenario simplificado es 187,21 MGR/año.

## 4. Ejemplo de resultado económico con participación aprobada del 10%

A modo de sensibilidad, si el año produjera 105 kg adultos vendidos a 9,105 MGR/kg:
- Ingreso bruto: 956,025 MGR.
- Costos operativos provisionales: 187,21 MGR.
- Excedente antes de participación laboral: 768,815 MGR.

Con un fondo laboral hipotético del 20% del excedente:
- Fondo de los cuatro trabajadores: 153,763 MGR.
- Participación individual: 38,44075 MGR.
- Beneficio restante del propietario: 615,052 MGR.

El 20% sigue siendo un escenario de comparación, no una regla aprobada. Tampoco se afirma que el segundo año alcance los 105 kg: la curva de producción del segundo año debe cerrarse por separado.

## 5. Reglas de uso

- No volver a cobrar la parcela ni los 42 plantines ya adquiridos.
- No cobrar los mismos servicios como mano de obra externa y como consumos de trabajadores internos.
- Mantener cada precio, cantidad y fuente identificados por separado.
- Tratar el escalado por superficie como benchmark inicial; los envases mínimos y costos minoristas pueden elevar el costo efectivo de una parcela pequeña.
- No convertir este presupuesto provisional en una tarifa definitiva ni en un gasto de producción real sin validación. La participación laboral aprobada es 10% de la ganancia neta operativa positiva, distribuida en partes iguales entre cuatro trabajadores (2,5% para cada uno).
- Los importes son Falso MGR en simulación; no afectan tokens ni saldos reales.

## Fuentes

- UC Davis / UC Cooperative Extension, estudio 2023 de costos de producción de frambuesa, tabla de Production Year 2: https://coststudyfiles.ucdavis.edu/uploads/pub/2023/12/15/23raspberry-fullfinal-dec2023.pdf
- Resumen oficial de UC ANR sobre el estudio: https://ucanr.edu/blog/strawberries-and-caneberries/article/2023-cost-production-fresh-market-raspberries-now
