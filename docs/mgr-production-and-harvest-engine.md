# Motor de producción y cosecha MGR

**Estado:** especificación de diseño  
**Versión:** 0.1  
**Fecha:** 2026-12-15  
**Rama documental:** `feature/granja-mgr-core-model-20261215`

> Este documento define el comportamiento esperado del motor. No implica que estas reglas estén implementadas ni desplegadas. Las cifras marcadas como provisionales son parámetros de diseño y balance, no datos agronómicos confirmados.

## 1. Alcance

El motor conecta ejemplares, parcelas, cosechas, lotes de inventario y mercado. Debe procesar cientos o miles de ejemplares sin simular cada minuto y sin duplicar producción ante reintentos, reinicios o ejecuciones simultáneas.

Quedan fuera de este modelo por decisión de diseño: clima, suelo y sistema de manejo. No se incorporan como requisitos para cerrar esta primera versión.

## 2. Fuentes de verdad

Se distinguen dos niveles:

- **Ficha maestra del cultivo/variedad:** rendimiento anual operativo, número de cosechas por ciclo, curva productiva, edades de primera cosecha y plena producción, dimensiones de referencia y parámetros de conservación.
- **Ejemplar individual:** parcela, fecha de plantación, potencial físico asignado una sola vez, dimensiones actuales, edad, estado productivo, cosecha acumulada y versión de parámetros aplicada.

La tienda, parcelas, producción, almacenes y mercado deben consultar los mismos parámetros maestros. No se deben mantener copias divergentes de rendimiento o capacidad en cada pantalla.

## 3. Cálculo de producción por ejemplar

La producción anual estimada se calcula así:

`Q_anual = Q_max × R(edad)`

- `Q_max`: rendimiento anual operativo adulto definido para el cultivo.
- `R(edad)`: factor de desarrollo productivo entre 0 y 1.

Antes de la primera cosecha, `R = 0`. Al comenzar la producción se utiliza una rampa progresiva. Al alcanzar la plena producción, `R = 1`.

La rampa de ejemplo definida para prototipos es 15% en primera cosecha y progresión gradual hasta 100% en la edad de plena producción. Es una regla de balance configurable por cultivo, no una curva botánica universal.

La producción física y la producción no son la misma curva: el tamaño adulto no implica automáticamente plena producción.

## 4. Distribución anual en cosechas parciales

Cada cultivo tiene un número de cosechas por año de juego. Parámetros actuales de diseño:

| Cultivo | Cosechas/año |
|---|---:|
| Frambuesa Heritage | 8 |
| Zarzamora Tupi | 8 |
| Arándano Bluecrop | 6 |
| Grosella roja Rovada | 2 |
| Grosella negra Ben Sarek | 2 |
| Grosella blanca Blanka | 2 |
| Uchuva CORPOICA Andina | 8 |
| Agraz | 4 |
| Murtilla Red Pearl-INIA | 3 |
| Maqui seleccionado | 4 |
| Calafate | 4 |
| Saúco (*Sambucus australis*) | 3 |
| Lulo de Castilla | 6 |
| Curuba Momix | 6 |
| Granadilla | 6 |

La distribución uniforme es la regla inicial más simple:

`Q_cosecha = Q_anual / N_cosechas`

Ejemplo: frambuesa adulta, 2,5 kg/año y 8 cosechas: 0,3125 kg por ciclo. La suma de todos los ciclos nunca puede superar el presupuesto anual del ejemplar.

La distribución estacional desigual queda como mejora futura, condicionada a disponer de calendarios fiables para cada cultivo y región. No se simulará estacionalidad ahora.

## 5. Acumulación diaria y cosecha disponible

Cada ciclo de cosecha tiene:

- identificador de ciclo;
- fecha/hito de inicio y fin;
- presupuesto máximo de producción;
- cantidad acumulada como fruto maduro disponible;
- cantidad recolectada;
- cantidad perdida por demora, si corresponde;
- estado: programado, en desarrollo, disponible, cerrado.

Durante el intervalo productivo del ciclo, la cantidad madura se acumula gradualmente. La recolección no crea producción nueva: solo mueve cantidad ya acumulada desde la planta al inventario.

La cantidad recolectable nunca puede superar:
1. el presupuesto del ciclo;
2. el saldo anual disponible del ejemplar;
3. la cantidad madura pendiente en la planta.

La suma de lo recolectado, lo que permanece pendiente y las pérdidas debe reconciliar con la producción generada. No puede haber producción negativa ni duplicada.

## 6. Recolección pendiente y fruta en planta

La fruta madura que no se recolecta permanece en la planta durante un período limitado. Su calidad puede deteriorarse antes de la cosecha.

Este deterioro en planta es independiente del deterioro poscosecha del almacén:
- antes de recolectar, aplica la regla de permanencia en planta;
- después de recolectar, se crea un lote y comienza su edad poscosecha;
- la fecha original de cosecha no se reinicia al mover el lote entre almacenes.

Los plazos exactos de permanencia en planta por cultivo quedan **pendientes de calibración**. No se fijan días universales ni se reutilizan automáticamente las vidas útiles de almacén.

Si una cosecha vence en planta, la pérdida debe registrarse en el historial del ejemplar y de la parcela. No debe desaparecer sin asiento contable.

## 7. Inventario y lotes

Cada recolección crea un lote independiente con:
- ID de lote;
- cultivo y variedad;
- parcela y ejemplar de origen;
- ciclo de cosecha;
- cantidad inicial y cantidad disponible;
- fecha/hora de recolección;
- edad poscosecha y frescura;
- ubicación de almacenamiento;
- versión de reglas.

Los lotes de fechas diferentes no se fusionan automáticamente. Dividir un lote conserva su fecha, edad, frescura y origen. La venta reserva cantidad de forma transaccional para impedir doble venta.

La capacidad del almacén se mide en kg. Si no hay espacio para toda la cosecha, se permite cosecha parcial cuando la ventana y el estado del fruto lo permitan. No se elimina inventario silenciosamente.

## 8. Idempotencia, concurrencia y consistencia

El procesamiento diario debe ser idempotente: repetir la misma tarea para el mismo intervalo no puede volver a generar producción.

Requisitos técnicos:
- cada ejemplar/ciclo/intervalo procesado debe tener una clave única de idempotencia;
- guardar el último instante o intervalo procesado;
- actualizar presupuesto, acumulación y estado dentro de una transacción;
- bloquear o serializar actualizaciones concurrentes del mismo ejemplar;
- reintentos deben devolver el resultado previo, no crear un segundo asiento;
- operaciones de recolección deben validar saldo disponible y registrar el movimiento de forma atómica;
- guardar auditoría de cantidades generadas, recolectadas, perdidas y pendientes.

No se debe depender de que un proceso cron se ejecute exactamente una vez. Debe tolerarse retraso, reinicio y reintento.

## 9. Precisión numérica

No usar coma flotante binaria para saldos de producción o inventario.

Guardar cantidades en una unidad entera fija (por ejemplo, miligramos) o en una representación decimal exacta. Al distribuir un presupuesto entre ciclos, asignar el resto de unidades de forma determinista para que la suma de los ciclos sea exactamente igual al presupuesto anual.

La interfaz puede mostrar kg con decimales, pero el servidor debe conservar precisión exacta.

## 10. Relación con el mercado

La cosecha no cuenta como oferta vendida. Tampoco cuentan como oferta:
- frutos maduros aún en la planta;
- lotes almacenados;
- lotes listados pero no vendidos;
- ventas canceladas.

La oferta de mercado aumenta únicamente cuando la venta se completa. El precio se determina al momento de vender y según el mercado global del cultivo. La cantidad vendida debe liquidarse atravesando los tramos marginales de precio, sin ventaja por dividir operaciones.

## 11. Parámetros de cultivo actualmente usados

Rendimientos adultos operativos de trabajo:

| Cultivo | kg/ejemplar/año |
|---|---:|
| Frambuesa Heritage | 2,5 |
| Zarzamora Tupi | 3,8 |
| Arándano Bluecrop | 3,0 |
| Grosella roja Rovada | 4,5 |
| Grosella negra Ben Sarek | 2,1 |
| Grosella blanca Blanka | 4,5 |
| Uchuva CORPOICA Andina | 18 |
| Agraz | 1,0 |
| Murtilla Red Pearl-INIA | 1,1 |
| Maqui seleccionado | 2,0 |
| Calafate | 0,9 |
| Saúco (*S. australis*) | 3,0 |
| Lulo de Castilla | 8,0 |
| Curuba Momix | 16,0 |
| Granadilla | 35,0 |

Estos son valores operativos mixtos: algunos proceden de referencias varietales o de especie y otros son estimaciones provisionales para el juego. No deben presentarse como rendimiento garantizado ni como evidencia científica uniforme. Uchuva, lulo, curuba y granadilla requieren reconciliación adicional con los marcos de plantación y la evidencia por hectárea antes de declararlos definitivos.

## 12. Reglas de desarrollo y vida del ejemplar

- El potencial físico individual se asigna una sola vez al plantar.
- El potencial no se vuelve a sortear y el tamaño actual no puede superarlo.
- La curva física y la curva productiva son independientes.
- La primera cosecha puede ocurrir antes de la plena producción.
- No se introduce declive por envejecimiento en la primera versión.
- El ejemplar retirado conserva su historial; la reposición crea otro ID y reinicia edad y potencial.
- La parcela conserva su identidad y capacidad aunque se renueven ejemplares.
- No se simulan clima, suelo ni sistema de manejo en esta etapa.

## 13. Pruebas de aceptación

