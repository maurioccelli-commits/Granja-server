> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — identidad vegetal universal e integración del cultivo actual

**Fecha:** 2026-12-15  
**Estado:** diseño técnico/documental; no es una migración ejecutable.  
**Rama:** `feature/granja-mgr-isolated-foundation-20261215`

## 1. Objetivo

Dar a cada planta viva un único identificador permanente, independiente de su propietario y ubicación. El mismo ejemplar debe poder nacer por germinación, existir en vivero, plantarse, trasplantarse, entrar en producción, ponerse a la venta si es elegible y cambiar de propietario sin perder identidad ni edad.

La identidad universal también debe servir a futuras familias vegetales (flores, ornamentales, aromáticas, medicinales y forestales), no solo a frutales.

## 2. Hallazgos del esquema actual

La migración 014 define:
- `mgr_farm_trees`: ID propio, propietario y parcela en la misma fila; especie, fechas de plantación/madurez y estado productivo.
- `mgr_farm_plantings`: ID propio, propietario y superficie en la misma fila; especie, unidades de ocupación, fechas y estado.
- `mgr_farm_inventory`: existencias cuantitativas por jugador/código/tipo.
- `mgr_farm_ledger`: movimientos de inventario/economía.

La persistencia actual busca árboles por `id + player_id`; por tanto, la propiedad está acoplada al registro de cultivo. Ninguna de estas tablas conserva una fecha de propagación independiente de la plantación, un pasaporte común ni historial de eventos/transferencias. Tampoco hay entidades para vivero, ofertas o ventas.

Esta es una auditoría estática del código consultado. No demuestra el estado real de aplicación de la migración 014 en ninguna base.

## 3. Modelo conceptual recomendado

### A. Identidad central: `mgr_farm_plants`

Una fila por ejemplar vivo. Campos conceptuales mínimos:
- `id`: ID interno permanente.
- `species_code`, `variety_code` (nullable hasta disponer de catálogo validado), `rootstock_code` (nullable).
- `propagation_method`: seed, cutting, division, layering, graft u otro método controlado.
- `propagated_at`: fecha biológica de origen, nullable solo cuando el origen sea desconocido y quede explícito.
- `created_at`: momento de alta en el sistema; no sustituye a la fecha biológica.
- `origin_type`: player_propagation, admin_nursery u otro origen futuro controlado.
- `biological_stage`: estado actual controlado por reglas de especie.
- `production_started_at`: nullable; se establece una sola vez al entrar en producción.
- `first_fruiting_at` / `first_harvest_at`: nullable, cuando la familia vegetal tenga esos hitos.
- `health_status` y `vigor_status`: vocabularios controlados, sin pretender modelar cada variación diaria.
- `owner_player_id`: propietario actual. Nulo solo para stock del sistema bajo custodia explícita.
- `custody_type`: player, admin_nursery, transport u otro estado controlado.
- `version`: control optimista/concurrencia.

No guardar edad como contador mutable. Derivarla de `propagated_at` y del calendario agrícola de la granja; si la fecha es desconocida, mostrar edad desconocida/rango, no inventarla. `planted_at` será un evento/fecha de ubicación, no el nacimiento biológico.

### B. Ubicación actual: una sola ubicación por ejemplar

La planta debe tener una única ubicación vigente. Conceptualmente:
- nursery_inventory (vivero/inventario);
- tree_parcel (parcela 1–10);
- cultivation_surface (uno de los módulos 3–7);
- transport / pending_transfer;
- external_or_retired, si en el futuro se define.

La ubicación no crea otra planta. El registro de ubicación debe permitir referenciar la parcela o superficie correspondiente y guardar desde/hasta. Debe existir como máximo una ubicación activa por planta. Para evitar referencias polimórficas sin integridad, preferir una relación de ubicación explícita y validada por servicio/transacción; evaluar FKs específicas o tablas puente por tipo en el diseño SQL final.

### C. Especialización de cultivo actual

`mgr_farm_trees` y `mgr_farm_plantings` deben dejar de ser la fuente de identidad/propiedad. Se conservarán inicialmente como datos específicos de cultivo (parcela/superficie, unidades, calendario de cosecha, rendimiento, estado agronómico), cada una enlazada a un único `plant_id` de `mgr_farm_plants`.

