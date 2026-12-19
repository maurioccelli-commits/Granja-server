# Modelo de cultivo Heritage y reloj agrícola persistente

**Fecha:** 2026-12-16  
**Estado:** propuesta técnica para revisión; no convierte parámetros pendientes en decisiones aprobadas.  
**Ámbito:** primera versión del ciclo agrícola de frambuesa Heritage.

## 1. Objetivo

Definir un modelo mínimo, persistente y determinista para que las 42 plantas iniciales de frambuesa Heritage progresen aunque el jugador cierre Telegram o no vuelva a entrar durante varios días. El servidor es la autoridad del tiempo, las transiciones, las cosechas y los inventarios.

Este documento desarrolla el modelo de dominio, pero no autoriza todavía la creación de código Rust ni migraciones PostgreSQL. Los valores agronómicos son referencias de diseño hasta su validación.

## 2. Representación de las 42 plantas

### Propuesta recomendada: cohorte de cultivo

Representar inicialmente las 42 Heritage como una **cohorte de cultivo** asociada a una parcela y a una plantación. La cohorte contiene, como mínimo:

- especie y cultivar: frambuesa Heritage;
- cantidad plantada: 42;
- parcela y superficie: 101 m²;
- fecha/hora efectiva de plantación;
- versión de parámetros agronómicos;
- fase de desarrollo;
- estado operativo;
- calendario o próxima fecha de evento;
- cantidad viva/activa, si en una fase posterior se habilita mortalidad o reposición.

La cohorte es la unidad de cálculo y gestión de la primera versión. No se asigna a cada planta un pasaporte biológico, NFT, historial independiente ni identidad pública individual.

### Motivos

- Las 42 plantas iniciales son homogéneas y comparten cultivar, parcela y calendario.
- El rendimiento aprobado como referencia está expresado por parcela y por planta adulta, no requiere simular diferencias individuales.
- Evita 42 registros de ciclo y 42 calendarios redundantes.
- Permite dividir una cohorte en dos o más grupos en el futuro si se incorporan diferencias reales de edad, estado, ubicación o manejo.

### Límites y evolución

La cohorte no debe impedir que el modelo evolucione. Si una futura función requiere distinguir plantas individuales, se diseñará una migración explícita desde la cantidad agregada hacia unidades individuales. No se debe fingir una identidad individual mediante números visibles o identificadores técnicos.

**Estado de esta decisión:** PROPUESTA, pendiente de aprobación. La identidad individual por planta permanece pendiente conforme a A-008.

## 3. Entidades conceptuales mínimas

- **Farm:** propiedad de juego del jugador.
- **Parcel:** superficie física lógica dentro de la granja; la parcela inicial tiene 101 m².
- **Planting:** acto persistente de plantar una cohorte en una parcela.
- **CropCohort:** grupo homogéneo de plantas de un cultivar y una versión de reglas.
- **CropCycle:** período productivo dentro de la vida de la cohorte.
- **HarvestEvent:** evento de cosecha programado y posteriormente liquidado.
- **HarvestLot:** lote físico de fruto generado por una cosecha.
- **InventoryMovement:** movimiento trazable de entrada, salida, merma o transferencia entre ubicaciones de inventario.

Estas son entidades de dominio propuestas; no son todavía nombres definitivos de tablas.

## 4. Estados propuestos

La parcela y la cohorte deben tener estados separados: la parcela describe la disponibilidad del terreno; la cohorte describe la vida del cultivo.

### 4.1 Estados de parcela

1. `available`: parcela disponible, sin cultivo activo.
2. `prepared`: preparación completada y parcela lista para plantar.
3. `occupied`: contiene una plantación activa.
4. `needs_attention`: estado excepcional que requiere una acción del jugador o revisión administrativa, si se incorpora una regla que lo justifique.

La última condición no debe activarse por causas de clima, suelo o manejo, variables fuera del alcance actual.

