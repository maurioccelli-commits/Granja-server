> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — vivero administrativo y flujo de abastecimiento del mercado

**Estado:** diseño funcional documentado; no implementado ni probado.  
**Fecha:** 2026-12-15  
**Rama:** `feature/granja-mgr-isolated-foundation-20261215`

## 1. Objetivo y límites

El vivero administrativo abastece el mercado interno de plantas de Granja MGR con semillas por lote y ejemplares vegetales juveniles individuales. No es una herramienta para alterar el progreso de jugadores ni para regalar activos: su función es crear stock identificable y auditable destinado a la venta.

La funcionalidad vive dentro de Mini Granja, en la sección administrativa de Granja MGR. No modifica la granja común, el saldo MGR canónico, el contrato/token, la liquidez ni la tesorería por el mero hecho de generar stock.

### Reglas obligatorias

1. Se pueden generar lotes de semillas y ejemplares individuales preproductivos.
2. **Nunca se puede generar ni publicar un ejemplar que haya entrado en etapa productiva o que ya haya fructificado.**
3. La elegibilidad se comprueba al generar el ejemplar y se vuelve a comprobar al publicar la oferta.
4. La comprobación no depende de una etiqueta libre editable por el administrador. Debe derivarse de una ficha biológica versionada y de hechos verificables del pasaporte.
5. Si la especie, cultivar, método de propagación o edad no tienen reglas suficientes para decidir si el ejemplar sigue siendo preproductivo, la operación se bloquea hasta completar la ficha. No se presume elegibilidad.
6. Generar stock no acuña MGR, no acredita MGR a ninguna cuenta y no altera balances.
7. El ID de un ejemplar es permanente. Venta, traslado, crecimiento y cambio de superficie no crean otro ejemplar ni reinician su edad.
8. No se habilitan árboles ni plantas productivas en este vivero, aunque un administrador intente cambiar manualmente su etapa.

## 2. Dos clases de inventario

### A. Semillas por lote

Las semillas almacenadas se representan como cantidades de un lote homogéneo, no como miles de entidades individuales.

Campos conceptuales mínimos:
- ID único del lote.
- Especie y, cuando se conozca, variedad/cultivar.
- Cantidad inicial, cantidad disponible y unidad de conteo.
- Origen del lote (compra/proveedor, producción propia, donación u otro origen que se habilite).
- Fecha de ingreso o generación.
- Datos de viabilidad, tratamiento, almacenamiento y vencimiento solo cuando existan reglas verificadas.
- Estado del lote y registro de movimientos.
- Actor administrativo y referencia de auditoría si fue creado desde el vivero.

Al germinar una semilla y convertirse en una planta jugable individual, se descuenta una unidad del lote y nace el ID permanente del ejemplar. El lote conserva su historial y cantidad restante.

No se deben inventar tasas de germinación, caducidades ni tratamientos. Esos parámetros pertenecen a la ficha agronómica de especie/variedad.

### B. Plantines, arbustos y árboles juveniles individuales

Cada ejemplar generado por el vivero recibe un ID interno permanente desde su creación. No se agrupa como cantidad, porque cada uno puede tener edad, método de propagación, estado y trayectoria distintos.

El pasaporte debe guardar, como mínimo:
- ID permanente.
- Especie y variedad/cultivar; portainjerto cuando corresponda.
- Método de propagación (semilla, esqueje, división, acodo, injerto u otro permitido).
- Fecha de propagación o fecha de origen conocida; indicar explícitamente si es estimada o desconocida.
- Edad biológica y etapa inicial calculadas con reglas de la especie y método.
- Estado sanitario y vigor, usando escalas documentadas.
- Origen `admin_nursery`.
- Administrador que creó el ejemplar y fecha/hora de creación.
- Versión de ficha biológica usada para determinar la etapa.
- Ubicación actual (vivero/stock, oferta publicada, transporte o superficie de un jugador).
- Propietario actual cuando corresponda.
- Historial de acontecimientos relevantes.

La edad no se deduce de la fecha de venta ni de la fecha de plantación en una parcela. La fecha de propagación es distinta de la fecha de trasplante.

## 3. Elegibilidad preproductiva: control de seguridad

La condición de venta de este vivero es más estricta que “no tiene frutos visibles”. Un ejemplar deja de ser elegible cuando ha alcanzado la etapa productiva definida para su especie/método, aunque temporalmente no tenga flores ni frutos.

### Regla de evaluación