1. Procesar dos veces el mismo día/intervalo no duplica producción.
2. Procesar intervalos atrasados recupera la producción pendiente sin saltarse períodos.
3. Dos trabajadores concurrentes no generan dos veces el mismo ciclo.
4. La suma de cosechas parciales no supera el rendimiento anual del ejemplar.
5. La suma de unidades de precisión entre ciclos coincide exactamente con el presupuesto anual.
6. Recolectar reduce el fruto pendiente en planta y crea un lote por la misma cantidad.
7. Una venta no puede reservar o vender más cantidad que la disponible.
8. La fruta almacenada no aumenta la oferta de mercado hasta que se vende.
9. Dividir o trasladar un lote no reinicia su fecha ni frescura.
10. Las pérdidas por demora quedan auditadas y no desaparecen del balance.
11. Retirar y replantar un ejemplar no transfiere edad, potencial ni producción acumulada.
12. Una recolección parcial respeta la capacidad disponible del almacén.

## 14. Pendientes antes de implementación

- Definir duración exacta y calendario de los ciclos de cosecha por cultivo.
- Calibrar el tiempo de permanencia de fruto maduro en planta.
- Validar o ajustar rendimientos por ejemplar frente a densidad y rendimiento por hectárea.
- Definir si el año de juego tiene 365 días reales o una duración acelerada.
- Definir reglas de cosecha parcial cuando el almacén está lleno.
- Convertir los parámetros aprobados en datos versionados y pruebas automatizadas.

**Estado de implementación:** no implementado por este documento. Esta especificación no autoriza cambios en producción ni en la base de datos.


## 15. Planificación de ciclos y producción diaria

Para que el modelo funcione tanto con días reales como con un calendario acelerado, los ciclos se definen en tiempo de juego configurable, no mediante fechas rígidas incrustadas en el código.

Cada variedad tendrá:
- duración del año de juego;
- cantidad de ciclos anuales;
- pesos relativos de cada ciclo (todos iguales a 1 en la primera versión);
- inicio y fin de cada ventana;
- duración efectiva de acumulación dentro de la ventana.

Para la primera versión, las ventanas se distribuyen de manera uniforme durante el año de juego. La distribución de producción entre ciclos también es uniforme. Más adelante, los pesos podrán representar cosechas mayores o menores sin cambiar el motor.

### Fórmula por ciclo

`presupuesto_anual = Q_max × R(edad)`

`presupuesto_ciclo_i = presupuesto_anual × peso_i / suma(pesos)`

`acumulacion_diaria_i = presupuesto_ciclo_i / dias_efectivos_i`

Solo se acumula producción durante la ventana habilitada del ciclo. La cantidad madura pendiente aumenta cada actualización válida y se detiene al alcanzar el presupuesto del ciclo.

### Plantación a mitad del año

Un ejemplar no recibe producción retroactiva por ciclos que comenzaron antes de su fecha de plantación o antes de alcanzar la edad de primera cosecha. Solo participa en ciclos para los que ya es elegible. La parte de presupuesto que no pudo producirse por plantación tardía no se transfiere automáticamente a otros ciclos ni se duplica; se pierde como oportunidad de ese año, salvo que una regla específica del cultivo defina un ciclo posterior.

### Cálculo de días atrasados

El trabajador procesa el intervalo entre el último instante confirmado y el instante actual. Divide ese intervalo por los límites de ventanas de cosecha y aplica únicamente los segmentos no procesados. Si hubo una pausa de servicio, el sistema recupera los días pendientes dentro de las ventanas válidas.

### Cantidades y restos

Los presupuestos se guardan en unidades enteras (preferentemente miligramos). Si la división deja restos, se distribuyen de forma determinista entre ciclos, por ejemplo asignando una unidad adicional a los primeros ciclos hasta agotar el resto. Así la suma de presupuestos de ciclo coincide exactamente con el presupuesto anual.

### Ejemplo numérico

Ejemplar adulto de frambuesa:
- presupuesto anual: 2.500 g;
- ocho ciclos de igual peso;
- presupuesto de cada ciclo: 312,5 g;
- si la ventana efectiva de un ciclo dura 10 días, acumula 31,25 g por día;
- al terminar la ventana, la acumulación de ese ciclo no puede superar 312,5 g.

Los 10 días son un ejemplo matemático, no una duración aprobada para frambuesa. La duración real de las ventanas queda parametrizada y pendiente de calibración.

## 16. Secuencia transaccional de una actualización

1. Identificar ejemplares activos cuyo intervalo de procesamiento esté vencido.
2. Obtener el bloqueo lógico o transaccional del ejemplar.
3. Leer el último intervalo procesado y calcular solo el tramo nuevo.
4. Resolver edad, elegibilidad productiva y curva `R(edad)`.
5. Identificar las ventanas de cosecha que se cruzan con el intervalo.
6. Calcular acumulación limitada por presupuesto de ciclo y saldo anual.
7. Aplicar, si corresponde, deterioro del fruto maduro pendiente en planta.
8. Registrar cantidades generadas, perdidas y pendientes.
9. Avanzar el último intervalo procesado.
10. Confirmar todos los cambios en una sola transacción.

La clave de idempotencia debe identificar al menos ejemplar, ciclo e intervalo procesado. Si el mismo trabajo se repite, el sistema reconoce el asiento ya confirmado y no vuelve a producir.

## 17. Principios que no deben romperse

- La cosecha solo recoge fruto que ya existe como cantidad madura pendiente.
- El procesamiento diario no crea una cosecha completa de golpe si el ciclo requiere acumulación gradual.
- Un ciclo cerrado no vuelve a acumular.
- Un ejemplar plantado tarde no recibe cosechas anteriores a su elegibilidad.
- Los restos de precisión nunca desaparecen ni se redondean hacia arriba repetidamente.
- Una falla del trabajador no puede causar pérdida silenciosa ni duplicación.
- La suma de inventario, fruto pendiente en planta y pérdidas debe ser conciliable con la producción generada.


## 18. Interfaz de producción y cosecha

La experiencia del jugador se divide en una vista global de producción y una ficha de recolección por parcela. La interfaz es mobile-first y debe poder utilizarse cómodamente desde Telegram Mini App.

### 18.1 Resumen global

La pantalla de Producción muestra:
- kg de fruto en desarrollo;
- kg maduros listos para recoger;
- kg recolectados durante el día;
- capacidad libre total de almacenes;
- número de parcelas con cosecha pendiente;
- alertas ordenadas por urgencia.

Las cifras de ejemplo de prototipos son datos ficticios y no deben conectarse como valores reales.

### 18.2 Lista de cosechas pendientes

Cada tarjeta de cosecha muestra:
- cultivo y variedad;
- identificador de parcela;
- cantidad madura pendiente;
- estado de calidad;
- urgencia estimada;
- capacidad disponible para recibir la cosecha.

Orden predeterminado:
1. fruta con riesgo inminente de deterioro en planta;
2. fruta que ya pierde calidad;
3. fruta madura en condiciones normales;
4. cosechas todavía dentro de su ventana segura.

El jugador puede filtrar por cultivo o parcela. La prioridad recomienda una acción, pero no obliga al jugador a ejecutarla.

### 18.3 Ficha de recolección

La ficha muestra cantidad madura, espacio libre, cantidad máxima recolectable, calidad, acumulado anual del ejemplar/parcela y riesgo por demora.

Acciones:
- **Recoger todo:** solicita la cantidad recolectable completa.
- **Recoger una cantidad:** permite elegir una cantidad parcial dentro de los límites.

La cantidad sugerida se calcula como el mínimo entre fruto maduro pendiente y capacidad libre del almacén compatible. Si hay varios almacenes, se puede ofrecer selección de destino; el sistema no debe enviar automáticamente fruta a una cámara incompatible.

### 18.4 Validación al confirmar

El cliente no es autoridad. Al confirmar, el servidor vuelve a validar en una transacción:
- saldo maduro disponible;
- cantidad solicitada;
- capacidad libre real del destino;
- compatibilidad del almacén;
- estado del ciclo;
- ausencia de una recolección concurrente que haya consumido el mismo saldo.

La transacción descuenta la cantidad de fruto pendiente en planta, crea el lote poscosecha y aumenta la ocupación del almacén por la misma cantidad. Si cualquier paso falla, no se aplica ninguno.

### 18.5 Recolección parcial

Se permite recoger una parte de la fruta madura. El remanente continúa en planta con su edad y estado originales; no se reinicia el reloj por haber recogido otra parte del mismo ciclo.

La cantidad mínima y el incremento del selector deben corresponder a la unidad de precisión admitida por el inventario. La interfaz muestra:
- cantidad a recoger;
- cantidad que quedará en planta;
- espacio libre restante después de la operación.

La interfaz puede usar un selector visual, pero el servidor admite cantidades exactas y valida los límites.

## 19. Alertas y notificaciones

Tipos de aviso:
- próxima cosecha;
- cosecha disponible;
- riesgo de deterioro en planta;
- almacén casi lleno;
- almacén lleno;
- lote próximo a caducar;
- cámara averiada o fuera de condiciones.

Las alertas repetidas se agrupan por parcela y tipo para evitar enviar un mensaje por ejemplar. La Mini App mantiene el centro de alertas; Telegram puede recibir notificaciones agrupadas si el usuario tiene habilitado ese canal.

Las alertas informan y priorizan, pero no ejecutan cosechas, ventas ni traslados automáticamente.

## 20. Reglas de experiencia y seguridad

- No mostrar una cantidad como recolectable sin consultar el estado actual del servidor.
- Nunca permitir cosechar más de lo maduro ni más que el espacio libre.
- No descartar silenciosamente el excedente.
- No mezclar recolección con venta: recoger solo crea inventario.
- No contabilizar inventario como oferta del mercado hasta que se venda.
- No permitir que la interfaz reinicie edad o frescura de fruta pendiente.
- Toda recolección confirmada debe dejar un movimiento auditable de origen y destino.
- Si falla la operación, la interfaz conserva el estado previo y explica que no se confirmó.

