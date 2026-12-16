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