### 4.2 Fases de la cohorte Heritage

1. `acquired`: plantas asignadas al jugador, todavía no plantadas.
2. `planted`: plantación registrada; comienza la edad biológica del cultivo.
3. `establishment`: etapa de establecimiento posterior a la plantación.
4. `juvenile`: desarrollo previo a la primera producción comercial.
5. `productive`: cohorte que alcanzó la fase productiva; puede generar eventos de cosecha.
6. `retired`: cohorte retirada mediante una acción válida del juego, si esa función se habilita.

La cosecha **no** es un estado terminal de la cohorte. Heritage es un cultivo perenne: una cosecha liquida un evento y el cultivo permanece vivo para los eventos siguientes.

Los límites temporales exactos entre establecimiento, etapa juvenil y fase productiva siguen pendientes de validación. La referencia disponible indica primera cosecha entre 6 y 12 meses y plena producción entre 18 y 24 meses.

## 5. Producción y cosechas

Referencias actuales de diseño para una parcela adulta:

- 42 plantas.
- 2,5 kg por planta y año.
- 105 kg por parcela y año.
- 8 cosechas por año productivo.
- Aproximadamente 13,13 kg por cosecha en régimen adulto.

Estos valores no deben interpretarse como una cosecha garantizada, ni acreditarse desde el día de plantación. La primera producción debe crecer progresivamente hasta el rendimiento adulto.

### Propuesta de cálculo

Cada cohorte utiliza una versión inmutable de parámetros agronómicos. Para cada evento de cosecha:

1. Determinar si la cohorte alcanzó la edad/fase productiva exigida.
2. Consultar la versión de reglas aplicable al período.
3. Calcular la fracción de rendimiento que corresponde a su madurez.
4. Calcular el rendimiento del evento según la distribución anual aprobada.
5. Registrar el evento de cosecha de forma idempotente.
6. Crear un lote de inventario por la cantidad efectivamente cosechada.
7. Registrar los consumos de herramientas/insumos que correspondan, si están definidos.
8. Avanzar al siguiente evento sin terminar la vida de la cohorte.

No se define aquí una curva matemática de progresión ni el reparto exacto de los 105 kg entre los ocho eventos: ambos requieren calibración y aprobación. No redondear cada cosecha de forma que la suma anual se desvíe silenciosamente; usar precisión decimal suficiente y una política explícita de redondeo al liquidar cada evento.

## 6. Reloj agrícola persistente

### Equivalencia temporal aprobada

- 1 día natural (24 horas reales) = 4 meses dentro del juego.
- 3 días naturales = 1 año de juego.
- Cada año se presenta como Día 1, Día 2 y Día 3; al completar el tercer día comienza el año siguiente.
- Se conservan 8 cosechas por año de juego. La vista previa las distribuye como eventos cada 9 horas naturales, únicamente como pauta técnica uniforme de simulación; no implica una frecuencia agronómica literal.
- Las temporadas son independientes de los años y pueden abarcar varios años.

### Principio

El tiempo agrícola se mide en el servidor, en UTC, usando marcas de tiempo persistidas. No depende del reloj del teléfono ni de que el jugador mantenga abierta la Mini App.

Cada cohorte debe conservar, conceptualmente:

- `planted_at`: instante efectivo de plantación;
- `last_processed_at`: último instante hasta el que se procesaron reglas;
- `next_event_at`: próximo evento previsto, cuando exista;
- `ruleset_version`: versión de parámetros que rige el cultivo;
- `state_version`: versión de estado para control de concurrencia.

La interfaz muestra fechas y duraciones en la zona horaria del usuario, pero el servidor persiste y calcula con UTC. La vista previa web actual usa una marca temporal local persistida en el navegador sólo para demostrar el calendario; no constituye la implementación autoritativa del backend.

### Procesamiento por eventos, no por segundos

