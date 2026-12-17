# Calendario operativo provisional — Heritage P-001

**Estado:** propuesta para el MVP; no aprobada como calendario agronómico definitivo.
**Parcela:** 101 m², 42 plantas Heritage.
**Reloj:** 1 día de juego = 1 mes; 12 días = 1 año.
**Dependencia:** complementa `GUIA_CONSUMO_FISICO_HERITAGE_P001.md`.
**Principio:** programar labores por etapa fenológica y necesidad detectada, no por un clima ficticio ni por una fecha universal.

## 1. Calendario anual por etapas

El calendario se expresa como meses relativos del ciclo de juego. Los números son una propuesta de organización para el simulador, no fechas de calendario de una región concreta. El sistema debe poder desplazar las etapas según el calendario agrícola regional que se defina más adelante.

| Mes de juego | Etapa de referencia | Labores automáticas |
|---|---|---|
| 1 | Inicio de brotes / crecimiento vegetativo | Inspección de salud y humedad; primera aplicación fraccionada de nitrógeno; revisar herramientas y personal |
| 2 | Crecimiento de brotes | Riego según necesidad; inspección de malezas y sanidad |
| 3 | Desarrollo vegetativo | Riego según necesidad; control de malezas si corresponde |
| 4 | Desarrollo avanzado | Segunda aplicación fraccionada de nitrógeno; riego e inspecciones |
| 5 | Desarrollo y preparación floral | Riego según necesidad; inspección fitosanitaria |
| 6 | Botón floral / transición a floración | Riego; inspección de sanidad; preparar equipo de cosecha |
| 7 | Floración | Tercera aplicación fraccionada de nitrógeno; riego; inspección fitosanitaria |
| 8 | Cuajado y maduración inicial | Riego; inspección de sanidad y malezas; preparar cosecha |
| 9 | Cosecha | Riego según necesidad; cosecha automática cuando el fruto esté listo; venta del lote |
| 10 | Cosecha | Riego según necesidad; cosecha automática y venta; inspecciones |
| 11 | Cosecha tardía / cierre productivo | Riego según necesidad; cosecha automática y venta; inspección final |
| 12 | Cierre del ciclo / reposo relativo | Cierre de registros; revisión de herramientas y cobertura operativa; no aplicar fertilizante automáticamente |

**Importante:** Heritage es una variedad de frambuesa primocane de cosecha tardía. Fuentes universitarias describen la cosecha de primocane desde fines del verano hasta las heladas, y Penn State identifica a Heritage como una variedad que comienza a producir a comienzos de septiembre en su contexto regional. Por eso los meses 9–11 son una distribución de juego ilustrativa, no un calendario universal. La fecha real depende de región, clima y manejo.

## 2. Agua: tarea recurrente, no una dosis fija anual

La referencia física inicial para 101 m² es 2.565–3.848 litros por semana (1–1,5 pulgadas de agua), equivalente a unos 11.150–16.720 litros por mes activo si se usa 4,345 semanas por mes.

Regla de juego propuesta:
1. Durante el período activo (desde crecimiento de brotes hasta final de cosecha), el sistema evalúa necesidad de agua en cada mes de juego.
2. El volumen del mes se calcula desde la referencia por superficie.
3. Si existe dato de lluvia efectiva, se descuenta; si no existe, el simulador identifica expresamente el supuesto de lluvia cero.
4. No programar riego fuera del período activo como consumo automático. El sistema puede mantener una inspección de humedad.
5. Si falta agua o fondos, no ejecutar la labor, no descontar insumos y notificar al jugador.

No convertir una recomendación semanal en una única dosis mensual rígida sin conservar su equivalencia: el motor puede representar dentro del mes varios eventos de riego agrupados.

## 3. Fertilizante: tres aplicaciones de nitrógeno

La guía de University of Minnesota Extension, adaptada de OSU, recomienda para plantaciones establecidas de frambuesa primocane dividir el nitrógeno anual en tres porciones: al inicio del crecimiento de nuevos brotes, a fines de primavera/inicio de verano y durante la floración (septiembre/octubre en su región de referencia).

Para la hipótesis de geometría de P-001 (78 pies totales de hilera), la referencia de 3 oz N/10 pies/año equivale a aproximadamente 663 g de nitrógeno real al año.