## 21. Pruebas de aceptación de la interfaz y recolección

1. La vista global concilia con la suma de parcelas y ejemplares.
2. La cantidad recolectable nunca supera fruto maduro pendiente ni capacidad compatible libre.
3. Recoger todo con espacio suficiente deja cero remanente.
4. Recoger parcialmente conserva edad y estado del remanente en planta.
5. Dos confirmaciones concurrentes no pueden recoger dos veces la misma fruta.
6. Un fallo al crear el lote revierte el descuento de fruta en planta.
7. Un fallo al actualizar la capacidad revierte la creación del lote.
8. La recolección no incrementa la oferta vendida del mercado.
9. Las alertas repetidas se agrupan sin ocultar riesgos nuevos.
10. Una alerta no ejecuta acciones automáticamente.

**Estado:** especificación de interfaz y comportamiento; no implementada ni desplegada por este documento.


## 22. Alcance del módulo de almacenes y conservación

Este módulo define el comportamiento de inventario poscosecha, depósitos ventilados y cámaras especializadas. Es una especificación funcional para el diseño de Mini Granja MGR; no implica implementación, migración ni despliegue.

Objetivos:
- conservar lotes durante un plazo limitado;
- permitir que el jugador decida entre venta inmediata y almacenamiento;
- hacer posible la especulación de precios sin convertirla en una estrategia sin coste ni riesgo;
- evitar pérdidas súbitas o silenciosas por falta de espacio o averías;
- mantener trazabilidad desde la parcela hasta la venta.

Principios obligatorios:
1. Cosechar no equivale a vender ni aumenta la oferta ya vendida del mercado.
2. Cada cosecha crea uno o más lotes trazables.
3. La edad de la fruta comienza en la cosecha y nunca se reinicia por traslado, división, cambio de cámara o reparación.
4. La refrigeración ralentiza el deterioro; no rejuvenece ni conserva indefinidamente.
5. Solo se aplica el beneficio de una instalación cuando el fruto es compatible con su perfil de conservación.
6. La capacidad se controla en kg y se comparte entre los lotes asignados al mismo compartimento.
7. La falta de espacio nunca autoriza a borrar inventario ni a superar la capacidad.

## 23. Modelo de lote y trazabilidad

Cada lote debe conservar como mínimo:
- identificador único;
- cultivo y variedad/material vegetal;
- parcela y ejemplares de origen;
- fecha y ciclo de cosecha;
- cantidad inicial, cantidad disponible y cantidad reservada;
- fecha/hora de ingreso al almacén;
- edad poscosecha acumulada;
- frescura/estado comercial;
- instalación y compartimento actuales;
- historial de traslados y condiciones de conservación;
- estado: disponible, reservado, vendido parcialmente, agotado, caducado o en incidencia;
- versión de las reglas de deterioro.

La división de un lote crea identificadores hijos vinculados al lote de origen. Los lotes hijos heredan fecha de cosecha, edad, frescura y trazabilidad; nunca reciben una vida útil nueva. Una venta parcial descuenta únicamente la cantidad confirmada y deja el remanente con su historial intacto.

No se fusionan automáticamente lotes de fechas distintas. La interfaz puede agruparlos visualmente por cultivo y estado, pero debe conservar su identidad interna.

## 24. Asignación de cosecha y gestión de capacidad

Al confirmar una cosecha, el servidor determina la capacidad libre real y las instalaciones compatibles.

Orden de asignación automática:
1. compartimento compatible con mayor protección poscosecha y espacio suficiente;
2. otro compartimento compatible con espacio suficiente;
3. depósito ventilado, si admite ese fruto y queda espacio;
4. si no existe capacidad, la cantidad no recolectada permanece en planta, sujeta a su propio límite de cosecha y deterioro pre-cosecha.

La asignación automática nunca debe colocar un fruto en una cámara incompatible solo para liberar espacio. Si no hay destino compatible, se informa al jugador y se ofrece cosechar parcialmente hasta el límite de almacenamiento disponible.

El jugador puede seleccionar manualmente el destino entre instalaciones compatibles. La selección manual no puede anular los controles de compatibilidad, capacidad o estado operativo.

La reserva de capacidad y la creación del lote deben formar una sola operación transaccional. Dos cosechas simultáneas no pueden ocupar el mismo espacio libre. Si la operación falla, se revierte tanto la reserva de capacidad como la extracción de fruta de la planta.

Una cámara puede contener varios cultivos compatibles. La capacidad se comparte dentro de cada compartimento; cuando hay compartimentos independientes, cada uno tiene su propio límite y perfil. La capacidad total visible es la suma de los compartimentos, pero no implica que cualquier fruto pueda usar cualquier espacio.

## 25. Familias de cámaras y compatibilidad

La especialización se organiza por perfiles poscosecha, no por una cámara exclusiva para cada especie. Los valores de temperatura y duración que siguen son parámetros iniciales de diseño y deben considerarse provisionales cuando no exista evidencia específica para la variedad.

| Instalación/perfil | Cultivos admitidos inicialmente | Condición de diseño |
|---|---|---|
| Depósito ventilado | Frutos que toleren almacenamiento breve sin frío; compatibilidad definida por cultivo | Sin refrigeración; menor coste y mayor deterioro |
| Cámara de bayas | Frambuesa, zarzamora, arándano, grosellas | Perfil frío y humedad alta; referencia de trabajo 0–1 °C |
| Compartimento de frutos andinos | Agraz y, de forma provisional, maqui | Perfil propio; no asumir que todos los frutos andinos comparten idéntica tolerancia |
| Cámara de uchuva | Uchuva CORPOICA Andina | Perfil moderado; 6 °C como valor inicial de juego, no como óptimo varietal confirmado |
| Cámara subtropical | Lulo y curuba, con parámetros separados por cultivo | Perfil configurable; no tratar ambos frutos como si tuvieran idéntica sensibilidad al frío |
| Cámara de granadilla | Granadilla | Perfil templado; referencia inicial cercana a 10 °C |
| Zona de enfriamiento rápido | Recepción temporal de lotes recién cosechados compatibles | Reduce el tiempo inicial sin enfriar; no sustituye al compartimento de conservación |

Murtilla y calafate pueden utilizar un compartimento frío de bayas solo con su perfil de cultivo y duración correspondiente. Saúco puede entrar en una zona de enfriamiento rápido y luego en un perfil compatible; su duración para Sambucus australis sigue siendo de baja confianza. No se debe inferir compatibilidad por el solo hecho de que dos frutos sean pequeños.

La cámara modular avanzada puede ofrecer compartimentos con temperatura independiente. Esto permite alojar familias distintas sin imponer una condición térmica universal.

## 26. Vida útil inicial de balance

Los siguientes plazos son parámetros iniciales para prototipar el sistema. No representan una garantía científica por cultivar. La vida útil real depende de madurez, manipulación, enfriamiento y condiciones; el juego abstrae esos factores en perfiles simples.

| Cultivo | Depósito ventilado (días) | Cámara compatible (días) |
|---|---:|---:|
| Frambuesa Heritage | 2 | 4 |
| Zarzamora Tupi | 2 | 4 |
| Arándano Bluecrop | 7 | 14 |
| Grosella roja Rovada | 7 | 21 |
| Grosella negra Ben Sarek | 7 | 21 |
| Grosella blanca Blanka | 7 | 14 |
| Uchuva CORPOICA Andina | 7 | 18 |
| Agraz | 21 | 35 |
| Murtilla Red Pearl-INIA | 5 | 20 |
| Maqui seleccionado | 2 | 10 |
| Calafate | 5 | 18 |
| Saúco S. australis | 1 | 5 |
| Lulo de Castilla | 5 | 18 |
| Curuba Momix | 7 | 20 |
| Granadilla | 14 | 24 |

La confianza es desigual: existen referencias poscosecha razonables para varias especies, pero no siempre para el cultivar exacto del catálogo. Maqui y saúco S. australis son especialmente provisionales. Los valores podrán calibrarse sin cambiar la estructura del motor, mediante versiones de reglas.

## 27. Deterioro, traslados y frescura

Para la primera versión se adopta una aproximación lineal por tiempo equivalente. Cada tramo de tiempo consume una fracción de la vida útil correspondiente a la condición real del lote:

E = suma(días en condición / vida útil de esa condición)

frescura = 100 × max(0, 1 - E)

Donde E es la fracción acumulada de vida poscosecha consumida; los días en condición son el tiempo transcurrido bajo una instalación y perfil determinados; y la vida útil de esa condición es el plazo de referencia del cultivo bajo ese perfil.

El cálculo es acumulativo e irreversible. Al mover un lote, se cierra el tramo anterior y comienza otro con la nueva condición. No se recalcula el pasado como si la fruta hubiera estado siempre en la nueva cámara.

Estados comerciales iniciales:
- 100–90%: excelente;
- 89–70%: fresca;
- 69–50%: conservada;
- 49–30%: deteriorada;
- 29–1%: muy deteriorada;
- 0%: caducada y no vendible.

Los umbrales y descuentos comerciales son parámetros de balance, no mediciones fisiológicas. El motor debe conservar el valor continuo de frescura; los estados son etiquetas de interfaz.

Una cámara incompatible, apagada o averiada no concede el beneficio de conservación. La condición real se registra por tramos. La fruta no recupera frescura después de reparar la cámara. La reparación restaura el funcionamiento para el tiempo futuro.