La función de dominio debe recibir una ficha biológica versionada y el pasaporte completo y devolver una decisión explícita:
- `eligible_preproductive`: evidencia suficiente de que sigue en etapa juvenil/preproductiva.
- `ineligible_productive`: ha iniciado etapa productiva, fructificó o existe un hito que lo vuelve productivo.
- `undetermined`: faltan datos o reglas; bloquear generación/publicación.

La política debe ser fail-closed: `undetermined` equivale a rechazo, no a permiso.

### Hechos que bloquean

- Etapa actual productiva o posterior.
- Primer evento registrado de floración productiva, cuajado, fructificación o cosecha cuando la ficha de esa especie lo define como entrada a producción.
- Registro histórico de fruto/cosecha, incluso si actualmente el ejemplar no tiene frutos.
- Edad biológica igual o superior al umbral validado de inicio productivo para ese cultivar y método, cuando la ficha establezca un umbral fiable.
- Contradicción entre edad, método, etapa declarada y eventos del historial.
- Ausencia de ficha biológica vigente o de datos indispensables para verificar la condición.

La floración no siempre equivale a fructificación: algunas especies florecen antes de la madurez productiva o pueden florecer sin cuajar. La ficha específica define qué hito marca la etapa productiva. No usar una regla universal que confunda floración, primera cosecha y madurez adulta.

### No se permite

- Cambiar manualmente `productive` a `juvenile` para listar el ejemplar.
- Borrar o alterar eventos históricos para hacerlo elegible.
- Reiniciar edad mediante trasplante, cambio de propietario o cambio de superficie.
- Generar un árbol “de dos años” sin conocer método/fecha suficiente cuando esa incertidumbre impida verificar su etapa.
- Usar una excepción administrativa para saltar la validación. Si en el futuro se diseña otro tipo de oferta, deberá ser una categoría distinta, aprobada y visible; no una excepción oculta a esta regla.

La elegibilidad se calcula desde datos de dominio confiables y eventos append-only, no desde campos de interfaz enviados por el cliente.

## 4. Flujo administrativo de generación

1. El administrador entra en la pestaña **Vivero MGR**.
2. Selecciona la clase de stock: lote de semillas o ejemplar individual.
3. Selecciona especie y variedad/cultivar disponible en el catálogo validado.
4. Para semillas, informa cantidad y metadatos de lote que correspondan.
5. Para ejemplares, selecciona método de propagación y datos de origen/edad. La interfaz muestra la etapa resultante calculada por el sistema; no ofrece una caja de texto para imponerla libremente.
6. El servidor valida permisos, especie, ficha biológica vigente, consistencia temporal, estado sanitario mínimo y elegibilidad preproductiva.
7. Si no puede demostrar que el ejemplar es preproductivo, rechaza la generación y explica qué dato o ficha falta.
8. Si es válido, crea el lote o ejemplar, registra el evento de creación y deja el stock en ubicación `nursery_inventory`.
9. El sistema muestra ID, especie, edad/etapa, origen y estado del stock.

La operación de generación debe ser transaccional e idempotente. Una referencia repetida no puede crear stock duplicado. El registro de auditoría debe identificar actor, acción, fecha, parámetros relevantes, resultado y referencia de operación.

## 5. Flujo de publicación en el mercado

La generación no implica necesariamente publicación inmediata. El diseño recomendado es mantener dos estados separados:
- `nursery_inventory`: creado y disponible en el inventario administrativo.
- `listed`: oferta activa y visible en el mercado.

La publicación puede ser una acción administrativa separada para revisar cada ejemplar. Esta separación es una recomendación de control, no una decisión comercial ya aprobada; debe confirmarse antes de implementar la UI definitiva.

Al publicar:
1. El servidor bloquea el ejemplar y comprueba que sigue bajo control del vivero.
2. Vuelve a ejecutar la validación preproductiva con la ficha vigente y todo el historial.
3. Verifica que no está plantado, vendido, reservado ni listado en otra oferta activa.
4. Verifica que el pasaporte está completo y que el estado no es contradictorio.
5. Crea una oferta vinculada al mismo ID vegetal, sin duplicar el ejemplar.
6. Registra el evento de publicación.

Si la ficha biológica cambia o aparece un evento nuevo que afecta elegibilidad, la oferta debe suspenderse o bloquearse hasta reevaluación. Nunca se debe mantener a la venta un ejemplar que ya se sabe productivo.

## 6. Ficha pública de la oferta

Antes de comprar, el jugador debe poder revisar:
- especie y variedad/cultivar;
- edad biológica y método de propagación;
- etapa de desarrollo y estado sanitario;
- origen de vivero administrativo;
- compatibilidad con el clima de la granja del comprador;
- requisitos de suelo, luz, agua, soporte y polinización;
- advertencias de adaptación, trasplante y cuidados;
- precio solicitado por el vendedor/operador del mercado, expresado en MGR;
- ID o identificador público verificable del ejemplar y resumen de su pasaporte.

