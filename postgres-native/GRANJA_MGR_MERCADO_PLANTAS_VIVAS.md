> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — viveros y mercado de plantas vivas

Estado: diseño funcional aprobado en concepto por el usuario. Especificación; todavía no implementada.

## 1. Objetivo

Crear una economía de jugadores basada en la producción, crianza y venta de ejemplares vegetales vivos. Un jugador puede iniciar una planta desde semilla o material de propagación, desarrollarla y venderla en una etapa posterior. El comprador adquiere ese mismo ejemplar, con su edad, genética/variedad, método de propagación e historial, y continúa su desarrollo.

No limitar el sistema a frutales. La arquitectura debe admitir arbustos, trepadoras, flores, ornamentales, aromáticas, medicinales, forestales y nuevas familias futuras.

## 2. Ejemplo comercial

Un jugador compra semilla de naranjo, la germina y la desarrolla. Puede poner a la venta el ejemplar como plantín joven, planta de seis meses, ejemplar de un año o naranjo de dos años. Otro jugador puede comprarlo para plantarlo y acercarse a su etapa productiva.

Las edades son ejemplos expresados por el usuario, no una tabla universal. Las etapas y edades comercializables se definirán por especie, variedad y método de propagación. Un naranjo injertado de dos años no equivale biológicamente a uno de dos años nacido de semilla.

## 3. Modelo de identidad individual

Cada planta viva debe tener un ID global único y persistente, independiente del propietario. Campos conceptuales:
- species_code, cultivar/variety_code;
- rootstock_code si aplica;
- propagation_method: seed, cutting, division, graft, nursery_transplant u otros;
- parent/source lineage cuando sea útil y legal;
- propagated_at / biological_age;
- developmental_stage y vigor/size;
- health_status y daños/estrés;
- current_location: nursery_inventory, planted_surface, tree_parcel, listed_for_sale, in_transfer;
- owner_player_id;
- climate history and acclimation;
- transplant history;
- sex/pollination role y compatibilidad cuando aplique;
- created_at, updated_at, version.

No confundir edad cronológica con etapa biológica. La edad se calcula desde fecha de propagación y se conserva aunque cambie de propietario o ubicación.

## 4. Estados y ciclo de vida

Estados conceptuales:
1. propagated / germinating;
2. nursery_growing;
3. ready_for_transplant;
4. planted_growing;
5. flowering / pollinating;
6. fruiting / producing (para especies productivas);
7. dormant (cuando aplique);
8. listed_for_sale;
9. in_transfer;
10. sold/owned_by_buyer;
11. removed/dead solo por reglas biológicas justificadas y comunicadas.

Una planta plantada no se lista como inventario portátil automáticamente. Para vender una planta establecida se requerirá una operación de extracción/embalaje/traslado con restricciones por especie, estación, tamaño y riesgo de estrés. No todas las especies toleran el trasplante de igual forma.

Flores y ornamentales podrán tener otros hitos (botón, floración, duración ornamental, reposo, división, esquejes) sin forzarlas al ciclo de fructificación.

## 5. Propagación y viveros

El sistema debe distinguir:
- semilla y germinación;
- esquejes;
- división de matas/rizomas;
- acodos;
- injertos;
- plantines comprados a vivero;
- portainjertos y variedades injertadas.

La disponibilidad de métodos depende de la especie. No todas se propagan comercialmente por semilla ni todas conservan características varietales al hacerlo. La calidad y el origen deben afectar etapa, vigor, adaptación y precio potencial de forma documentada.

El vivero será una actividad especializada: el jugador puede producir plantines, mantenerlos en contenedores o almácigos y venderlos sin tener que ocupar una parcela definitiva de producción. Las capacidades de vivero, contenedores y costos quedan por diseñar.

## 6. Mercado entre jugadores

Flujo:
1. Vendedor selecciona una planta viva elegible.
2. Define precio en MGR y publica una oferta.
3. El sistema valida propiedad, estado, que no esté plantada ni bloqueada por otra operación y que no exista otra oferta activa.
4. Comprador ve ficha, edad, método de propagación, variedad, salud, historial y compatibilidad climática con su granja.
5. Comprador confirma compra.
6. En una única transacción se debita comprador, acredita vendedor (menos comisión solo si se aprueba), transfiere owner_player_id y registra ambas partes.
7. La oferta se cierra; referencia idempotente impide doble cobro/doble venta.

