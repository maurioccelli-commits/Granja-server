# Guía provisional de consumo físico — Heritage, parcela P-001

**Estado:** propuesta técnica para simulación; no aprobada todavía como consumo definitivo ni cargada al almacén. Esta guía parte del plantín establecido que ingresa próximo a su primera cosecha; no modela establecimiento previo.
**Fecha de elaboración:** 16-12-2026.
**Parcela de referencia:** 101 m², 42 plantas Heritage.
**Tiempo de juego:** 1 día = 1 mes; 12 días = 1 año de juego.
**Objetivo:** convertir referencias agronómicas publicadas en cantidades simples y auditables para el MVP, sin presentar estimaciones como mediciones exactas.

## 1. Agua de riego

### Fuente y referencia

Oregon State University Extension, *Growing Raspberries in Your Home Garden* (EC 1306), indica que una plantación establecida requiere normalmente 1–1,5 pulgadas de agua por semana durante la temporada de crecimiento. La necesidad varía según vigor, etapa, suelo y clima; recomienda riego por goteo y mantener húmeda la zona radicular sin encharcar.

University of Minnesota Extension, *Irrigation and nutrient management for raspberries*, aporta otra referencia por longitud de hilera: 27 galones/día por cada 100 pies de hilera para una plantación madura en suelo franco arenoso, frente a 18 galones para una plantación nueva. Advierte que suelo y madurez cambian la necesidad.

### Conversión para 101 m²

- 1 pulgada de agua sobre 101 m² = aproximadamente **2.565 litros por semana**.
- 1,5 pulgadas = aproximadamente **3.848 litros por semana**.
- Equivalente mensual orientativo (4,345 semanas): **11.150–16.720 litros por mes activo**.

Como un día de juego representa un mes, el rango mensual equivalente puede utilizarse como referencia para cada mes en que el cultivo requiera riego. No se debe aplicar automáticamente durante los 12 días: el ciclo comienza con plantas establecidas y próximas a producir, pero la duración de la temporada activa y la región/clima aún no están definidos. La lluvia efectiva debe descontarse del requerimiento bruto; si no existe dato de lluvia en el MVP, se puede usar lluvia cero como supuesto explícito de simulación, no como consumo real universal. La cifra semanal es una referencia agronómica de campo; el almacén y el simulador deben operar con el total mensual agregado.

**Unidad de almacén recomendada:** litros de agua.
**Regla simple propuesta:** calcular por superficie cultivada y mes activo; restar lluvia efectiva cuando el sistema meteorológico exista. Usar riego localizado por goteo como método base. La necesidad de agua se evalúa desde el ingreso al juego, con prioridad durante fructificación y cosecha; no se crea una etapa de espera preproductiva.

## 2. Fertilizante: nitrógeno real y producto comercial

### Fuente y referencia

University of Minnesota Extension publica para frambuesa primocane establecida una referencia de **3 onzas de nitrógeno real por cada 10 pies de hilera y por año**. Es una referencia de mantenimiento anual para una plantación establecida, no una dosis de establecimiento ni una instrucción para retrasar la primera cosecha. La recomendación se adapta de Oregon State University Extension. OSU también explica que la masa de fertilizante comercial depende del porcentaje de nitrógeno indicado en su etiqueta y recomienda dividir las aplicaciones.

### Geometría provisional para poder calcular

La longitud total de hileras de P-001 no está definida. Para no fingir que conocemos el trazado, se propone únicamente como supuesto de cálculo:

- 3 hileras.
- 14 plantas por hilera.
- 2 pies entre plantas.
- 13 intervalos por hilera: 26 pies por hilera.
- Longitud total: **78 pies de hilera**.

Con esa geometría, la referencia de 3 oz N/10 pies produce:

- Nitrógeno real anual: 23,4 oz = aproximadamente **663 gramos de N**.
- Si se usa fertilizante 16-16-16 (16% N): 663 / 0,16 = aproximadamente **4,14 kg de producto al año**.
- Si se usara urea 46-0-0 (46% N): 663 / 0,46 = aproximadamente **1,44 kg de producto al año**.