El enfriamiento rápido puede modelarse inicialmente como un atributo de recepción que selecciona el perfil de conservación aplicable desde el ingreso. No hace falta simular minutos individuales en la primera versión, pero sí registrar si el lote entró en la ventana de enfriamiento definida para su cultivo.

## 28. Averías, mantenimiento y recuperación

Estados de instalación:
- operativa;
- mantenimiento próximo;
- averiada;
- en reparación.

Una avería genera alerta y cambia la condición de conservación desde el momento registrado. El sistema debe permitir trasladar lotes a otra instalación compatible si existe capacidad. No se destruye inventario de inmediato ni se reinicia su reloj.

Si no hay espacio alternativo, el lote continúa deteriorándose según la condición efectiva registrada. La interfaz muestra el riesgo y permite al jugador decidir. Los plazos de gracia, costes de reparación y probabilidad de avería quedan pendientes de calibración económica; no se fijan arbitrariamente en esta especificación.

El impago de mantenimiento no elimina la cámara ni destruye los lotes. Puede degradar su eficiencia o llevarla a un estado de servicio limitado, con aviso previo y reglas visibles. La transición debe ser gradual y auditable.

## 29. Costes y decisión de conservar o vender

Los costes se separan para evitar cobrar dos veces por el mismo consumo:
- inversión inicial de construcción/compra;
- mantenimiento fijo por período;
- energía variable por tiempo de funcionamiento y perfil térmico;
- coste adicional por manipulación o enfriamiento, si el juego decide incorporarlo;
- coste variable por kg únicamente si representa un servicio distinto de la energía.

No se asignan importes monetarios definitivos hasta contrastarlos con la economía ya existente del juego. Las capacidades iniciales de referencia para las instalaciones siguen siendo 100 kg (depósito ventilado), 300 kg (cámara pequeña), 1.000 kg (industrial) y 2.500 kg (avanzada); son escalones de diseño, no tamaños comerciales obligatorios.

La decisión económica compara el ingreso neto de vender ahora con el ingreso neto esperado de conservar y vender después:

beneficio_almacenamiento = ingreso_futuro_neto - ingreso_venta_inmediata

El ingreso futuro debe considerar precio de mercado al vender, frescura y descuento comercial, cantidad que sobreviva, energía, mantenimiento imputable y manipulación. La inversión inicial se amortiza a lo largo de su vida útil y no se carga íntegramente a cada cosecha.

La interfaz puede mostrar una simulación orientativa, nunca prometer un precio futuro. El mercado puede bajar mientras el jugador almacena; la fruta puede deteriorarse antes de que el precio se recupere.

## 30. Interfaz de almacén y ficha de lote

Vista general:
- capacidad total, ocupada y libre;
- ocupación por instalación y compartimento;
- lotes por cultivo y estado;
- alertas de caducidad, avería, incompatibilidad o falta de espacio;
- coste de funcionamiento del período;
- opción de ordenar por FEFO (vence primero) como orden predeterminado.

Ficha de lote:
- cultivo/variedad y parcela de origen;
- fecha de cosecha y edad poscosecha;
- cantidad inicial, disponible y reservada;
- frescura actual y estado comercial;
- instalación/compartimento;
- historial de condiciones y traslados;
- estimación de plazo restante bajo la condición actual;
- acciones permitidas: vender, trasladar, dividir o consultar historial.

FEFO es el orden predeterminado para sugerir qué lote vender primero, pero el jugador puede elegir otro lote. La selección manual no altera la edad ni la frescura.

La vista de cámara muestra perfil compatible, temperatura objetivo/real abstraída, estado operativo, capacidad, lotes alojados, mantenimiento y coste estimado. Las cámaras no requieren un menú principal independiente: se administran dentro de Almacenes.

## 31. Pruebas de aceptación del almacenamiento

1. Cada cosecha confirmada crea un lote trazable y no registra una venta.
2. La suma de cantidades disponibles, reservadas y vendidas parcialmente concilia con la cantidad inicial del lote.
3. Un lote no puede superar la capacidad del compartimento.
4. Dos ingresos concurrentes no pueden ocupar dos veces el mismo espacio.
5. La asignación automática solo elige instalaciones compatibles.
6. Si no hay espacio compatible, la cosecha no recogida permanece en planta y la interfaz explica el límite.
7. Dividir o trasladar un lote conserva fecha, edad, frescura e historial.
8. La frescura nunca aumenta por traslado, reparación o cambio de cámara.
9. Una cámara averiada deja de aplicar su beneficio desde el momento registrado.
10. Reparar una cámara no restaura la frescura perdida.
11. Un lote con frescura cero no puede venderse.
12. La venta parcial descuenta solo la cantidad confirmada.
13. FEFO ordena por vencimiento estimado, sin impedir la selección manual.
14. Una operación fallida revierte tanto el movimiento del lote como la reserva de capacidad.
15. Los costes de energía y mantenimiento no se duplican mediante un cargo por kg equivalente.
16. Los cambios futuros de vida útil quedan versionados y no reescriben silenciosamente el historial de lotes existentes.

**Estado:** especificación funcional de almacenes y conservación; parámetros de vida útil, perfiles y costes aún sujetos a calibración. No implementada ni desplegada.


## 32. Integración entre frescura y venta de mercado

El mercado de cada fruto sigue siendo independiente. El deterioro del lote afecta el ingreso comercial, pero no modifica la cantidad de kg que el jugador posee hasta que se vende o caduca.

Para una venta de un único lote:

precio efectivo por kg = precio de referencia × factor medio de mercado de la operación × factor de frescura del lote

El factor de frescura se toma del estado continuo del lote mediante una tabla de descuentos versionada. Los multiplicadores actualmente propuestos (1,00; 0,95; 0,85; 0,70; 0,50 y no vendible al 0% de frescura) siguen siendo parámetros de balance pendientes de aprobación.

Cuando una operación incluye varios lotes del mismo fruto:
- el servidor calcula una sola curva media de mercado para la cantidad total de la operación;
- aplica el factor de frescura correspondiente a cada lote a la parte de ingreso de ese lote;
- no depende del orden visual ni del orden de selección de los lotes;
- cada lote conserva su propio registro de cantidad vendida y frescura al momento de la operación.

Así se evita que reordenar lotes dentro de una misma venta cambie artificialmente el precio de mercado. La cantidad total vendida actualiza una sola vez la oferta efectiva del fruto. Una venta de otro cultivo utiliza su propio mercado y su propia curva.

La cotización previa de la interfaz es orientativa. Al confirmar, el servidor vuelve a calcular el mercado, la frescura, la cantidad disponible y las reservas. No se garantiza un precio futuro ni se acepta una cotización vencida como precio fijo.

## 33. Venta atómica, concurrencia y protección contra división artificial

La confirmación de venta debe ser atómica:
1. validar que los lotes existen y pertenecen al jugador;
2. validar cantidades disponibles y no reservadas;
3. validar que ningún lote está caducado;
4. reservar los kg seleccionados;
5. leer el estado vigente del mercado del cultivo;
6. calcular el factor medio de mercado para el volumen total;
7. calcular el ingreso por lote aplicando su factor de frescura;
8. acreditar el saldo y registrar los movimientos;
9. actualizar la oferta vendida del mercado exactamente una vez;
10. confirmar la transacción.

Si cualquier paso falla, se revierten reservas, saldo, inventario y oferta de mercado.

La curva aprobada es progresiva según la oferta acumulada frente a la demanda diaria, con factor mínimo 0,50 y máximo 1,30. Para evitar ventajas por fraccionar una venta, el factor medio debe representar el recorrido completo de la curva entre la oferta acumulada anterior y la posterior a la operación, no tomar solo el factor del primer kg.

Cuando la curva sea lineal dentro de un tramo, el factor medio equivale al promedio de sus extremos. Si la operación cruza el límite inferior de 0,50, el cálculo se divide en los tramos correspondientes. La misma cantidad vendida en una única operación o en varias operaciones consecutivas debe generar el mismo ingreso total, salvo cambios legítimos de jornada, demanda, frescura o reglas de mercado entre operaciones.

Dos ventas concurrentes del mismo fruto deben serializarse sobre el estado de mercado. Ninguna puede calcular su precio usando una oferta acumulada obsoleta y luego sobrescribir el resultado de la otra.

## 34. Pruebas de aceptación de venta con lotes almacenados

1. Vender fruta no cambia la fecha de cosecha ni el historial del remanente.
2. La fruta caducada no puede venderse, aunque exista demanda.
3. La frescura aplicada es la registrada al confirmar la venta.
4. Los lotes de un mismo fruto vendidos juntos comparten el factor medio de mercado de esa operación, pero conservan factores de frescura individuales.
5. Cambiar el orden de selección de lotes no cambia el resultado económico de una misma operación.
6. Fraccionar una misma cantidad en operaciones consecutivas, sin cambio de jornada ni de reglas, no crea una ventaja artificial por reiniciar la curva.
7. La venta actualiza la oferta del mercado una sola vez y solo después de confirmar el pago.
8. Una venta concurrente no puede vender dos veces el mismo inventario ni calcular contra un estado de mercado obsoleto.
9. Si falla el pago o el registro de mercado, el inventario reservado vuelve a estar disponible y no se registra la venta.
10. Una cotización previa no bloquea ni garantiza el precio al momento de confirmar.

**Estado:** integración funcional especificada; los multiplicadores de frescura y la calibración económica siguen siendo provisionales. No implementada ni desplegada.


## 35. Principios económicos de las instalaciones

El almacenamiento debe ser una inversión opcional y no un requisito para participar en MGR. Un jugador que venda inmediatamente debe poder desarrollar una actividad rentable. Las cámaras ofrecen flexibilidad comercial y reducen la velocidad de deterioro, pero agregan inversión, mantenimiento, energía y riesgo de mercado.

