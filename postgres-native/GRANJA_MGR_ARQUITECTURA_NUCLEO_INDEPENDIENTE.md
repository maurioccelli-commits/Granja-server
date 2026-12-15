# Granja MGR — arquitectura de datos del núcleo independiente

**Fecha:** 2026-12-15  
**Rama:** `feature/granja-mgr-core-model-20261215`  
**Estado:** especificación técnica para revisión; no es SQL ejecutable ni autorización para migrar.

## 1. Decisiones que gobiernan el diseño

- Granja MGR nace vacía e independiente. No consulta, importa, migra ni reutiliza registros agrícolas del sistema anterior.
- Solo comparte con la plataforma la identidad autenticada del jugador y el saldo/ledger MGR canónico para operaciones monetarias expresamente autorizadas.
- Una planta viva tiene un ID permanente. Propietario, ubicación y estado operativo pueden cambiar; origen, edad biológica e historial no se reinician.
- Semillas almacenadas son lotes cuantitativos. Una planta individual aparece al germinar o al ingresar como ejemplar individual al vivero.
- Frutos y otros productos cosechados son existencias de inventario, nunca plantas.
- No hay acuñación NFT, interacción blockchain por ejemplar ni tokenización on-chain en esta etapa.
- Los registros históricos de eventos son append-only. Las correcciones se hacen mediante eventos compensatorios auditados.

## 2. Dominios y entidades

### 2.1 Catálogo botánico versionado

**mgr_species**
- `id`, `code` estable y único, nombre común, nombre científico, familia y forma de crecimiento.
- familia de uso: árbol, arbusto, rastrera, trepadora u otra controlada.
- estado: draft, validated, active, retired.
- timestamps.

**mgr_species_profiles**
- `species_id`, `version`, etapa y reglas biológicas estructuradas.
- método(s) de propagación admitidos, etapa inicial, umbrales de madurez, comienzo de producción y compatibilidades de superficie.
- fuente/revisión y vigencia.
- La versión utilizada queda fijada en el ejemplar/evento para poder explicar decisiones históricas.

**mgr_cultivars**
- variedad/cultivar opcional enlazado a especie, código estable, ficha y estado.
- No habilitar generación ni simulación de una especie si faltan datos críticos para calcular sus etapas.

El catálogo inicial contempla los árboles/frutales y las plantas de frutos pequeños ya aprobados. Los códigos del prototipo actual son candidatos, no una lista cerrada ni permiso para habilitar especies sin ficha.

### 2.2 Semillas y lotes

**mgr_seed_lots**
- ID, especie/cultivar, cantidad inicial y disponible, custodio/propietario, origen, método y fecha de obtención, viabilidad conocida/desconocida, referencia de origen y estado.
- Cada movimiento de cantidad se registra en **mgr_seed_ledger** con delta, referencia idempotente, actor, fecha y metadata.
- La suma de movimientos debe poder reconciliarse con el saldo del lote.
- Germinar bloquea el lote, consume una unidad y crea el ejemplar y su evento en una sola transacción.

No se crea una identidad de planta por cada semilla guardada.

### 2.3 Identidad de plantas

**mgr_plants** — una fila por ejemplar vivo:
- ID permanente.
- especie, cultivar opcional y versión de ficha biológica.
- método de propagación, fecha biológica de propagación y precisión de esa fecha (exacta, aproximada, desconocida).
- origen controlado (player_germination, admin_nursery u otro origen futuro explícitamente aprobado).
- propietario actual nullable solo para ejemplares bajo custodia del sistema; custodia explícita obligatoria.
- fecha de alta, versión de concurrencia y estado vital (alive, dead, retired).
- No almacenar edad como contador editable ni permitir reiniciar propagated_at por trasplante o venta.

**mgr_plant_events** — historial inmutable:
- ID, plant_id, tipo de evento, effective_at, recorded_at, actor_type, actor_id, reference única, profile_version y metadata validada.
- Eventos relevantes: germination, nursery_generated, propagation_recorded/corrected, planted, transplanted, stage_changed, production_started, flowering, fruiting, harvest, treatment, health_incident, listed, delisted, sold, ownership_transferred, retired, death.
- La secuencia se obtiene por ID/versión y fechas; el historial no se sobrescribe para ocultar producción o cosechas.
- Los eventos productivos son evidencia permanente para impedir que un ejemplar vuelva a ser elegible como juvenil de vivero.