No presentar como garantía una compatibilidad climática basada en datos incompletos. Mostrar incertidumbre y advertencias cuando corresponda.

## 7. Compra y transferencia

La compra debe ser una única operación transaccional:
1. Bloquear la oferta, el ejemplar y los saldos necesarios.
2. Verificar que la oferta sigue activa y que el ejemplar sigue siendo elegible, propiedad del vivero/vendedor y no está vendido.
3. Verificar saldo MGR suficiente del comprador.
4. Debitar al comprador y acreditar al vendedor/tesorería designada según el modelo comercial que se apruebe.
5. Cambiar el propietario del mismo ejemplar.
6. Cerrar la oferta.
7. Registrar los eventos de venta y transferencia y el movimiento contable.
8. Confirmar el resultado solo después del commit.

La operación debe ser idempotente mediante una referencia única y protegida frente a doble compra, reintentos y concurrencia. Si falla cualquier paso, no debe quedar saldo debitado sin transferencia ni transferencia sin liquidación.

Al transferirse, el ejemplar conserva su ID, edad biológica, especie, variedad, método, fecha de propagación, estado e historial. Solo cambian propietario y ubicación/estado de custodia.

Una planta ya instalada en una parcela no se vende como si fuera stock portátil. Su extracción, embalaje, transporte y trasplante requieren un flujo distinto que modele los riesgos de la especie; no se incluye en esta primera versión del vivero.

## 8. Estados de referencia

Estados conceptuales de ejemplar:
- `nursery_inventory`: en inventario del vivero, no publicado.
- `listed`: oferta activa.
- `reserved`: reservado durante una compra, solo dentro de una operación controlada.
- `owned_in_inventory`: pertenece a un jugador y todavía no está plantado.
- `planted`: ubicado en una parcela/superficie de jugador.
- `in_transit`: traslado autorizado, si se implementa.
- `retired`: baja documentada, sin borrar su identidad ni historial.

La etapa biológica es un atributo distinto del estado comercial/ubicación. Ejemplo: una planta puede estar `listed` y biológicamente `juvenile`; nunca confundir ambos ejes.

Estados de oferta:
- `draft` (si se necesita revisión previa).
- `active`.
- `suspended`.
- `sold`.
- `cancelled`.

Los nombres son una propuesta de dominio; se pueden ajustar al estilo del código antes de implementar, manteniendo la separación semántica.

## 9. Modelo relacional conceptual

No es SQL de migración ni una orden de aplicar cambios. Es una separación lógica para orientar la futura implementación.

### Identidad vegetal universal
Una entidad central `mgr_plant_instances` debe ser la fuente de verdad del ejemplar, independientemente de si está en parcela arbórea, superficie, vivero o inventario de jugador.

Campos conceptuales:
- `id` permanente.
- `species_code`, `cultivar_code`, `rootstock_code`.
- `propagation_method`, `propagated_at`, `age_basis`.
- `biological_stage`, `health_state`, `vigor_state`.
- `owner_player_id` nullable mientras sea stock administrativo.
- `custody_type` y `custody_reference` para ubicación actual.
- `origin_type`, `origin_reference`.
- `created_at`, `updated_at`, `version`.

### Historial
`mgr_plant_events` registra acontecimientos append-only:
- creación/propagación;
- hitos de etapa;
- floración productiva, cuajado, fruto y cosecha cuando aplique;
- trasplante/cambio de ubicación;
- tratamiento relevante;
- listado, suspensión, venta y transferencia;
- baja documentada.

Los eventos no se editan ni eliminan desde operaciones ordinarias. Una corrección debe registrarse como evento correctivo que preserve el dato anterior y el motivo.

### Inventario de semillas
`mgr_seed_lots` almacena lotes y cantidades. Los movimientos se registran en un ledger de inventario con referencia idempotente. Al germinar, se descuenta una unidad y se crea una instancia vegetal individual dentro de la misma transacción.

### Vivero y mercado
- `mgr_nursery_batches` o una entidad de stock equivalente para lotes de semillas creados/gestionados por vivero.
- `mgr_market_listings` referencia el ID de planta existente; no copia el pasaporte ni crea otro ID.
- `mgr_market_transactions` registra la compra/transferencia y su referencia idempotente.
- Auditoría administrativa registra actor, acción, objeto, fecha, resultado y motivo.