Principios:
1. No se fijan precios monetarios absolutos hasta contrastarlos con los precios, ingresos, costes y progresión ya existentes en la economía del juego.
2. La compra de una instalación es un gasto de capital de una sola vez.
3. El mantenimiento es un coste fijo periódico asociado a la instalación.
4. La energía depende de capacidad, perfil térmico, estado operativo y ocupación; no se cobra dos veces mediante una tarifa por kg que represente el mismo consumo.
5. Los costes de manipulación solo se incorporan si representan una acción distinta y comprobable.
6. La inversión se amortiza durante la vida económica de la instalación; no se carga íntegramente a cada lote.
7. No se debe obligar al jugador a mantener una cámara vacía encendida: podrá apagarla, pero dejará de ofrecer conservación refrigerada.
8. La falta de pago no borra la instalación ni destruye automáticamente el inventario; aplica las reglas graduales de servicio limitado y aviso definidas en la sección 28.

## 36. Estructura de costes y fórmulas

Coste operativo por período:

C_operativo = C_mantenimiento + C_energia + C_manipulacion

El coste de energía se modela como:

C_energia = dias_activos × (E_base + E_carga × ocupacion_relativa)

Donde E_base y E_carga son parámetros por tipo/capacidad de instalación y perfil térmico. La ocupación relativa es kg almacenados divididos por capacidad útil, limitada al intervalo 0–1. En una primera calibración se puede simplificar a un coste energético fijo por día de cámara activa si el modelo de carga agrega complejidad sin mejorar el balance.

Coste económico total del período:

C_total = C_operativo + C_amortizacion

C_amortizacion = coste_compra / vida_economica_en_periodos

La amortización sirve para analizar rentabilidad y comparar instalaciones. No tiene por qué aparecer como un débito adicional en el saldo del jugador si la compra ya se registró; la interfaz debe evitar contar el mismo capital dos veces.

Coste imputable por kg:

C_kg = C_total_imputable / kg_medios_conservados

Si la cámara está vacía, el coste por kg no se calcula como cero económico: se muestra el coste fijo del período y ocupación cero. Esto hace visible el riesgo de sobredimensionar.

## 37. Evaluación de rentabilidad y punto de equilibrio

Para cada decisión de almacenamiento se compara el resultado neto de vender ahora con el resultado neto esperado de conservar:

N_ahora = ingreso_venta_inmediata

N_almacenar = ingreso_futuro_esperado - energia - mantenimiento_imputable - manipulacion - perdidas_por_merma

ventaja_almacenamiento = N_almacenar - N_ahora

La cantidad futura vendible se calcula lote por lote, considerando deterioro, frescura y caducidad. No se presupone que toda la cosecha sobrevivirá.

El punto de equilibrio se alcanza cuando la mejora de ingreso comercial esperada compensa los costes adicionales y las pérdidas. La interfaz puede mostrar:
- ingreso estimado si vende ahora;
- ingreso bruto hipotético si vende después al precio indicado por el jugador;
- costes estimados del período;
- cantidad que podría seguir vendible según la proyección de deterioro;
- resultado neto estimado y diferencia respecto a vender ahora.

La proyección debe identificarse como escenario, no como promesa: el precio futuro puede caer o subir por la curva de mercado y la demanda; el lote puede deteriorarse más de lo previsto si cambia su condición de conservación.

No se recomienda comprar una cámara basándose únicamente en la capacidad nominal. La evaluación debe usar la ocupación promedio prevista, los días de uso, el volumen realmente cosechado y la frecuencia con la que el jugador puede vender.

## 38. Progresión económica de instalaciones

Se mantienen como capacidades nominales iniciales de diseño:
- depósito ventilado: 100 kg;
- cámara pequeña: 300 kg;
- cámara industrial: 1.000 kg;
- conservación avanzada: 2.500 kg.

La progresión de precio de compra y coste operativo no debe ser lineal con los kg. Las instalaciones grandes ofrecen economías de escala por kg cuando se utilizan bien, pero tienen un coste fijo total mayor y requieren un flujo de cosecha suficiente para justificarse.

Criterios de calibración:
- depósito ventilado: entrada económica, conservación breve y sin coste energético de refrigeración;
- cámara pequeña: primera inversión refrigerada; debe ser viable para un jugador con cosechas frecuentes de varias parcelas;
- cámara industrial: debe requerir producción sostenida y buena utilización de capacidad;
- conservación avanzada: inversión de largo plazo para operaciones de alto volumen, no compra temprana obligatoria.

La capacidad nominal no equivale a capacidad universal. El volumen útil para cada fruto depende de compatibilidad y compartimentos disponibles.

## 39. Escenarios de balance antes de fijar precios

Antes de asignar monedas a compra, energía y mantenimiento, se deben simular al menos estos perfiles:
1. productor pequeño que vende toda la cosecha inmediatamente;
2. productor pequeño que almacena solo una parte;
3. productor mediano que combina varias especies compatibles;
4. productor de gran volumen que mantiene una cámara industrial ocupada de forma frecuente;
5. jugador que compra una cámara grande y la mantiene subutilizada;
6. jugador que almacena durante una caída del precio y vende cuando el mercado se recupera;
7. jugador que espera demasiado y pierde parte o toda la cosecha por deterioro;
8. cámara averiada con posibilidad de traslado a otra instalación;
9. cámara apagada durante un período sin inventario;
10. jugador que alterna ventas inmediatas y almacenamiento para evaluar si el sistema crea una ventaja dominante.

Para cada escenario se registran ingresos brutos, coste operativo, amortización analítica, kg vendidos, kg caducados, frescura media, ocupación media y resultado neto. Las pruebas deben incluir varias jornadas, no una única venta aislada.

## 40. Indicadores de equilibrio y criterios de aceptación económica

Indicadores obligatorios:
- ocupación media y máxima por instalación;
- coste operativo por kg realmente vendido;
- porcentaje de fruta que caduca;
- porcentaje de lotes que obtiene una mejora neta por almacenamiento;
- diferencia entre ingreso neto de venta inmediata y almacenamiento;
- tiempo de recuperación de la inversión;
- proporción de jugadores que necesitan una cámara para mantener rentabilidad;
- ventaja económica por tamaño de instalación y por dividir operaciones.

Criterios:
1. La venta inmediata debe seguir siendo una estrategia viable.
2. El almacenamiento no debe garantizar ganancias por el mero paso del tiempo.
3. Una cámara vacía debe representar un coste visible si permanece activa.
4. Una instalación grande no debe ser automáticamente mejor para un jugador con poco volumen.
5. La cámara pequeña debe tener una función económica real y no quedar obsoleta al primer crecimiento.
6. La instalación avanzada debe ofrecer eficiencia a escala sin convertirla en una ventaja obligatoria.
7. La especulación debe ser posible, pero el deterioro y los costes deben poder neutralizar la subida de precio.
8. Los parámetros económicos se calibran contra la economía vigente del juego y se versionan.
9. No se introducen precios definitivos hasta disponer de un inventario fiable de ingresos, costes y precios de venta ya existentes.

**Estado:** marco económico y metodología de calibración definidos. Precios de compra, mantenimiento, energía y vida económica de cada instalación pendientes de contrastar con la economía actual del juego.


## 41. Mercado diario por fruto y presión de oferta heredada

El mercado MGR opera por separado para cada fruto, pero cada mercado es global y compartido por todos los jugadores. La demanda diaria se fija al comienzo de la jornada y las ventas completadas modifican el factor de precio marginal durante esa jornada.

Se mantienen las reglas aprobadas:
- el factor de mercado está limitado entre 1,30 y 0,50;
- la curva vigente es (F=\max(0.50,\min(1.30,1.30-0.40R)));
- el factor 1,00 se alcanza al vender el 75% de la demanda;
- al llegar al 200% de la demanda, el factor alcanza el mínimo 0,50;
- una venta grande atraviesa los tramos de la curva y no recibe un único factor para todos sus kg;
- el ingreso de una operación usa el promedio ponderado de los factores marginales realmente aplicados a cada tramo;
- dividir una venta no reinicia la curva ni otorga ventaja;
- solo las ventas completadas cuentan como oferta vendida.

Para evitar el reinicio artificial del precio al cambiar de jornada, cada fruto conserva una presión de oferta heredada.

Variables:
- (B_d): kg equivalentes de presión heredada al inicio del día d;
- (S_d): kg vendidos y liquidados durante el día d;
- (D_d): demanda diaria fijada para el fruto;
- λ: proporción de presión heredada que permanece al siguiente día.

El índice que alimenta la curva diaria es:
[
R_d=\frac{B_d+S_d}{D_d}
]

La presión que se arrastra al siguiente día considera la persistencia de la presión previa y la capacidad de demanda que quedó sin cubrir. Se define un parámetro de absorción η, provisionalmente 0,25:

[
B_{d+1}=\max(0,\lambda B_d+\max(0,S_d-D_d)-\eta\max(0,D_d-S_d))
]

El término de excedente agrega presión cuando las ventas superan la demanda. El término de déficit permite que parte de la demanda no atendida absorba presión heredada cuando las ventas quedan por debajo de la demanda. La persistencia λ y la absorción η son parámetros separados. Valores iniciales de simulación: λ = 0,80 y η = 0,25. Ninguno es definitivo.

Interpretación:
- si las ventas del día no superan la demanda, no se agrega excedente nuevo;
- si las ventas superan la demanda, el excedente se suma a la presión heredada;
- la presión existente se disipa gradualmente;
- no se reinicia el mercado a factor 1,30 por el mero cambio de fecha;
- si la presión llega a cero y no hay ventas, el factor puede volver al máximo de 1,30;
- cada fruto mantiene su propio estado B, sin transferir presión entre mercados.