### 2.4 Ubicación y cultivo

**mgr_tree_plots**
- Diez parcelas de árboles por jugador, compradas de forma definitiva.
- propietario, número de parcela, referencia de compra, precio efectivamente pagado en nano-MGR y fecha.
- Unicidad por jugador y número; no alquiler ni renovación.

**mgr_cultivation_surfaces**
- superficies compradas por jugador para las familias aprobadas: camellón con soporte, suelo ácido, hileras de arbustos, pérgola/espaldera y suelo abierto.
- tipo, número, capacidad en unidades agronómicas, referencia, precio y fecha.
- La capacidad no se fija hasta que se aprueben dimensiones y reglas de espaciamiento.

**mgr_plant_locations**
- Una ubicación vigente por planta, con historial de entrada/salida.
- El diseño SQL deberá usar relaciones con integridad referencial (FKs específicas o tablas puente por tipo), no una referencia polimórfica sin FK.
- Ubicaciones contempladas: vivero MGR, parcela arbórea, superficie de cultivo, transporte/transferencia y ubicación externa/retirada si se aprueba.
- No se permite que un ejemplar esté a la vez en vivero y plantado, ni en dos parcelas/superficies.

**mgr_tree_cultivations** y **mgr_surface_cultivations**
- Datos operativos específicos: parcela/superficie, espaciamiento/unidades usadas, plantado_at, calendario de crecimiento y cosecha, rendimiento, versión y estado.
- Cada registro apunta a exactamente un `plant_id`; la identidad no se duplica aquí.
- La creación, retirada o traslado de cultivo y el cambio de ubicación ocurren en una sola transacción.

### 2.5 Vivero administrativo

**mgr_nursery_stock**
- Un registro por ejemplar individual en custodia del vivero, apuntando al mismo `plant_id`.
- actor administrativo que lo generó, fecha, método/fecha de propagación, perfil biológico y estado de stock.
- Las semillas del vivero siguen siendo lotes; los plantines/arbustos/árboles juveniles son ejemplares individuales.

Reglas obligatorias:
1. Nunca generar ni publicar un ejemplar que haya iniciado producción o tenga eventos de floración/fruto/cosecha incompatibles con la regla aprobada.
2. Validar con perfil biológico versionado, fechas y eventos; no confiar en una etiqueta editable de etapa.
3. Fail-closed: si faltan datos o hay contradicción, rechazar generación/publicación.
4. La validación se repite al publicar oferta.
5. La edad/origen no se reinician al venderse.
6. Generar stock no crea MGR ni cambia saldos.

### 2.6 Mercado de plantas

**mgr_market_listings**
- oferta, plant_id, vendedor, precio solicitado en nano-MGR, estado, fechas y referencia.
- Índice/constraint que impida más de una oferta activa por ejemplar.
- La oferta referencia el mismo ejemplar; no crea una copia de planta.

**mgr_market_trades**
- oferta, comprador, vendedor, importe, referencias idempotentes y estado final.
- Referencias a movimientos del ledger MGR canónico.
- Compra bloquea oferta, planta y cuentas en orden estable; valida saldo y custodia; transfiere importe y propietario, cierra oferta y registra eventos atómicamente.
- No fijar comisión, impuesto, distribución 10/30/60 ni destino de ingresos hasta aprobación expresa.

### 2.7 Inventario de productos e insumos

**mgr_player_inventory** y **mgr_inventory_ledger**
- inventario separado por jugador, código de artículo, tipo y cantidad.
- tipos previstos: fruto/producto, fertilizante, herramienta, material y otros controlados.
- movimientos con delta, referencia única, actor, fecha y metadata.
- Los consumos de insumos y créditos de cosecha se confirman junto con la acción agrícola correspondiente.

## 3. Invariantes que deben imponer DB y servicios

1. Una planta viva = un `plant_id` permanente.
2. Una sola ubicación/custodia vigente por ejemplar.
3. Una planta no puede tener dos cultivos activos.
4. La propiedad y la ubicación son conceptos distintos y auditables.
5. No se cambia el origen ni se adelanta/reinicia la fecha biológica por trasplante, venta o cambio de dueño.
6. Un evento productivo no se borra ni se neutraliza editando la etapa.
7. Las cantidades no pueden ser negativas; todos los movimientos tienen referencia idempotente.
8. Operaciones monetarias usan enteros nano-MGR/BigInt, nunca floats.
9. Compra de parcela/superficie, cargo de saldo, ledger financiero y ledger agrícola son atómicos.
10. Bloqueos y restricciones DB impiden doble cosecha, doble venta, doble germinación por referencia y carreras de ubicación.
11. El borrado de una cuenta no elimina pasaportes/eventos de plantas transferibles; definir baja/anonimización y FKs restrictivas.
12. El dominio MGR no importa módulos ni tablas agrícolas de la granja anterior.