Son productos alternativos, no cantidades que se suman. No se elige todavía una formulación definitiva: el análisis de suelo, el producto disponible y la etiqueta pueden cambiar la dosis. La recomendación de nitrógeno no significa que la planta necesite la misma masa de fertilizante completo de cualquier marca.

**Unidad de almacén recomendada:** kg de producto comercial, con su composición registrada; internamente conservar gramos de nutriente real.
**Regla simple propuesta:** definir una formulación base para el MVP y aplicar el presupuesto anual en dosis divididas, vinculadas a las necesidades del cultivo establecido. No fijar meses universales ni reiniciar una fase de establecimiento: la primera aplicación se integra al ciclo productivo ya iniciado y las siguientes se activan según el desarrollo que represente el motor. No mezclar fertilizantes alternativos ni sumar nitrógeno dos veces.


## Geometría de parcela usada para los cálculos

La parcela estándar está definida en el proyecto con 101 m² y 42 plantas Heritage. La distribución de referencia documentada para dimensionar la parcela es de **3 hileras × 14 plantas**, con **2 pies (0,6096 m) entre plantas** y **8 pies (2,4384 m) entre centros de hileras**. La referencia compacta está respaldada por OSU Extension para frambuesa primocane-fruiting y por University of Minnesota Extension.

El módulo geométrico con márgenes de media separación ocupa aproximadamente 8,5344 × 7,3152 m = **62,42 m²**, dentro de los 101 m² disponibles. Quedan aproximadamente 38,58 m² para circulación, accesos y bordes. No se ha fijado la forma exacta ni la orientación cardinal de la parcela. El detalle y las operaciones están en [GEOMETRIA_PARCELA_HERITAGE_P001.md](GEOMETRIA_PARCELA_HERITAGE_P001.md).

Para la recomendación de fertilización expresada por longitud de hilera, la longitud plantada entre la primera y la última planta es 13 intervalos × 2 pies = 26 pies por hilera, **78 pies lineales en total**. No sumar márgenes de parcela a esa longitud productiva.

## 3. Tratamientos fitosanitarios

No se fija una cantidad anual obligatoria por planta. El presupuesto UC Davis para manejo de enfermedades, insectos y ácaros es una partida económica de una explotación comercial de California; no proporciona una dosis universal por planta.

La cantidad de producto depende del problema detectado, producto autorizado, concentración y etiqueta. El volumen de caldo debe calibrarse según superficie, tamaño/densidad del cultivo y equipo pulverizador. La guía de calibración de equipos y la etiqueta del producto son las fuentes para cada tratamiento concreto.

**Unidad de almacén recomendada:** ml o g del producto específico, separado por producto y concentración.
**Regla simple propuesta:** consumo cero si no hay tratamiento programado; cuando exista una necesidad, crear una orden con producto, dosis de etiqueta, superficie tratada y volumen de caldo. No aplicar una dosis preventiva fija todos los meses.

## 4. Control de malezas

OSU describe el control de malezas en frambuesa mediante manejo de la franja de hilera, cultivo superficial y/o acolchado. La necesidad depende de presión de malezas y sistema de cultivo; no es una cantidad fija por planta.

Para P-001 se puede registrar como superficie máxima de referencia **101 m²**, pero el área realmente tratada debe ser la franja de cultivo o los sectores que requieran intervención. Con el supuesto de tres hileras de 26 pies, una franja de 6–12 pulgadas de ancho representa aproximadamente 3,6–7,1 m² de franja de hilera por intervención.

**Unidad recomendada:** m² tratados por evento; si se usa acolchado, kg o m³ del material según espesor.
**Regla simple propuesta:** programar sólo cuando haya necesidad. No cargar 101 m² completos por defecto ni convertir el costo de control manual del estudio UC Davis en una cantidad física de herbicida.

## 5. Herramientas y equipos

La reposición anual de las cuatro herramientas del simulador (riego, aplicador de fertilizante, pulverizador y tijera de cosecha) es una regla de diseño ya aplicada al presupuesto provisional. No representa el consumo físico de agua o fertilizante y no debe contabilizarse por planta.