La presión heredada es un indicador interno de saturación, no inventario físico de fruta ni una obligación de compra de NPC. No debe duplicarse como kg de ventas ni descontarse nuevamente de la cosecha del jugador.

La ecuación inicial sin término de absorción del déficit fue refinada: ignoraba la demanda no atendida y podía conservar presión incluso cuando el mercado tenía capacidad libre suficiente. La versión vigente es la ecuación con η descrita arriba; la fórmula anterior queda sustituida.

## 42. Demanda diaria específica por fruto

La demanda no será idéntica para los 15 frutos. Cada fruto tendrá parámetros propios:
- demanda externa de referencia;
- demanda comunitaria de referencia;
- jugadores activos efectivos de referencia;
- sensibilidad y límites de ajuste;
- versión de parámetros y fecha de vigencia.

Modelo inicial para simular la demanda:
[
D_i=D_{ext,i}+D_{com,ref,i}\sqrt{\frac{N_{efectivo}}{N_{ref,i}}}
]

Donde (N_{efectivo}) es el promedio de jugadores activos durante los últimos siete días. La raíz cuadrada permite que la demanda comunitaria crezca de forma sublineal y evita asumir que cada jugador nuevo duplica proporcionalmente el consumo del mercado.

La demanda externa representa compradores NPC y debe permanecer como componente base. La demanda comunitaria representa actividad de jugadores y puede variar con la población activa. Los valores de cada fruto, límites y calibración siguen pendientes de simulación; la fórmula es un modelo candidato, no una demanda ya cuantificada.

Reglas:
- calcular y fijar la demanda antes de abrir cada jornada;
- las ventas del día modifican el precio, no la demanda ya fijada;
- las compras de parcelas no incrementan demanda;
- las cuentas inactivas o creadas recientemente no incrementan por sí solas la demanda efectiva;
- los cambios de demanda entre jornadas deben suavizarse y quedar registrados;
- la demanda no puede crecer automáticamente en proporción 1:1 con la producción potencial.

## 43. Ejemplos numéricos de presión heredada

Con demanda diaria de 100 kg y λ = 0,80:

1. Sin presión previa y 180 kg vendidos: R = 1,80; el factor del último tramo es 0,58; la presión para mañana es 64 kg.
2. Con 40 kg heredados y 60 kg vendidos: R = 1,00; factor 0,90; presión para mañana 32 kg.
3. Con 40 kg heredados y cero ventas: R = 0,40; factor 1,14. Con λ = 0,80, η = 0,25 y demanda de 100 kg, la presión siguiente queda en 7 kg equivalentes: persiste, pero parte de la capacidad de demanda no utilizada la absorbe.
4. Con presión heredada cero y ventas de 50 kg: R = 0,50; factor 1,10; no queda presión para mañana.

Los factores corresponden a la fórmula vigente. La presión de mañana no se suma a las ventas históricas de hoy: es el estado inicial de la siguiente jornada y se usa una sola vez en su índice R.

## 44. Secuencia diaria y consistencia transaccional

Al abrir una jornada:
1. identificar el día lógico del mercado;
2. cargar el estado heredado de cada fruto;
3. calcular la demanda de cada fruto usando la población efectiva y los parámetros versionados;
4. fijar la demanda y el estado inicial de la jornada;
5. habilitar cotizaciones y ventas contra ese estado.

Al completar una venta:
1. bloquear o serializar el estado del mercado del fruto correspondiente;
2. validar disponibilidad, frescura, compatibilidad y cantidad;
3. calcular los tramos marginales desde el estado actual;
4. liquidar el ingreso y descontar inventario en una transacción atómica;
5. registrar kg vendidos y factores marginales;
6. confirmar la transacción.

Al cerrar la jornada:
1. calcular presión heredada siguiente por fruto;
2. persistir el cierre y sus parámetros;
3. impedir un segundo cierre del mismo día;
4. conservar un registro auditable de demanda, ventas, presión inicial/final y factor observado.

Una operación reintentada con la misma clave de idempotencia no puede contabilizarse dos veces. Las ventas simultáneas deben serializarse por fruto; dos jugadores no pueden obtener cotizaciones finales basadas en el mismo saldo previo y liquidarlas ambas como si fueran la primera venta.

## 45. Interfaz del mercado

La pantalla de mercado debe mostrar por fruto:
- demanda diaria fijada;
- kg vendidos hoy;
- porcentaje de demanda cubierto;
- presión heredada expresada como kg equivalentes;
- factor marginal actual;
- cotización estimada para una cantidad seleccionada;
- frescura y descuentos aplicables a los lotes seleccionados.

La presión heredada puede mostrarse como indicador de saturación, pero debe distinguirse de las ventas de hoy. La interfaz no debe revelar datos personales ni cantidades individuales de otros jugadores.

La cotización previa es informativa. Al confirmar, el servidor recalcula con el estado más reciente y devuelve el detalle de liquidación. Si el precio cambia entre cotización y confirmación, la interfaz debe mostrar el resultado final antes de confirmar o utilizar un mecanismo explícito de confirmación de precio.

## 46. Pruebas de aceptación del mercado

Probar al menos:
- mercado sin ventas ni presión heredada;
- ventas exactamente iguales a demanda;
- ventas por debajo y por encima de demanda;
- presión heredada con ventas cero;
- presión heredada combinada con ventas del día;
- varios días consecutivos de sobreoferta;
- varios días consecutivos sin ventas y recuperación gradual;
- dos o más jugadores vendiendo simultáneamente;
- venta dividida en varias operaciones frente a una sola operación equivalente;
- ventas de frutos distintos sin contaminación entre mercados;
- cambio de día y reintento del cierre diario;
- cambio versionado de demanda sin alterar retroactivamente jornadas cerradas.

Criterios:
1. El mercado nunca reinicia automáticamente a 1,30 solo por cambiar el día.
2. La presión heredada se aplica una sola vez por jornada y por fruto.
3. La presión no se convierte en una segunda venta ni en inventario físico.
4. Una venta dividida no mejora el precio frente a una operación equivalente.
5. La recuperación se produce gradualmente cuando cae la oferta.
6. La demanda diaria es fija durante la jornada y específica por fruto.
7. La venta y el inventario se actualizan de forma atómica.
8. Todos los cálculos pueden reconstruirse desde el registro de jornada y operaciones.

**Estado:** curva marginal aprobada; presión heredada y demanda sublineal documentadas como modelo de simulación inicial. El parámetro λ = 0,80, los valores de demanda por fruto y los límites de ajuste quedan pendientes de simulaciones de balance. Esta documentación no implica implementación ni despliegue.


## 47. Simulación normalizada de crecimiento de comunidad

Para validar la demanda sublineal sin inventar kg diarios, se utiliza primero una escala normalizada. Con N_ref = 10 jugadores activos efectivos, el multiplicador comunitario es:

| Jugadores efectivos | Multiplicador de demanda comunitaria |
|---:|---:|
| 10 | 1,000 |
| 50 | 2,236 |
| 100 | 3,162 |
| 500 | 7,071 |

Estos multiplicadores no son kg ni demanda total. La demanda total de cada fruto también incluye su componente externa y sus parámetros propios.

Ejemplo puramente ilustrativo, si para un fruto D_ext = 1 unidad y D_com,ref = 1 unidad, la demanda total normalizada sería 2,000; 3,236; 4,162 y 8,071 unidades respectivamente. La proporción 1:1 entre demanda externa y comunitaria es solo una demostración matemática y no está aprobada como configuración de ningún fruto.

Antes de fijar parámetros reales se debe simular cada fruto con distintas proporciones de demanda externa/comunitaria y diferentes niveles de jugadores activos. No se deben copiar los mismos valores absolutos entre frutos.

## 48. Recuperación de presión: comportamiento temporal

Con el parámetro de prueba λ = 0,80 y sin nuevo excedente, la presión heredada sigue esta trayectoria:

| Jornadas sin nuevo excedente | Presión restante respecto al inicio |
|---:|---:|
| 0 | 100,00% |
| 1 | 80,00% |
| 2 | 64,00% |
| 3 | 51,20% |
| 4 | 40,96% |
| 5 | 32,77% |
| 6 | 26,21% |
| 7 | 20,97% |

La tabla describe únicamente la disipación matemática del estado heredado. No representa una promesa de recuperación del precio en el mismo porcentaje, porque el factor de precio también depende de las ventas nuevas y de la demanda fijada para cada jornada.

Pruebas de sensibilidad requeridas antes de congelar λ:
- λ = 0,60: recuperación más rápida;
- λ = 0,80: caso base propuesto;
- λ = 0,90: recuperación más lenta.

Comparar para cada caso los días necesarios para salir del factor mínimo, volver a factor 0,90 y alcanzar factor 1,10, bajo distintas secuencias de ventas. No elegir el parámetro por intuición: registrar los resultados y comprobar que no premie el acopio abusivo ni castigue permanentemente un mercado tras una sola jornada excepcional.

**Estado:** ejemplos normalizados y protocolo de sensibilidad documentados. No se asignaron kg de demanda ni valores económicos absolutos.


## 49. Simulación comparativa de presión y recuperación

Se ejecutó una simulación normalizada con demanda diaria D = 1 unidad, sin asignar kg ni moneda. Se compararon tres valores de persistencia λ = 0,60; 0,80; 0,90 y se mantuvo η = 0,25 como absorción provisional de demanda no atendida.