La identidad universal deberá integrarse con `mgr_farm_trees` y `mgr_farm_plantings`; no deben sobrevivir dos identidades independientes para una misma planta. La futura migración debe planificarse después de auditar las dependencias y confirmar si la migración 014 fue aplicada en algún entorno. No modificar ni reaplicar la 014 a ciegas.

## 10. Seguridad, permisos y auditoría

- Solo roles administrativos autorizados pueden generar, publicar, suspender o retirar stock del vivero.
- Los permisos se validan en el servidor; ocultar botones no es control de acceso.
- Cada acción administrativa usa una referencia idempotente.
- Registrar actor, acción, objeto, hora, parámetros permitidos, resultado y motivo.
- No permitir edición directa de edad, eventos productivos, ID, propietario ni origen después de la creación.
- La ficha biológica y su versión quedan fijadas como evidencia de la evaluación realizada.
- Si hay corrección de datos, conservar el historial previo y registrar motivo/actor.
- Proteger contra solicitudes concurrentes, doble publicación, doble compra y repetición de operaciones.
- No permitir que el cliente envíe como autoridad el precio final, propietario o etapa biológica sin validación del servidor.

## 11. Decisiones comerciales todavía abiertas

No se fijan en este documento:
- precio de semillas o ejemplares del vivero;
- si el precio lo define el administrador, una tabla de precios o el mercado;
- límites de generación, cupos por especie o frecuencia;
- publicación automática o revisión manual;
- destino del ingreso de ventas del vivero;
- comisión o distribución 10/30/60;
- reservas temporales y duración;
- devoluciones, cancelaciones y garantías;
- costes de envío/trasplante;
- política de stock gratuito o regalos.

La generación administrativa no crea MGR. La venta sí mueve MGR y debe tener un modelo de liquidación aprobado antes de implementar. No aplicar automáticamente la distribución 10/30/60: primero debe definirse si esta venta es una compra elegible bajo la regla económica existente.

## 12. Pruebas obligatorias antes de habilitar

### Generación
- Crear lote de semillas válido.
- Rechazar cantidad inválida y referencias duplicadas.
- Crear ejemplar juvenil con ficha y edad verificables.
- Rechazar ejemplar productivo.
- Rechazar ejemplar con historial de fruto/cosecha aunque el estado actual diga juvenil.
- Rechazar ficha inexistente, vencida o incompleta.
- Rechazar incoherencias entre edad, método, etapa y eventos.
- Verificar que generar stock no altera balances MGR.

### Publicación
- Publicar un juvenil elegible.
- Rechazar ejemplar productivo o con historial productivo.
- Rechazar ejemplar ya listado, vendido, plantado o fuera de custodia del vivero.
- Revalidar elegibilidad aunque haya cambiado la ficha biológica.
- Confirmar que una modificación del cliente no puede falsear la etapa.

### Compra/transferencia
- Compra correcta y transferencia del mismo ID.
- Dos compradores concurrentes: solo uno puede completar.
- Reintento con la misma referencia: no duplicar débito ni transferencia.
- Fallo intermedio: rollback completo.
- Edad, origen, propagación e historial permanecen intactos.
- Balance y ledger coinciden exactamente.

### Integridad
- No crear dos instancias para un ejemplar.
- No permitir que una planta productiva vuelva a ser elegible por trasplante o cambio de propietario.
- Toda transición relevante genera evento auditable.
- Pruebas contra PostgreSQL aislado, nunca contra producción.

## 13. Fases de implementación sugeridas

1. **Fundación de identidad:** diseñar la integración de `mgr_plant_instances` con árboles y plantaciones actuales; definir eventos y custodia.
2. **Fichas biológicas:** establecer reglas versionadas de edad y etapa por especie, cultivar y propagación. Sin esto, el vivero de ejemplares no se habilita.
3. **Inventario de vivero:** semillas por lote y ejemplares individuales; generación administrativa auditada.
4. **Publicación:** ofertas que referencian ejemplares existentes y validan elegibilidad al publicar.
5. **Compra/transferencia:** liquidación MGR atómica, idempotente y protegida contra concurrencia, una vez aprobado el destino de ingresos.
6. **Interfaz:** pestaña administrativa sencilla y ficha pública del mercado.
7. **Pruebas y revisión:** pruebas unitarias, integración PostgreSQL aislada, auditoría de permisos y revisión funcional.

## 14. Estado de ejecución

- Este documento es una especificación funcional y de datos.
- No se creó código, migración ni pantalla con este trabajo documental.
- No se ejecutaron pruebas.
- No se aplicó SQL ni se modificó ninguna base de datos.
- No se hizo merge ni despliegue.
- Producción y Railway permanecen fuera del alcance.