La relación debe ser 1:1 para el ejemplar que representa esa fila de cultivo. El ID histórico de `trees`/ `plantings` no se reutiliza como ID universal. API nueva expone `plant_id` como identidad canónica y puede conservar el ID antiguo internamente durante la transición.

La ubicación vigente se valida en la misma transacción que crea/retira el registro de cultivo. Una planta no puede estar simultáneamente en parcela arbórea, superficie y vivero.

### D. Historial append-only: `mgr_farm_plant_events`

Guardar acontecimientos relevantes, no cada tick:
- plant_created / seed_germinated / nursery_generated;
- propagation_recorded / propagation_corrected (corrección auditada, nunca borrado silencioso);
- nursery_stocked / nursery_released;
- planted / transplanted / uprooted / moved_to_nursery;
- stage_changed / production_started;
- flowering / fruiting / first_harvest / harvest;
- treatment_applied / health_incident;
- listing_created / listing_cancelled / sold / ownership_transferred.

Cada evento incluye ID, plant_id, tipo, fecha efectiva, fecha de registro, actor (player/admin/system), referencia idempotente y metadata JSON validada. Los eventos de producción/cosecha no se eliminan ni se sobrescriben. Una corrección genera un nuevo evento compensatorio y deja rastro.

## 4. Cómo encaja con los registros actuales

### Árboles
- La fila de `mgr_farm_trees` sigue conteniendo parcela y datos de cosecha.
- Se añade referencia obligatoria a `mgr_farm_plants.id` en la evolución del esquema.
- El dueño canónico pasa a ser `mgr_farm_plants.owner_player_id`; durante transición se compara con `mgr_farm_trees.player_id` y se rechazan discrepancias.
- Cosecha actualiza el estado/evento central y los datos de calendario del árbol dentro de una transacción.

### Plantaciones de superficies
- `mgr_farm_plantings` sigue conteniendo `surface_id`, `units_used` y datos específicos de cosecha.
- Se enlaza a la misma entidad central.
- El propietario se obtiene de la planta y debe coincidir con el propietario de la superficie; no se permitirá plantar en superficie ajena.
- Al trasplantar, se cierra ubicación anterior y se abre la nueva; no se crea un segundo plant_id.

### Semillas y lotes
Las semillas no son todavía plantas vivas. Se mantienen como inventario cuantitativo por lotes, idealmente con lote/origen/especie/variedad/fecha y cantidad. El ejemplar individual nace al germinar o al registrar un plantín individual. No asignar un ID de planta a cada semilla almacenada.

## 5. Vivero administrativo y mercado

- Generación administrativa crea planta individual con `origin_type=admin_nursery`, custodio de sistema/vivero, actor y fecha registrados.
- Solo se acepta especie/variedad con ficha biológica versionada suficiente para determinar etapa preproductiva.
- Rechazar por defecto si hay producción iniciada, flor/fruto/cosecha registrada, datos contradictorios o evidencia insuficiente.
- La elegibilidad se calcula desde datos/eventos y reglas de especie; no desde un campo editable por el administrador.
- Publicar oferta no cambia identidad ni ubicación a otra planta: cambia custodia/estado de mercado del mismo ejemplar y registra evento.
- Venta bloquea oferta, planta y saldos; transfiere propietario y cierra oferta de forma atómica/idempotente. El plant_id y el pasaporte no cambian.
- No se definieron precios, comisiones, cupos ni destino económico; no incorporarlos al esquema como supuestos.

## 6. Integridad y concurrencia

Reglas que deberá imponer la implementación:
1. Un plant_id representa un solo ejemplar durante toda su vida.
2. Una planta tiene un único propietario/custodio vigente y una sola ubicación vigente.
3. Un plant_id no puede aparecer simultáneamente en más de un registro de cultivo activo.
4. El ID universal no depende de player_id, parcela, superficie ni oferta.
5. Trasplante y venta no reinician edad ni fechas de propagación.
6. La fecha de propagación no puede avanzar por trasplante; las correcciones requieren evento auditado.
7. Los eventos de producción/cosecha son permanentes para elegibilidad del vivero.
8. Operaciones con referencias idempotentes y bloqueos de fila/versionado.
9. En transición, discrepancia entre propietario central y legacy implica rechazo y alerta; nunca elegir uno silenciosamente.
10. Borrado en cascada de un jugador no debe destruir pasaportes/historial de plantas que puedan estar en mercado o pertenecer a otro jugador. El diseño final debe usar política de baja/anonimización y restricciones de FK revisadas, no copiar ciegamente los ON DELETE CASCADE actuales.