Secuencia de estrés: ventas de 2D durante tres jornadas consecutivas, seguidas de ventas de 0,5D por jornada. La presión se inicia en cero. Se mide el factor medio ponderado de la venta diaria usando la curva marginal vigente y el estado heredado de cada jornada.

Resultados:
| Persistencia λ | Factor medio ≥ 0,90 | Factor medio ≥ 1,00 | Factor medio ≥ 1,10 |
|---:|---:|---:|---:|
| 0,60 | Día 6 | Día 7 | Día 7 |
| 0,80 | Día 8 | Día 9 | Día 10 |
| 0,90 | Día 11 | Día 12 | Día 14 |

Los días se cuentan desde el inicio de la secuencia completa; las tres primeras jornadas son de sobreoferta. El resultado muestra que 0,60 recupera con rapidez, 0,90 mantiene la saturación durante más tiempo y 0,80 ofrece un punto intermedio para continuar probando. Esto no convierte a 0,80 en valor definitivo.

La absorción η = 0,25 evita que la presión heredada ignore completamente la capacidad de demanda no utilizada. Debe probarse también con 0,10 y 0,40 para comprobar sensibilidad.

## 50. Escenarios de simulación por tamaño de comunidad

Los tamaños de comunidad 10, 50, 100 y 500 jugadores se utilizan como escenarios de escala, no como multiplicadores directos de producción ni como cantidades absolutas de demanda.

Para cada tamaño se ejecutarán combinaciones de jugadores activos efectivos, demanda externa y comunitaria por fruto, producción potencial, cosecha efectiva, porcentaje vendido, porcentaje almacenado, ventas de inventario anterior y presión heredada.

Escenarios mínimos de oferta respecto de demanda:
- 0,50D: oferta baja;
- 0,75D: oferta inferior a demanda;
- 1,00D: equilibrio;
- 1,25D: sobreoferta moderada;
- 1,50D: sobreoferta alta;
- 2,00D: sobreoferta severa.

Cada escenario se ejecutará por al menos 30 jornadas simuladas. Las ventas de fruta almacenada se incluyen en la oferta del día de venta, no en la jornada original de cosecha.

## 51. Decisiones de calibración tras la primera simulación

La simulación normalizada permite conservar λ = 0,80 como caso base de prueba, pero no permite fijar demanda en kg, precio de referencia ni rentabilidad monetaria. Tampoco permite concluir cuál tamaño de comunidad es económicamente sostenible sin los datos actuales del juego.

Se mantiene pendiente:
- inventario fiable de precios de venta y recompensas existentes;
- producción efectiva por fruto y por jugador activo;
- proporción de cosecha que suele venderse;
- parámetros de demanda externa/comunitaria por fruto;
- pruebas con acumulación de fruta almacenada;
- sensibilidad de λ y η;
- simulación de ingresos de jugadores pequeños, medianos y grandes.

**Estado:** primera simulación normalizada realizada y documentada. Se detectó y corrigió la omisión de absorción por demanda no atendida en la fórmula inicial de presión. λ = 0,80 y η = 0,25 permanecen como parámetros de prueba, no aprobados como definitivos. No se modificó código ni se desplegó el motor.


## 52. Simulación de escalamiento: oferta frente a demanda

Se compararon comunidades de 10, 50, 100 y 500 jugadores mediante unidades normalizadas. No se asignan kg, precios ni parámetros reales de cultivo. Para aislar el efecto del escalamiento se supone, solo en este ejercicio, una unidad de producción potencial por jugador y jornada.

Se fija un punto de referencia matemático en 10 jugadores: oferta potencial = 10 unidades; demanda externa = 9 unidades; demanda comunitaria = 1 unidad. La demanda comunitaria escala con la raíz cuadrada de jugadores efectivos respecto de 10:

`D_com(N) = sqrt(N/10)`

Se comparan tres arquitecturas para la demanda externa:
- Fija: `D_ext = 9`.
- Sublineal: `D_ext = 9 × sqrt(N/10)`.
- Lineal: `D_ext = 9 × N/10`.

La demanda total es `D = D_ext + D_com`. Los resultados son:

| Jugadores | Oferta potencial | Demanda externa fija | Demanda externa sublineal | Demanda externa lineal |
|---:|---:|---:|---:|---:|
| 10 | 10 | 10,00 | 10,00 | 10,00 |
| 50 | 50 | 11,24 | 22,36 | 47,24 |
| 100 | 100 | 12,16 | 31,62 | 93,16 |
| 500 | 500 | 16,07 | 70,71 | 457,07 |

La demanda total incluye el componente comunitario en todas las columnas. La columna “externa fija” mantiene nueve unidades externas; “externa sublineal” escala ese componente con raíz cuadrada; “externa lineal” lo escala proporcionalmente a la población efectiva.

Conclusión: la demanda comunitaria sublineal no puede sostener por sí sola una economía cuya oferta potencial crece linealmente con jugadores. Mantener fija también la demanda externa produce una divergencia extrema. Escalar la demanda externa linealmente mantiene una relación mucho más estable, pero no garantiza equilibrio: en este ejemplo la demanda queda ligeramente por debajo de la oferta para comunidades superiores a 10 jugadores.

**Importante:** la unidad por jugador, la proporción externa/comunitaria 9:1 y los tres modelos son supuestos de sensibilidad, no parámetros aprobados. El modelo real debe usar producción vendible efectiva, no asumir que toda la producción potencial se vende.

## 53. Presión de 30 jornadas bajo tres arquitecturas de demanda

Se aplicó la fórmula de presión documentada, con `λ = 0,80` y `η = 0,25`, oferta diaria vendida igual a una unidad por jugador y presión inicial cero. La demanda diaria se mantiene fija dentro de cada escenario. Se calculó el factor marginal inicial y el factor de la jornada 30.

| Jugadores | Arquitectura externa | Oferta/demanda | Factor día 1 | Factor día 30 |
|---:|---|---:|---:|---:|
| 10 | Fija, sublineal o lineal | 1,00 | 0,90 | 0,90 |
| 50 | Fija | 4,45 | 0,50 | 0,50 |
| 50 | Sublineal | 2,24 | 0,50 | 0,50 |
| 50 | Lineal | 1,06 | 0,88 | 0,76 |
| 100 | Fija | 8,22 | 0,50 | 0,50 |
| 100 | Sublineal | 3,16 | 0,50 | 0,50 |
| 100 | Lineal | 1,07 | 0,87 | 0,72 |
| 500 | Fija | 31,11 | 0,50 | 0,50 |
| 500 | Sublineal | 7,07 | 0,50 | 0,50 |
| 500 | Lineal | 1,09 | 0,86 | 0,68 |

Los factores se calculan con la curva marginal vigente y la presión heredada. En los escenarios fija y sublineal, el factor llega al mínimo desde la primera jornada porque la relación oferta/demanda ya supera 2. En el escenario lineal, no llega al mínimo en 30 jornadas, pero la presión acumulada reduce progresivamente el factor.

Esta prueba demuestra dos cosas:
1. La demanda externa no puede permanecer fija ni crecer solo con raíz cuadrada si la capacidad productiva agregada crece proporcionalmente al número de jugadores.
2. Incluso un pequeño excedente diario persistente termina deprimiendo el precio. Por eso no basta con que la relación inicial oferta/demanda parezca cercana a 1; hay que evaluar su estabilidad a largo plazo.

El ejemplo no demuestra que la demanda externa deba crecer exactamente en proporción lineal a N. Demuestra que su elasticidad debe aproximarse a la de la oferta vendida o que debe existir otro mecanismo económico explícito y verificable que explique la diferencia.

## 54. Acopio, ventas escalonadas y vida útil

El acopio no crea una segunda oferta al cosechar: la oferta de mercado aparece cuando el lote se vende. La fruta almacenada que se vende más adelante se contabiliza íntegramente en la jornada de esa venta, y conserva su edad y frescura originales.

Se comparan cuatro estrategias conceptuales:
- Venta inmediata: toda la cantidad cosechada que se decide vender entra en el mercado de esa jornada.
- Venta escalonada: el jugador distribuye las ventas en varias jornadas; cada tramo afecta el precio del día en que se liquida.
- Acopio y descarga: el jugador acumula lotes y luego vende un volumen concentrado. La descarga puede elevar la oferta diaria por encima de la producción corriente y llevar el factor al mínimo.
- Estrategia mixta: se vende una parte fresca y se almacena el resto; las ventas futuras combinan fruta de distintas edades, cada lote con su frescura propia.

Ejemplo normalizado de descarga: si la oferta diaria habitual de un jugador se representa como 1 unidad, vender en una jornada 1 unidad corriente más 1,5 unidades acumuladas equivale a 2,5 unidades de oferta en esa jornada. El mercado no debe tratar esas 2,5 unidades como si fueran ventas de días distintos. El lote acumulado puede tener además un multiplicador comercial de frescura menor y haber consumido capacidad y mantenimiento de almacenamiento.

Reglas de integridad:
- Cosechar, trasladar, almacenar o listar no incrementa las ventas acumuladas.
- La venta liquidada es el único evento que incrementa `S_d`.
- La cantidad vendida se registra una sola vez, con idempotencia.
- La cantidad que no se vende permanece en el lote, sujeta a capacidad y deterioro.
- Una descarga masiva atraviesa la curva marginal por tramos; no recibe un factor único favorable por dividirla en varias operaciones.
- FEFO puede ser el orden predeterminado de selección, sin impedir una selección manual válida.
- La cámara no reinicia la edad ni recupera frescura perdida.

La simulación cuantitativa definitiva del acopio requiere fijar por fruto vida útil, capacidad efectiva de almacenamiento, proporción de cosecha retenida y calendario de descarga. Los parámetros de conservación actuales son valores de diseño con distintos niveles de evidencia; no deben tratarse como equivalentes a una validación experimental para cada cultivar.