El vendedor propone libremente el precio. No imponer un precio fijo de sistema por encima de los costos de infraestructura; se puede mostrar referencia orientativa sin limitar precio. No se ha aprobado comisión, impuesto, subasta ni precio mínimo.

## 7. Seguridad, integridad y prevención de fraude

- Un ejemplar no puede tener dos propietarios ni dos ofertas activas.
- Bloqueo transaccional de planta, oferta y saldos; control de versión.
- Idempotencia por referencia de compra/venta.
- No transferir planta sin debitar y acreditar saldos en la misma transacción.
- No permitir que el vendedor la retire/coseche/trasplante mientras esté listada.
- Rechazar venta si la planta está en transferencia o tiene acciones incompatibles pendientes.
- Mantener ledger de operaciones y auditoría de propietarios.
- Prohibir duplicación por reintentos o peticiones simultáneas.
- La planta conserva ID, edad, método, variedad, salud e historial después de la venta.

## 8. Compatibilidad climática y bioseguridad

Antes de confirmar, mostrar al comprador:
- adaptación climática estimada (adecuada, posible con protección, desaconsejada);
- diferencias de temperatura, humedad, horas de frío y fotoperíodo;
- necesidad de aclimatación;
- riesgo asociado al trasplante y temporada;
- requisitos de polinización y variedades compatibles.

La venta no garantiza que la planta produzca igual en el nuevo clima. El comprador decide con información. En una etapa futura se puede simular cuarentena/inspección fitosanitaria o restricciones de traslado para evitar propagar plagas; no introducir complejidad sin datos y balance.

## 9. Plantas plantadas: venta y trasplante

Regla inicial recomendada: se comercian directamente plantas en inventario de vivero. Para vender plantas establecidas en el terreno, el vendedor debe realizar una operación de extracción:
- validar especie, edad, estación y método;
- aplicar costo/tiempo y riesgo de estrés de trasplante;
- mover el ejemplar a inventario portátil o estado de transporte;
- liberar la huella de la superficie solo tras completar la operación.
La extracción no debe duplicar el ejemplar ni borrar su edad. Los parámetros son específicos de especie y aún no están fijados.

## 10. Futuras familias

El mismo modelo de planta viva admite:
- frutales y pequeños frutos;
- flores de corte y plantas florales en maceta;
- ornamentales de follaje;
- arbustos de jardín;
- aromáticas y medicinales;
- árboles forestales y especies de colección.

Cada familia puede tener sus propios ciclos y superficies, pero comparte identidad, propiedad, historial, inventario, transferencia y mercado.

## 11. Modelo de datos conceptual (no migración)

Posibles entidades:
- mgr_live_plants: identidad y estado actual del ejemplar;
- mgr_plant_lineage: procedencia, parentales y propagación;
- mgr_plant_events: historial de crecimiento, floración, trasplante, salud y tratamientos;
- mgr_nursery_batches: lotes de propagación cuando no todos los plantines requieran individualización desde el primer minuto;
- mgr_live_plant_listings: ofertas;
- mgr_live_plant_transfers: compraventa/transferencias;
- mgr_live_plant_ownership_history: historial de propietarios, si no basta con eventos.

Decisión pendiente: individualizar cada semilla desde la germinación o crear lotes homogéneos y asignar ID individual cuando un ejemplar se separe/lista. La opción debe evitar cientos de miles de registros innecesarios sin sacrificar trazabilidad comercial.

No crear tablas hasta revisar el esquema y definir transacciones, índices, integridad y volumen.

## 12. Decisiones pendientes

- ¿Se permite comerciar plantas en inventario, plantas establecidas o ambas? Conceptualmente se desean ambas; la extracción de plantas establecidas requiere reglas.
- Etapas comerciales por especie, variedad y propagación.
- Tamaños de contenedores, vivero y capacidad.
- Comisiones o ausencia de comisiones.
- Sistema de reputación/calidad y certificación.
- Reglas de cuarentena y bioseguridad.
- Si las ofertas tienen vencimiento o reserva temporal.
- Tratamiento de plantas muertas/dañadas.
- Unidad de tiempo/edad en interfaz.
- Política para semillas/lotes frente a IDs individuales.

No fijar precios ni ventajas económicas arbitrarias. La compraventa mueve MGR entre jugadores, pero no crea TON ni liquidez externa por sí misma.


## 13. Simplificación aprobada: cuándo nace el ID individual

