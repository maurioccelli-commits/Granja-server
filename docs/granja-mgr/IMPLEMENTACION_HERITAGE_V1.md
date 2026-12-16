# Implementación inicial de especie — Frambuesa Heritage

**Estado:** perfil de referencia codificado; no habilita todavía el motor de producción ni cosecha.
**Rama:** `feature/granja-mgr-independent-game-20261216`

## Perfil versionado

Se incorpora `HERITAGE_V1` como primer perfil tipado del catálogo agronómico. Su `crop_code` es `raspberry`, el mismo identificador estable de `agronomy.crop_catalog` y del ruleset que consulta la operación de plantación:

| Parámetro | Valor de diseño |
|---|---:|
| Especie/variedad | *Rubus idaeus L.* — Heritage |
| Altura adulta de referencia | 2,00 m |
| Extensión adulta de referencia | 1,25 m |
| Producción adulta de referencia | 2,5 kg/planta/año |
| Plantas de parcela estándar | 42 |
| Superficie de parcela estándar | 101 m² |
| Producción anual estándar | 105 kg |
| Cosechas simplificadas | 8/año |
| Primera cosecha | rango 6–12 meses; punto medio 9 |
| Producción plena | rango 18–24 meses; punto medio 21 |
| Vida natural de diseño | 10 años |

Los puntos medios se usan como valores de referencia de diseño, no como promesas biológicas universales. La cifra de 105 kg/año es el valor estándar de parcela ya definido; el reparto entre ocho cosechas no se presume uniforme.

## Separación entre referencia e individuo

El perfil de variedad no reemplaza el sorteo individual. La altura y extensión son referencias de adulto; no son límites sorteables individuales. El sorteo de tamaño máximo individual queda apagado hasta que se codifiquen sus rangos/distribuciones aprobados. No se deriva tamaño actual ni producción actual del mismo porcentaje.

## Seguridad funcional

El perfil no activa cosechas, inventario, ventas, envejecimiento automático ni efectos sanitarios. La curva progresiva exacta continúa sin aprobación suficiente para liquidar kilos por cosecha. La salud no se representa con un porcentaje ficticio; el indicador se mantiene deshabilitado hasta definir reglas medibles.

## Criterios de aceptación

- El perfil Heritage puede serializarse como datos estructurados.
- Los valores de parcela y planta son consistentes: 42 × 2,5 = 105 kg/año.
- Los puntos medios temporales se calculan desde rangos explícitos.
- Las pruebas verifican los parámetros y que los subsistemas incompletos permanezcan deshabilitados.
- No se habilitan otras especies por defecto.

## Próximo bloque técnico

Consumir este perfil desde el catálogo/API de lectura y presentar la ficha de jugador con valores de referencia y valores individuales solo cuando existan datos reales. Después definir el sorteo individual de tamaño y la salud con reglas explícitas antes de activar esos indicadores.

## Integración de lectura en la Mini App

Se expone `GET /api/catalog/heritage`, que serializa directamente el perfil `HERITAGE_V1` del backend. La Mini App Telegram consulta esta ruta después de autenticarse y presenta nombre de variedad, altura y extensión adultas de referencia, producción adulta por planta, cosechas simplificadas y ventanas temporales. Los valores no se duplican como constantes en JavaScript.

La ficha advierte que las referencias de variedad no son estadísticas actuales del ejemplar. Tamaño actual, producción actual y salud individual no se simulan ni se rellenan con porcentajes ficticios. La ficha aparece solo después de una respuesta válida del catálogo.


## Consistencia del identificador de catálogo

El campo `crop_code` del perfil tipado utiliza `raspberry`, coincidente con la clave única insertada por la migración inicial y consultada por `plant_heritage`. `Heritage` identifica el cultivar; no se inventa un segundo código de catálogo `raspberry_heritage` que no existe en la base de datos.


## Plantín establecido y trazabilidad del trasplante

La migración `0005_established_plantlet_provenance.sql` añade a cada plantación:

- `planting_material = established_nursery_plantlet`: declara que el ejemplar se adquiere como plantín ya establecido.
- `transplanted_at`: fecha/hora real de incorporación a la parcela.
- `nursery_generated_at`: fecha de generación en vivero, nullable cuando el dato no se conoce. No se estima ni se reconstruye a partir de la fecha de compra.

La API de plantación registra el material y la fecha de trasplante dentro de la misma transacción que crea la plantación y cohorte. La fase `establishment` de la cohorte se interpreta como adaptación postrasplante del plantín establecido; no representa germinación ni crecimiento inicial desde semilla. No se fija todavía cuánto dura esa adaptación.

El modelo de cohorte continúa agrupando las 42 plantas. No se afirma que existan aún 42 identidades individuales: la identidad por ejemplar, su edad biológica exacta y sus estadísticas individuales quedan para un bloque posterior. No se genera sorteo de tamaño ni porcentaje de salud/producción.

**Criterios de aceptación:** la migración impide que la fecha de generación en vivero sea posterior al trasplante; permite fecha de vivero desconocida; las nuevas plantaciones se marcan como plantín establecido; no se activa calendario, cosecha ni producción automática.


## Identidad individual de las plantas

La migración `0006_individual_plant_identity.sql` crea `game.plant_instances`. Cada ejemplar físico recibe un UUID estable y un ordinal único dentro de su cohorte. La operación de plantación crea los 42 registros individuales en la misma transacción que la plantación y la cohorte.

- El ordinal del 1 al 42 es únicamente un identificador estable; no expresa tamaño, calidad, rareza ni productividad.
- Los reintentos de la solicitud idempotente no duplican los ejemplares.
- La respuesta de plantación informa `individual_plant_records: 42`.
- La prueba de integración verifica exactamente 42 identidades, ordinales únicos del 1 al 42 y una sola creación bajo ocho solicitudes concurrentes.

Esta entrega implementa identidad, no mediciones agronómicas. No genera tamaño máximo individual, tamaño actual, producción individual, salud, edad biológica ni estados sanitarios. Tampoco activa sorteo, mortalidad, cosecha o calendario automático. Esos atributos requieren reglas específicas y se añadirán como datos medidos/versionados, sin confundirlos con el identificador del ejemplar.


## Consulta autenticada de plantas individuales

Se expone `GET /api/farm/plants`, protegido por sesión Bearer. La consulta parte del jugador autenticado y recorre únicamente su granja activa, la parcela estándar P-001 y su plantación activa; no acepta identificadores de granja o jugador suministrados por el cliente.

La respuesta incluye el total y, para cada ejemplar, UUID estable, ordinal, código de cultivo, nombre común, cultivar y fase de cohorte. La lista se ordena por ordinal. Si el jugador aún no tiene plantación activa, devuelve una lista vacía.

No se incluyen tamaño actual, tamaño máximo individual, producción actual, salud, edad biológica ni rendimiento individual porque esos datos todavía no están definidos/medidos. La ruta es de lectura y no modifica estado, inventario ni economía.

**Criterios de aceptación:** sin sesión válida responde 401; después de plantar Heritage devuelve exactamente 42 identidades distintas, ordinales 1–42 y metadatos de variedad correctos; no expone estadísticas agronómicas ficticias.