No crear un trabajo por segundo ni actualizar continuamente cada planta. El sistema calcula cuándo vence el próximo evento significativo: fin de etapa, habilitación de cosecha o siguiente cosecha.

Cuando llega ese instante, un worker reclama el trabajo y procesa el evento dentro de una transacción. Si el jugador abre la granja antes de que el worker lo haya procesado, la API puede solicitar el mismo procesamiento vencido de manera segura; ambos caminos deben converger en la misma operación idempotente.

### Recuperación de atrasos

Después de una caída o reinicio:

1. Buscar cohortes con eventos vencidos.
2. Reclamar cada trabajo con lease y bloqueo transaccional.
3. Procesar eventos vencidos en orden cronológico.
4. Registrar cada transición/evento con una clave única.
5. Avanzar `last_processed_at` y `next_event_at`.
6. Liberar o renovar el lease.

No saltar directamente al estado final sin registrar los eventos intermedios que generan cosechas o movimientos de inventario. Si hay muchos períodos atrasados, procesarlos en lotes limitados y continuar en ejecuciones sucesivas.

El sistema no debe duplicar cosechas si el worker se cae después de guardar una transacción, si dos workers compiten o si la API y el worker solicitan simultáneamente el mismo avance.

## 7. Idempotencia y consistencia

Cada evento programado debe tener una identidad estable derivada de la cohorte, el tipo de evento, el número de ciclo y la versión de reglas. Una restricción única en PostgreSQL impedirá que se liquide dos veces.

La transacción que liquida una cosecha debe incluir conjuntamente:

- registro del evento;
- cantidad cosechada;
- creación del lote;
- movimiento de inventario;
- consumo de herramienta/insumo, si aplica;
- actualización de estado y calendario de la cohorte.

No realizar llamadas externas dentro de esta transacción. La notificación al jugador, si se incorpora, se publica mediante Outbox después del commit.

## 8. Cambios de reglas

Los parámetros de una cohorte no se reescriben retroactivamente. Cada plantación referencia una versión de reglas. Una actualización agronómica puede aplicarse a nuevas plantaciones o mediante una política de transición explícita y auditada; nunca debe recalcular silenciosamente cosechas ya liquidadas.

Los valores de referencia y su procedencia deben mantenerse documentados por cultivar, región, unidad, fecha y metodología.

## 9. Pendientes que bloquean la implementación exacta

1. Aprobar o rechazar cohorte agregada como representación inicial de las 42 plantas.
2. Validar la duración exacta de establecimiento y etapa juvenil dentro de las ventanas de 6–12 y 18–24 meses.
3. Aprobar curva de producción progresiva hasta el 100%.
4. Aprobar distribución temporal de las ocho cosechas y distribución de kg por evento.
5. Definir si el calendario productivo utiliza aniversario de plantación o períodos de calendario comunes.
6. Definir la zona horaria de presentación inicial; el almacenamiento interno seguirá en UTC.
7. Aprobar las reglas de preparación y plantación, incluida la herramienta requerida.
8. Definir consumos/durabilidad de herramientas e insumos por acción.
9. Definir almacenamiento, frescura y mermas antes de activar deterioro automático.

## 10. Criterios de aceptación para pruebas futuras

- Cerrar Telegram durante varios días no detiene el avance agrícola.
- Abrir la Mini App y ejecutar el worker simultáneamente no duplica eventos.
- Reiniciar el worker no pierde ni duplica cosechas.
- Procesar eventos atrasados produce el mismo resultado que procesarlos puntualmente, respetando la secuencia.
- Una cosecha crea exactamente un lote y los movimientos relacionados en una única transacción.
- Una cohorte cosechada permanece activa para el siguiente evento cuando corresponda.
- Los valores adultos de referencia no se acreditan antes de alcanzar la madurez definida.
- Los cambios de versión de reglas no alteran cosechas históricas ya liquidadas.
- La simulación del tutorial no modifica estas entidades ni sus eventos reales.