## 55. Decisiones de diseño y pendientes tras la simulación de escalamiento

Conclusiones que sí quedan respaldadas por las simulaciones normalizadas:
1. La demanda comunitaria con raíz cuadrada es un componente complementario, no una fuente suficiente de demanda para absorber una oferta que crece linealmente.
2. La demanda externa debe escalar con la actividad económica agregada o tener una regla explícita equivalente; mantenerla fija provoca saturación rápida.
3. La demanda externa lineal es una arquitectura candidata para la siguiente fase de pruebas, no una decisión definitiva ni una promesa de demanda ilimitada.
4. El balance debe basarse en jugadores activos efectivos, producción vendible y ventas reales, no en cuentas registradas ni parcelas compradas.
5. El acopio puede desplazar oferta entre jornadas, pero no debe crear ventas ni mejorar artificialmente el precio. La frescura, los costes y la capacidad limitan esa estrategia.
6. El factor de mercado debe evaluarse durante varias semanas, porque excedentes diarios pequeños pueden acumular presión.

Pendientes antes de fijar valores por fruto:
- recuperar el inventario económico real de Mini Granja y los precios/recompensas que ya existen;
- calcular producción diaria efectiva por jugador activo y por cultivo, considerando madurez y cosechas parciales;
- estimar qué fracción de la producción se vende, consume, conserva o queda sin cosechar;
- fijar una referencia de demanda externa por fruto y una elasticidad de escalamiento que pueda justificarse;
- simular 30 y 90 jornadas con variación de jugadores activos, ventas y acopio;
- repetir las pruebas para `λ` y `η`, y comprobar ingresos de jugadores pequeños, medianos y grandes;
- confirmar que los perfiles de conservación y costes de cámara no convierten el acopio en una ventaja dominante.

**Estado:** simulación comparativa normalizada documentada. No se han fijado kg de demanda, precios, ni coeficientes económicos reales. No se modificó código, SQL, base de datos, migraciones ni producción. El motor sigue siendo una especificación de diseño, no una implementación desplegada.


## 56. Auditoría documental de la economía existente de Mini Granja

Se revisó el código fuente de la rama `main` del repositorio `Granja-server`, en particular las constantes económicas de `server.js`, las funciones de cosecha y venta, el mercado P2P y las pruebas `test-economy.mjs` y `test-market.mjs`. Esta es una lectura estática del código; no se consultó la base de datos de producción ni se ejecutaron operaciones sobre jugadores reales.

### 56.1. Cultivos comunes: compra de semillas y recompensa de cosecha

El servidor define 25 cultivos comunes. La fórmula visible es:

`reward(i) = 120 × (i + 1)`

`gain(i) = 1,30 + 0,70 × i / 24`

`seedPrice(i) = round(120 × (i + 1) / gain(i))`

El índice `i` va de 0 a 24. El multiplicador nominal recompensa/precio de semilla aumenta progresivamente desde aproximadamente 1,30× hasta 2,00×.

| Cultivo | Precio semilla (🌾) | Recompensa base cosecha (🌾) | Recompensa/precio |
|---|---:|---:|---:|
| Zanahoria | 92 | 120 | 1,304× |
| Papa | 181 | 240 | 1,326× |
| Maíz | 265 | 360 | 1,358× |
| Tomate | 346 | 480 | 1,387× |
| Trigo | 424 | 600 | 1,415× |
| Lechuga | 498 | 720 | 1,446× |
| Cebolla | 569 | 840 | 1,476× |
| Pimiento | 638 | 960 | 1,505× |
| Calabaza | 704 | 1.080 | 1,534× |
| Sandía | 768 | 1.200 | 1,563× |
| Frutilla | 829 | 1.320 | 1,592× |
| Arveja | 888 | 1.440 | 1,622× |
| Pepino | 945 | 1.560 | 1,651× |
| Berenjena | 1.000 | 1.680 | 1,680× |
| Ajo | 1.054 | 1.800 | 1,708× |
| Remolacha | 1.105 | 1.920 | 1,738× |
| Rábano | 1.155 | 2.040 | 1,766× |
| Girasol | 1.203 | 2.160 | 1,796× |
| Uva | 1.249 | 2.280 | 1,825× |
| Durazno | 1.294 | 2.400 | 1,855× |
| Manzana | 1.338 | 2.520 | 1,883× |
| Cereza | 1.380 | 2.640 | 1,913× |
| Mango | 1.421 | 2.760 | 1,942× |
| Banana | 1.461 | 2.880 | 1,971× |
| Ananá | 1.500 | 3.000 | 2,000× |

El código aplica modificadores de cosecha y posibilidad de cosecha doble, por lo que los importes efectivos pueden variar. Esta tabla es la base nominal, sin eventos ni bonificaciones.

La relación recompensa/precio no equivale a rentabilidad neta: todavía deben descontarse agua, remedios, ampliación de parcelas, alimentación de animales y otros costes. Tampoco equivale a una venta de fruto por kg: la cosecha común acredita directamente 🌾.

### 56.2. Productos animales y pedidos

El código define estos valores base de venta directa por unidad de producto:

| Animal | Producto | Valor base (🌾/unidad) |
|---|---|---:|
| Gallina | Huevo | 7,5 |
| Oveja | Lana | 60 |
| Vaca | Leche | 75 |
| Cerdo | Trufa | 375 |
| Abeja dorada | Miel | 20 |

La venta directa multiplica esos valores por los modificadores activos y acredita 🌾. Los pedidos usan los mismos valores de referencia y aplican un bono de 10% sobre la venta directa, además de los modificadores. El sistema genera hasta 100 pedidos semanales por jugador y los pedidos solicitan productos de los animales que ese jugador posee.

### 56.3. Mercado P2P existente

El mercado P2P permite intercambiar recursos entre jugadores. Los tipos permitidos en el código son:
- 🌾;
- semillas;
- productos animales;
- agua;
- remedios.

No se permite intercambiar MGR ni TON en este mercado. Las pruebas automatizadas verifican explícitamente que la publicación de MGR sea rechazada.

Reglas observadas:
- comisión del 2% sobre el total pagado, descontada al vendedor;
- vencimiento de ofertas a las 72 horas;
- máximo de 10 ofertas activas por vendedor;
- máximo de 5 publicaciones por cada ventana de 10 minutos;
- cantidad máxima por operación de 1.000.000 unidades;
- precio unitario máximo de 1.000.000.000;
- reserva de inventario al publicar;
- restitución del remanente al cancelar o vencer;
- compras parciales;
- registro de publicación, compra y cancelación en el ledger;
- idempotencia de solicitudes y transacciones atómicas.

Este mercado permite que el precio de intercambio se forme entre jugadores, pero no representa demanda externa ni compra automática por NPC. Tampoco hay en este circuito una liquidación automática de frutos frescos MGR por kg.

### 56.4. Compras con Stars y otras fuentes/sumideros

El README documenta un precio por defecto de 50 Stars por un paquete de 10 semillas, configurable mediante variables de entorno. La tienda calcula los packs de los distintos cultivos de forma proporcional al precio en 🌾 de sus semillas.

El código también contiene fuentes y sumideros de 🌾 que deben contemplarse en el balance agregado, entre ellos:
- recompensa directa por cosechas comunes;
- venta de productos animales;
- pedidos de animales;
- recompensas de referidos, misiones, logros, calendario y eventos;
- compras de agua, remedios, semillas, niveles y otras mejoras;
- premios semanales y recompensas administrativas/promocionales, según configuración.

Por tanto, el saldo de 🌾 no se puede modelar únicamente como ingreso por vender fruta MGR. Antes de fijar precios de frutos hay que calcular el flujo neto de la economía común.

## 57. Consecuencias para el diseño del mercado de frutos MGR

La auditoría permite establecer las siguientes reglas de integración:

1. El mercado MGR de frutos es un circuito distinto del mercado P2P actual. No debe reutilizar suponer que los frutos son semillas o productos animales.
2. La unidad comercial de MGR será el kilogramo cosechado, con cantidades y conversiones de precisión definidas en el motor MGR; no se deben trasladar directamente las recompensas por cosecha común.
3. El precio de referencia por fruto debe calcularse frente a los costes y recompensas ya existentes, no fijarse aisladamente.
4. La demanda externa/NPC, la demanda de jugadores y las ventas P2P son fenómenos distintos. No contar una publicación P2P como venta ni como demanda satisfecha.
5. Los costes de almacenamiento, deterioro, mantenimiento y energía deben compararse con la alternativa de vender fruta inmediatamente.
6. No convertir automáticamente la cosecha MGR en 🌾 si el diseño previsto es remunerarla mediante el mercado MGR; evitar crear una fuente duplicada de moneda.
7. La comisión del 2% del P2P es una regla de ese mercado existente, no una decisión automática para el futuro mercado de frutos.
8. El mercado de frutos debe registrar precio, cantidad, cultivo, frescura, demanda y presión por jornada, de forma separada del ledger P2P.

**Límite de la auditoría:** la lectura estática confirma fórmulas y reglas del código, pero no informa cuántos jugadores venden, cuántos kg producen, cuántas 🌾 se generan o gastan realmente por día, ni el volumen de transacciones. Para esas métricas se necesita una consulta de solo lectura a datos agregados de producción, autorizada y sin exponer identificadores personales. No se debe inferir actividad real a partir de los archivos de pruebas.

**Estado:** economía base de código revisada y documentada. No se modificó código, SQL, base de datos, migraciones ni producción. La auditoría no ejecutó transacciones ni leyó datos privados de jugadores.