La estimación minorista de 114,93 MGR para el kit es preliminar y debe verificarse con productos comparables. La vida útil de un año es una regla del juego, aunque algunos componentes reales de riego pueden durar más.

## 6. Cómo encaja con el ingreso al juego

El plantín entra establecido, con salud inicial del 100%, capacidad productiva inicial del 15% y primera cosecha próxima. Por eso:

- El agua y la vigilancia sanitaria comienzan desde el primer mes de juego, según necesidad.
- La cosecha se ejecuta cuando el fruto está maduro; no se espera un período de establecimiento.
- El fertilizante calculado aquí es el mantenimiento anual de una plantación establecida. Sus aplicaciones se distribuyen dentro del ciclo productivo, sin imponer meses fijos ni una etapa previa a la primera cosecha.
- Los fitosanitarios y el control de malezas siguen siendo condicionales.
- Las cantidades de esta guía son referencias para presupuestar y probar; no se convierten automáticamente en existencias hasta aprobarlas.

## 7. Resumen utilizable en el diseño

| Recurso | Referencia provisional para P-001 | Unidad | Cuándo consumir |
|---|---:|---|---|
| Agua | 2.565–3.848 L/semana; 11.150–16.720 L/mes activo | L | Meses activos, ajustado por lluvia |
| Nitrógeno real | 663 g/año, bajo el trazado supuesto de 78 pies | g de N | En aplicaciones divididas |
| Fertilizante 16-16-16 alternativo | 4,14 kg/año | kg de producto | Sólo si se elige esa formulación |
| Fitosanitarios | Sin dosis fija | ml/g por producto | Sólo ante tarea justificada |
| Control de malezas | Hasta 101 m² de parcela; franja estimada 3,6–7,1 m² | m²/evento | Sólo ante necesidad |
| Herramientas | 1 kit/año según regla actual del juego | unidades | Al inicio de cada año operativo |

## 8. Límites y decisiones pendientes

1. El trazado de tres hileras y 78 pies totales es una hipótesis para traducir la recomendación por longitud de hilera; no está aprobado como geometría física de la parcela.
2. La referencia de agua corresponde a plantaciones establecidas y a condiciones de cultivo de EE. UU.; no es una receta universal para Argentina ni para cualquier clima.
3. No se ha definido calendario de meses activos, lluvia, suelo, análisis nutricional ni formulación comercial del fertilizante.
4. Los tratamientos fitosanitarios y el control de malezas son condicionales; no deben consumirse automáticamente.
5. La dosis anual de nitrógeno es para plantas establecidas y productivas; no debe interpretarse como una fase de establecimiento previa a la primera cosecha.
6. Estas cantidades físicas no se derivan directamente del costo anual de 187,21 MGR. Primero se definen cantidades y eventos; después se les asignan precios documentados.
7. No modificar aún los costos ni el simulador con estos valores. La guía es una propuesta para revisión y evita que el desglose contable actual se confunda con stock físico.

## 9. Fuentes

- Oregon State University Extension Service, *Growing Raspberries in Your Home Garden*, EC 1306: https://extension.oregonstate.edu/catalog/ec-1306-growing-raspberries-your-home-garden
- University of Minnesota Extension, *Irrigation and nutrient management for raspberries*: https://extension.umn.edu/agriculture/specialty-crops/commercial-fruit-production/raspberry-farming/irrigation-and-nutrient-management-for-raspberries
- Oregon State University Extension Service, *Growing Raspberries* (PDF): https://extension.oregonstate.edu/sites/extd8/files/documents/12281/growingraspberries.pdf
- Oregon State University Extension Service, *Growing berries on the Oregon Coast: Raspberries and blackberries*: https://extension.oregonstate.edu/catalog/em-9180-growing-berries-oregon-coast-raspberries-blackberries
- UC Davis / UC Cooperative Extension, *2023 Sample Costs to Produce and Harvest Fresh Market Raspberries, Primocane Bearing – Central Coast Region*: referencia económica para el presupuesto, no para dosis físicas universales.