## 7. Migración: estrategia, no ejecución

No editar ni aplicar SQL todavía. Antes:
1. Consultar el estado real de migraciones en la base de pruebas aislada autorizada; no consultar ni modificar producción.
2. Confirmar si 014 está aplicada, pendiente o parcialmente aplicada. El contexto histórico dice que no estaba aplicada, pero eso no sustituye una comprobación actual.
3. Si 014 no se ha aplicado en ningún entorno relevante, decidir con revisión si se incorpora el modelo a 014 o se crea 015; no asumir.
4. Si 014 ya se aplicó en algún entorno, no reescribirla: preparar una migración nueva, aditiva y compatible.
5. Planificar backfill de árboles/plantaciones existentes con IDs universales y eventos de origen, preservando IDs legacy y propietarios.
6. Detectar conflictos, filas huérfanas y duplicados antes de imponer NOT NULL/UNIQUE/FK.
7. Ejecutar migración/backfill solo en DB de pruebas aislada, con backup y verificación; nunca en producción sin autorización explícita.

No existe aún SQL aprobado para `mgr_farm_plants`, `mgr_farm_plant_events` ni ubicaciones. Los nombres y campos de este documento son diseño conceptual y pueden ajustarse tras inspeccionar convenciones reales del proyecto.

## 8. Orden recomendado de implementación

1. Validar catálogo de especies/etapas y reglas de elegibilidad preproductiva.
2. Especificar esquema relacional definitivo y estrategia de backfill.
3. Añadir pruebas unitarias de identidad, edad, eventos inmutables, ubicación única y transferencia.
4. Implementar servicio de identidad y eventos, sin UI ni dinero.
5. Enlazar primero árboles y después plantaciones, manteniendo compatibilidad temporal.
6. Implementar inventario de vivero y generación administrativa con validación fail-closed.
7. Implementar ofertas y transferencia de propiedad, con tests de concurrencia/idempotencia.
8. Integrar UI administrativa y mercado.
9. Revisar economía y reglas de distribución por separado antes de cualquier compra real.

## 9. Estado de este trabajo

Documento de diseño guardado en rama feature. No se modificó código, migraciones, datos ni servicios. No se ejecutaron tests ni SQL. No se realizó merge ni despliegue. La producción permanece fuera de este trabajo.


## 10. Corrección de alcance — Granja MGR es un sistema nuevo e independiente

**Esta sección reemplaza cualquier interpretación anterior de integración, adaptación, backfill o migración de plantas existentes descrita en las secciones 2, 3, 4 y 7 de este documento.**

El usuario aclaró que no hay plantas que migrar: las plantas/árboles del sistema agrícola anterior pertenecen a otro sistema. Granja MGR será un sistema nuevo.

En consecuencia:
- No migrar ni importar plantas, árboles, plantaciones, semillas, cosechas o inventarios del sistema anterior.
- No hacer backfill, reconciliación de propietarios ni conversión de IDs antiguos.
- No enlazar `mgr_farm_plants` con las tablas agrícolas antiguas como fuente de identidad o datos.
- La identidad universal se crea nativamente dentro de Granja MGR cuando nace un ejemplar jugable o se incorpora un plantín individual.
- Los registros preliminares `mgr_farm_trees` y `mgr_farm_plantings` de la rama son prototipos técnicos revisables, no entidades heredadas que deban preservarse ni fuente de plantas.
- Las únicas integraciones compartidas previstas son la identidad/cuenta del jugador y el saldo MGR canónico/ledger financiero autorizado. Todo el dominio agrícola será propio de MGR.

El modelo limpio queda desarrollado en `postgres-native/GRANJA_MGR_MODELO_DATOS_NUEVO_INDEPENDIENTE.md`. La descripción anterior de enlazar árboles/plantaciones existentes mediante backfill queda descartada.

Estado: corrección documental. No se modificó código, SQL, datos, base de datos ni servicios; no se ejecutaron pruebas ni despliegues.