Para evitar una complejidad innecesaria, no se asignará un NFT ni un ID comercial a cada semilla almacenada. Las semillas pueden permanecer como cantidades en inventario. El ID único se crea cuando nace un ejemplar vegetal jugable por germinación/propagación, o cuando se recibe un plantín individual de vivero.

Desde ese momento, el ejemplar tiene un pasaporte permanente:
- ID único estable;
- especie y variedad/cultivar si se conoce;
- método y fecha de propagación, cuando corresponda;
- edad biológica derivada de la fecha de propagación, separada de la fecha de plantación/trasplante;
- propietario actual, ubicación y estado;
- historial breve de acontecimientos relevantes.

El historial registra hechos importantes (creación, trasplante, cambio de ubicación, hitos biológicos relevantes, tratamiento significativo, listado, venta y transferencia). No se guardará cada variación cotidiana de vigor, clima o crecimiento como evento individual: esos valores pertenecen al estado actual/simulación y se actualizan según corresponda.

La transferencia conserva el mismo ID y la fecha original de propagación. No se crea una planta nueva al venderla ni al moverla entre vivero y parcela.

Para evitar duplicación de complejidad, la primera versión utilizará el registro de acontecimientos para auditar cambios de propietario; no se exige una segunda tabla redundante de historial de propietarios si los eventos cubren esa necesidad. Las ofertas y ventas sí tendrán registros transaccionales propios cuando se implemente el mercado.

## 14. Auditoría de la fundación actual

La fundación revisada tiene IDs técnicos en `mgr_farm_trees` y `mgr_farm_plantings`, pero todavía no implementa una identidad universal:
- el árbol está asociado al propietario y parcela actuales;
- la persistencia de árbol filtra por propietario y no implementa transferencia;
- la plantación de superficie no conserva todavía un pasaporte vegetal completo;
- `planted_at` no sustituye a `propagated_at`, porque trasplantar no debe reiniciar la edad;
- no existen todavía eventos de vida, viveros, listados ni compraventa.

Antes de implementar mercado se debe introducir una identidad vegetal central y hacer que los registros de ubicación/producción apunten al mismo ejemplar, evitando IDs duplicados o plantas paralelas. No crear una nueva migración ni alterar la 014 hasta cerrar este diseño y revisar el estado de despliegue.


## 15. Vivero administrativo: generación de stock para el mercado

Se incorpora el flujo propuesto por el usuario: desde la pestaña administrativa se podrá generar stock de vivero destinado a venderse en el mercado de jugadores. Tipos de stock:
1. Semillas: existencias por especie/variedad y cantidad; no necesitan ID individual mientras permanezcan como semillas agrupadas.
2. Plantines: ejemplares individuales de distintas edades o etapas de desarrollo.
3. Árboles/plantas mayores: ejemplares individuales de distintas edades o etapas juveniles.

### Restricción biológica absoluta
El administrador no podrá generar una planta que ya esté dando frutos ni que haya alcanzado/ingresado a la etapa productiva. El stock administrativo se compone de semillas, plantines y ejemplares preproductivos. Esta condición se valida al crear el ejemplar y nuevamente al habilitar su publicación en el mercado. No basta con etiquetar como juvenil a una planta cuyo estado biológico real ya es productivo.

### Identidad y trazabilidad
Cada plantín/árbol individual recibe ID permanente al generarse. Su pasaporte registra origen admin_nursery, especie, variedad si corresponde, método/origen de propagación cuando se conozca, fecha de creación/propagación, edad y etapa inicial, actor administrativo responsable y eventos posteriores. Al venderlo conserva ID, edad e historial. Las semillas se registran por lote/cantidad hasta que germinen o se conviertan en un ejemplar individual.

### Flujo funcional previsto
- El administrador elige especie y tipo de stock.
- Para plantines y árboles selecciona/define la edad o etapa inicial permitida por la ficha biológica de la especie.
- El sistema valida que sea preproductivo.
- Se crea el lote de semillas o ejemplar individual con origen administrativo y auditoría.
- El stock se incorpora al vivero administrativo y se publica/ofrece en el mercado de jugadores según el flujo de publicación que se defina.
- Tras la compra, el ejemplar se transfiere al jugador sin reiniciar su desarrollo.

### Límites aún no decididos
No se han definido precios, límites de generación, cupos, periodicidad, stock gratuito, distribución de ingresos ni publicación automática frente a aprobación manual. No asumir que el administrador puede crear plantas productivas, ni que la generación de stock produce MGR. Las decisiones económicas se mantienen separadas de la creación física del ejemplar.