Propuesta de distribución:
- Mes 1: 221 g de nitrógeno real.
- Mes 4: 221 g de nitrógeno real.
- Mes 7: 221 g de nitrógeno real.

Si se eligiera fertilizante 16-16-16, cada aplicación equivaldría aproximadamente a 1,38 kg de producto (total anual 4,14 kg). Esta equivalencia sólo sirve para esa formulación hipotética. No debe cargarse stock hasta elegir producto, etiqueta y método de aplicación.

## 4. Fitosanitarios: por necesidad detectada

- No existe consumo automático fijo por mes ni por planta.
- El sistema realiza inspecciones en los meses de crecimiento, floración y cosecha.
- Sólo genera una orden si se detecta una amenaza que justifique tratamiento y existe un producto autorizado para ese problema.
- La orden identifica producto, dosis de etiqueta, superficie, volumen de caldo y equipo requerido.
- Si no existe diagnóstico o tratamiento apropiado, no consume producto.

Para el MVP se puede simular la inspección y notificación, dejando la aplicación real condicionada a un catálogo mínimo de problemas y productos aprobados.

## 5. Malezas: inspección y tarea condicional

- Inspeccionar durante crecimiento vegetativo y antes/durante cosecha.
- Si la presión de malezas supera el umbral de juego, programar control sobre la franja realmente afectada.
- No asumir que se tratan los 101 m² completos en cada intervención.
- Si la tarea es manual, su costo de trabajo queda cubierto por la participación laboral aprobada; no volver a cargar el costo de un servicio comercial externo del estudio UC Davis.

## 6. Cosecha, lotes y venta

La cosecha se ejecuta cuando el sistema determina que el fruto está listo. El trabajador de cosecha crea un lote y el mercado simplificado compra toda la cantidad comercializable. La operación debe ser atómica e idempotente: no perder el lote ni acreditar dos veces si hay un fallo técnico.

El número exacto de cosechas y la distribución de kilos no se fijan en este documento. La demostración anterior de ocho cosechas y su curva lineal fue una simulación de interfaz, no un calendario agronómico definitivo.

## 7. Herramientas y trabajadores

- Mantener los cuatro trabajadores básicos por parcela: riego, fertilización, fitosanitarios y cosecha.
- La tarea sólo se ejecuta si el trabajador, equipo, insumo y fondos necesarios están disponibles.
- Si falta algún requisito, no consumir insumos y notificar al jugador.
- Herramientas: mantener la regla de juego actual de reposición anual hasta que se revise; no confundir vida útil del simulador con vida útil real de cada componente.
- La participación laboral total es 10% de la ganancia operativa positiva, repartida en partes iguales entre los cuatro trabajadores; no es un salario fijo mensual ni se genera deuda si no hay ganancia positiva.

## 8. Fuentes agronómicas

- University of Minnesota Extension, *Irrigation and nutrient management for raspberries*: tabla de dosis y calendario de nitrógeno para plantaciones establecidas primocane; https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/irrigation-and-nutrient-management-for-raspberries
- Oregon State University Extension, *Growing Raspberries in Your Home Garden*: hábitos de fructificación de variedades primocane y recomendaciones de cultivo; https://extension.oregonstate.edu/catalog/ec-1306-growing-raspberries-your-home-garden
- Penn State Extension, *Raspberry Production*: variedades primocane y comienzo de cosecha de Heritage en su contexto regional; https://extension.psu.edu/raspberry-production
- University of Maryland Extension, *Primocane Raspberry Season Extension Technology*: cosecha de primocane desde mediados de agosto hasta heladas y prácticas específicas para Heritage; https://extension.umd.edu/resource/primocane-raspberry-season-extension-technology

## 9. Pendientes antes de automatizar el calendario

1. Definir región/clima del mundo de juego o mantener el calendario como ciclo abstracto desplazable.
2. Confirmar geometría de las tres hileras y espaciamiento; el cálculo de nitrógeno depende de ello.
3. Elegir fertilizante comercial y método de aplicación.
4. Definir si la inspección fitosanitaria se simula con eventos probabilísticos sencillos o se deja como notificación manual del sistema.
5. Conectar cantidades y órdenes al almacén sólo después de aprobar estos supuestos.
6. No modificar el simulador ni el presupuesto de 187,21 MGR por este documento hasta reconciliar precios unitarios y consumos físicos.