## 4. Separación entre hechos y parámetros aún no aprobados

No codificar valores por intuición para:
- precio de parcelas/superficies/semillas/plantines/herramientas;
- capacidad y dimensiones de superficies;
- tiempos de germinación, maduración y cosecha;
- rendimiento y frecuencia de cosecha;
- cantidades/dosis de abono y efectos;
- durabilidad, desgaste y reparación de herramientas;
- clima, estaciones y adaptación geográfica;
- cupos/frecuencia de generación del vivero;
- comisiones, impuestos o reparto de ventas.

Estos valores deben residir en perfiles/configuración versionados una vez aprobados, no como constantes dispersas.

## 5. Secuencia técnica de implementación

**Fase A — núcleo sin economía ni interfaz**
1. Catálogo y perfiles versionados.
2. Identidad de planta y eventos append-only.
3. Lotes de semillas y ledger de lotes.
4. Custodia/ubicación única.
5. Pruebas unitarias e integración PostgreSQL para invariantes, idempotencia y concurrencia.

**Fase B — módulos de cultivo**
1. Diez parcelas definitivas.
2. Superficies y capacidad configurable.
3. Germinación, plantación, trasplante y crecimiento.
4. Cosecha e inventario de productos.
5. Abonos y herramientas después de definir sus parámetros.

**Fase C — administración y mercado**
1. Vivero con validación preproductiva fail-closed.
2. Ofertas y transferencia atómica de ejemplares.
3. Auditoría administrativa y vistas de mercado.

**Fase D — integración**
1. APIs aisladas bajo namespace MGR.
2. UI administrativa y del jugador.
3. pruebas completas y revisión de seguridad.
4. despliegue solo después de autorización expresa.

## 6. Política de migraciones y entornos

- La migración prototipo `014_mgr_farm.sql` no es el modelo definitivo.
- No editar ni ejecutar 014 hasta confirmar su estado real exclusivamente en la base de pruebas aislada. No asumir que está pendiente solo por documentación.
- Si nunca se aplicó en entornos relevantes, evaluar sustituir el prototipo por un esquema limpio; si ya se aplicó en un entorno que deba preservarse, crear migración nueva compatible. No hay datos agrícolas antiguos que migrar.
- No consultar ni modificar la base de producción para resolver el estado de este prototipo.
- No realizar SQL, deploy, merge ni cambios de variables como parte de esta especificación.

## 7. Criterios de aceptación del núcleo

- Instalación desde cero en PostgreSQL vacío de pruebas sin leer tablas agrícolas antiguas.
- Germinar una semilla crea exactamente una planta y un evento; reintentar con la misma referencia no duplica.
- Trasplantar conserva ID, edad, origen y eventos.
- Una ubicación duplicada se rechaza incluso bajo concurrencia.
- Los eventos productivos permanecen y bloquean la elegibilidad del vivero.
- Venta futura conserva el mismo ID y transfiere propiedad sin duplicar el ejemplar.
- Los saldos/inventarios nunca quedan negativos y los ledgers concilian.
- Tests demuestran que las rutas MGR solo usan entidades propias más identidad/saldo compartidos autorizados.

**Estado actual:** documento de arquitectura añadido a la rama de desarrollo. No se creó SQL, no se aplicaron migraciones, no se ejecutaron pruebas contra PostgreSQL, no se tocaron datos ni servicios y no hubo despliegue.


## 8. Jerarquía del catálogo botánico: grupos, especies y tipos

El catálogo se organiza en niveles, evitando tratar cada nombre común como una especie o cada cultivar como una especie distinta:

1. **Grupo de cultivo / familia comercial:** nombre con el que el jugador encuentra el cultivo (por ejemplo, Saúco, Grosella, Arándano o Rosa mosqueta). Es una agrupación de navegación y presentación; no constituye por sí misma una identidad biológica.
2. **Especie o taxón:** identidad botánica concreta dentro del grupo (por ejemplo, una especie de *Sambucus*). Cada taxón mantiene su propia ficha, perfil biológico, fuentes y requisitos de validación.
3. **Subespecie, variedad botánica, tipo horticultural o grupo:** se registra cuando la distinción tiene relevancia taxonómica o agronómica y está respaldada. No confundir variedad botánica con cultivar.
4. **Cultivar, selección o clon:** material seleccionado dentro del taxón, con sus características propias cuando estén documentadas.
5. **Ejemplar individual:** planta viva con ID permanente, vinculada a una identidad taxonómica y, si se conoce, al cultivar/selección. El ejemplar conserva su historial y perfil biológico aplicable.

### Reglas

- El jugador puede navegar primero por el grupo de cultivo y luego elegir especie y tipo/cultivar disponible.
- Cada especie dentro de un grupo conserva ficha y cuidados propios; no hereda automáticamente parámetros de otra especie del mismo grupo.
- Cada cultivar o tipo agronómico puede añadir requisitos o diferencias sobre el perfil de su especie. Las reglas heredadas solo se aplican cuando la evidencia permite hacerlo.
- Los alias regionales se guardan como nombres alternativos ligados al taxón correcto. Un alias no crea una especie ni un producto duplicado.
- Si un nombre común abarca varias especies, el sistema exige identificar la especie antes de crear semillas, plantines o ejemplares. Si no se conoce, permanece como material no identificado y no se habilita para simulación que dependa de esa identidad.
- Las fichas deben distinguir hechos confirmados, variación por región y datos aún desconocidos. No completar vacíos con cuidados genéricos inventados.
- La interfaz puede presentar un grupo unificado, pero los cuidados, compatibilidad, propagación, polinización, suelo, clima, poda, etapas y cosecha se calculan desde el perfil taxonómico y cultivar del ejemplar.
- Cambiar el nombre de presentación o agregar un alias nunca cambia la identidad botánica de un ejemplar existente.

### Ejemplo: Saúco

**Saúco** es el grupo de cultivo. Dentro se mostrarán las especies de *Sambucus* que se investiguen y aprueben (por ejemplo, *Sambucus nigra* y *Sambucus canadensis*, si ambas se seleccionan). Dentro de cada especie se podrán distinguir subespecies, tipos y cultivares con diferencias propias. Cada una tendrá sus cuidados documentados; no se supondrá que comparten clima, poda, polinización, propagación o calendario.

### Ejemplo: grosellas y arándanos

- **Grosella** agrupa especies distintas de *Ribes*, cada una con su ficha y, después, cultivares.
- **Arándano** agrupa los tipos/especies de *Vaccinium* que se seleccionen; highbush, rabbiteye y otros grupos no deben recibir una única ficha universal.
- Agraz y mortiño se muestran como nombres comunes/alias según región, ligados a la especie identificada; no se duplican por el nombre.

La jerarquía es conceptual y de catálogo. Los nombres concretos de tablas/relaciones y el SQL definitivo se resolverán al diseñar la implementación; este apartado no autoriza crear ni ejecutar migraciones.


### Regla obligatoria de fidelidad biológica y cuidados por especie

Cada especie/taxón tendrá un perfil biológico propio y sus cuidados deberán respetar sus necesidades documentadas. La pertenencia a un mismo grupo de cultivo no autoriza compartir automáticamente parámetros ni rutinas.

El perfil debe distinguir, cuando la evidencia lo requiera: clima y rango de adaptación, temperatura, frío/calor, luz, fotoperiodo, suelo, pH, textura, drenaje, humedad y riego, nutrición, poda, conducción/soporte, propagación, polinización y compatibilidad, fenología, reposo, etapas, plagas/enfermedades relevantes y cosecha.

Los cultivares, subespecies o tipos pueden especializar o ajustar el perfil de especie si existe evidencia. La procedencia y las condiciones regionales también se consideran. Las reglas comunes solo se reutilizan cuando su validez para ese taxón está respaldada; no se copian por conveniencia de programación.

Cada dato debe registrar fuente, región/contexto, nivel de confianza y fecha de revisión. Si falta información crítica, el sistema no inventará un cuidado ni simulará una respuesta precisa: marcará el dato como pendiente y bloqueará únicamente las acciones que dependan de él, hasta completar la investigación y aprobación.

La fidelidad agronómica prevalece sobre la simplificación técnica. La implementación podrá abstraer datos compartidos, pero nunca borrar diferencias biológicas reales.
