# Granja MGR — registro maestro de decisiones y continuidad

**Propósito:** conservar decisiones, restricciones, pendientes y estado real del trabajo para que el proyecto pueda continuar entre conversaciones sin perder contexto.

**Última actualización:** 2026-12-15 (fichas botánicas preliminares de las nueve especies de parcelas)
**Rama de trabajo:** `feature/granja-mgr-core-model-20261215`  
**Base conocida:** `7a7f3bc899e3c2c46249bbe0da5c44e8a67f306a`  
**Commit previo al registro:** `bbe78950e6c4f1af49b699a32f19f40abd92dbaa`

## 1. Principio rector aprobado

Granja MGR debe ser un ecosistema agrícola virtual lo más fiel posible a la realidad. No es solamente una lista de cultivos con tiempos arbitrarios. Debe representar ubicación, clima, estaciones, suelos, necesidades biológicas, propagación, crecimiento, floración, polinización, fructificación, cosecha, reposo, longevidad y comercialización de plantas vivas.

La simulación debe ser realista pero jugable: explicar los riesgos, permitir mitigaciones y evitar pérdidas arbitrarias. Las simplificaciones de juego deben conservar relaciones biológicas y agronómicas razonables.

La arquitectura debe admitir futuras familias vegetales, incluidas flores, ornamentales, aromáticas, medicinales y forestales, sin reconstruir los sistemas fundamentales.

## 2. Integración y aislamiento

- Granja MGR es una sección dentro de la Mini App Telegram Mini Granja existente; no es una aplicación separada.
- Comparte identidad del jugador y saldo MGR canónico.
- Mantiene separados parcelas, superficies, plantaciones, plantas vivas, semillas, frutos, insumos, cosechas y registros.
- No reutiliza estado, tablas, handlers ni catálogos de la granja común.
- No modificar la granja común ni sus cultivos sin aprobación expresa.
- El mercado MGR usa el saldo MGR existente y operaciones contables auditables.
- Cosechar frutos o flores no genera MGR automáticamente.

## 3. Arquitectura espacial aprobada: siete módulos

La organización acordada por el usuario es:

1. **Módulo 1 — Árboles, parcelas 1 a 5.** Reutilizar como referencia el sistema de parcelas que ya está desplegado en Mini Granja.
2. **Módulo 2 — Árboles, parcelas 6 a 10.** Mismo funcionamiento que el módulo 1; completa diez parcelas permanentes.
3. **Módulo 3 — Camellones con soporte.**
4. **Módulo 4 — Camellones de suelo ácido.**
5. **Módulo 5 — Hileras de arbustos.**
6. **Módulo 6 — Pérgolas y espalderas.**
7. **Módulo 7 — Suelo abierto para plantas y arbustos.**

Los módulos 1 y 2 reutilizan el patrón funcional/visual de parcelas existentes; no rediseñar desde cero el mecanismo de parcelas. Los módulos 3 a 7 son superficies nuevas y deben modelarse de acuerdo con huella, separación, suelo, soporte y capacidad real de las especies. No fijar capacidades arbitrarias antes de documentar dimensiones y espaciamientos.

## 4. Catálogo vegetal inicial

### Frutales/árboles y plantas de parcela
- Naranjo.
- Limonero.
- Peral.
- Ciruelo.
- Granado.
- Higuera.
- Aguacatero.
- Papaya.
- Kiwi (trepadora; requiere soporte y considerar polinización/sexo y cultivar).

Papaya se mantiene dentro de las nueve especies iniciales de la zona de árboles, según decisión anterior, aunque su forma biológica sea una planta/pequeño árbol y no un árbol leñoso convencional.

### Pequeños frutos y arbustos aprobados como candidatos
- Frambuesa.
- Zarzamora.
- Arándano.
- Grosella.
- Uchuva / uvilla / aguaymanto.
- Agraz.
- Mortiño.
- Murtilla / murta.
- Maqui.
- Calafate.
- Rosa mosqueta.
- Saúco.
- Curuba.
- Lulo / naranjilla.
- Taxo.
- Granadilla.

**Precaución taxonómica:** taxo y curuba pueden ser nombres regionales o entidades botánicas próximas/solapadas según región. No crear dos cultivos independientes hasta resolver identidad, especie y/o cultivar. La lista contiene candidatos aprobados, pero el mapeo final a códigos y superficies todavía requiere revisión.

### Exclusiones/decisiones de la granja común
- Frutilla y mango permanecen en la granja común. No retirarlos, renombrarlos ni alterar sus IDs.
- No proponerlos como novedades exclusivas de MGR.
- La auditoría previa en PostgreSQL no encontró inventario ni plantación de frutilla/mango entre los registros examinados; aun así, el usuario decidió dejarlos en el catálogo común para evitar riesgo técnico.
- Catálogo común verificado anteriormente: 25 cultivos, IDs 0–24; frutilla ID 10 y mango ID 22. No modificar.

## 5. Superficies y criterios agronómicos

Las cinco superficies describen el tipo de preparación, disposición o estructura aérea; todas las plantas enraizan en suelo:
- Camellones con soporte: cañas/ramas que requieren hileras y conducción.
- Camellones de suelo ácido: sustrato y pH controlados para especies acidófilas.
- Hileras de arbustos: separación entre filas y plantas, normalmente sin estructura aérea.
- Pérgolas y espalderas: estructura obligatoria para trepadoras.
- Suelo abierto: ejemplares con espacio individual o distribución según porte.

Cada especie tendrá requisitos específicos y huella/espaciamiento. Una superficie podrá admitir varias plantas si el diseño real lo permite, pero la capacidad se calcula desde dimensiones y espaciamiento, no desde números arbitrarios.

## 6. Ubicación y clima

- El jugador elige y confirma la ubicación de su granja; no se le asigna una región arbitrariamente.
- La ubicación es la ubicación ficticia de la granja y no equivale a la residencia del jugador.
- No usar GPS del dispositivo sin consentimiento separado.
- Guardar localidad, coordenadas confirmadas, elevación disponible, zona horaria, hemisferio, fuente, resolución y confianza.
- Construir perfil con normales climáticas históricas y variabilidad; usar tiempo reciente/pronóstico solo para eventos acotados, no como sustituto del clima histórico.
- Considerar temperatura mínima/media/máxima, lluvia, humedad, radiación/fotoperíodo, evapotranspiración, riesgo de heladas y horas de frío cuando corresponda.
- En regiones tropicales modelar temporadas húmedas/secas además de estaciones convencionales.
- Los datos regionales o de grilla no equivalen a microclima exacto de parcela; comunicar incertidumbre.
- Fuentes candidatas: Open-Meteo y NASA POWER. Revisar cobertura, resolución, atribución, licencia y condiciones comerciales antes de producción.
- Proveedores intercambiables, caché, perfiles versionados y operación degradada si una API falla. No consultar APIs en cada apertura, plantación o cosecha.
- Clima real como referencia; variabilidad mensual simulada reproducible/auditable.

Documento detallado: `GRANJA_MGR_CLIMA_REAL_Y_CALENDARIO.md`.

## 7. Reloj agrícola y biología

- Regla de juego conversada: **un día real equivale a un mes agrícola de juego**.
- Mantener separado tiempo real del servidor y fecha agrícola simulada de cada granja.
- No aplicar una suma de edad uniforme a todas las especies sin considerar dormancia, frío, temperatura, agua, fotoperíodo y fases biológicas.
- Distinguir edad hasta primera producción de tiempo de floración/cuajado/maduración del fruto.
- Diferenciar propagación por semilla, esqueje, división, plantín, injerto y portainjerto cuando alteren vigor, adaptación o edad productiva.
- Árboles y arbustos tendrán etapa juvenil, producción inicial, producción adulta y declive gradual; no desaparecerán súbitamente por un límite arbitrario.
- Las especies tendrán temporadas y ventanas de propagación/trasplante/cosecha propias.
- Incluir polinización, variedades compatibles y ejemplares masculinos/femeninos cuando aplique.
- Riesgos climáticos deben ser graduales, explicables y mitigables; no causar muerte aleatoria sin aviso.

## 8. Mercado de plantas vivas — decisión aprobada

Las plantas serán bienes vivos individuales comerciables entre jugadores, no simples semillas que cambian de nombre.

Ejemplo expresado por el usuario: un jugador compra una semilla, la propaga y la vende cuando es plantín de 1 mes, 6 meses, 1 año o un naranjo de 2 años. El vendedor fija el precio que quiera; otro jugador compra para continuar el desarrollo y acercarse a la cosecha.

El concepto se extiende a todas las familias vegetales, no solo frutales: flores, ornamentales, aromáticas, medicinales, forestales y futuras especies.

Cada ejemplar debe conservar identidad e historial:
- especie, variedad/cultivar, portainjerto cuando aplique;
- método de propagación y origen;
- fecha de propagación y edad biológica;
- etapa, tamaño/vigor y estado sanitario;
- ubicación de cultivo y trasplantes;
- historial de propietario/ventas;
- aclimatación y compatibilidad climática;
- requisitos de polinización y sexo cuando aplique.

El traslado de propiedad no rejuvenece, duplica ni reinicia la planta. Una planta plantada no se puede listar como inventario libre; extracción/trasplante debe tener reglas propias y posible estrés. El comprador ve compatibilidad y advertencias climáticas antes de comprar. La venta debe ser atómica, idempotente y protegida contra doble venta; precio libre fijado por vendedor, con saldo y registro transaccional. Comisiones/impuestos no están decididos.

Documento detallado: `GRANJA_MGR_MERCADO_PLANTAS_VIVAS.md`.

## 9. Economía MGR y límites

- Parcelas de árboles: compra definitiva, no alquiler.
- Semillas/plantines, superficies, abonos y herramientas de Granja MGR se compran con MGR.
- Herramientas/insumos MGR solo afectan la zona MGR.
- Cosechas MGR quedan en inventario MGR; no se convierten automáticamente en MGR.
- Las compras internas elegibles ya acordadas pueden tener distribución: 10% quema real en Mainnet, 30% fondo de premios y 60% tesorería general. Esto solo aplica a compras elegibles, no a depósitos, saldos retenidos, retiros, cosechas ni ventas comunes.
- No registrar una quema real con un mero asiento contable; la quema requiere transacción Mainnet.
- No alterar contrato MGR, pool, suministro, tesorería ni reglas de retiro sin autorización expresa.
- No fijar precios, rendimientos, recompensas o capacidades sin diseño y aprobación.
- El mercado entre jugadores redistribuye MGR; por sí solo no crea TON ni garantiza liquidez externa.

## 10. Estado técnico conocido (no confundir con diseño)

### Rama
`feature/granja-mgr-isolated-foundation-20261215`, separada de la rama/servicio que el usuario considera producción. Los cambios de esta línea son trabajo de diseño/feature; no se han desplegado.

### Archivos de fundación previamente creados
- `postgres-native/domains/mgr-farm/catalog.js`
- `postgres-native/domains/mgr-farm/rules.js`
- `postgres-native/domains/mgr-farm/persistence.js`
- `postgres-native/migrations/014_mgr_farm.sql`
- pruebas de dominio, ciclo de vida y persistencia bajo `postgres-native/test/`
- `postgres-native/GRANJA_MGR_ISOLATED_DESIGN.md`
- `postgres-native/GRANJA_MGR_CLIMA_REAL_Y_CALENDARIO.md`

### Implementado parcialmente en rama
- Catálogo provisional: nueve especies para parcelas de árboles y quince pequeños frutos.
- Reglas básicas de compra/plantación de árboles y validación de superficie.
- Persistencia transaccional parcial para compra de parcela, plantación de árbol y cosecha de fruta.
- Esquema SQL preliminar de tablas MGR aisladas.

### No implementado/no verificado
- Módulos UI 1–7.
- Sistema de ubicación, geocodificación y perfiles climáticos.
- Integración Open-Meteo/NASA POWER.
- Calendario y simulador agroclimático.
- Fichas biológicas validadas por especie/cultivar.
- Superficies 3–7 completas: compras, plantación, capacidad geométrica real.
- Inventario universal de plantas vivas y viveros.
- Mercado de compraventa y transferencia de propiedad.
- Propagación, injertos, portainjertos, polinización y trasplante.
- Adaptación climática, invernaderos y mitigaciones.
- Pantallas/API, migraciones aplicadas, pruebas PostgreSQL reales.
- Tests de la rama no deben darse por aprobados sin ejecutar y revisar resultados.

## 11. Restricciones operativas y de producción

- Servicio que el usuario identifica como producción: Railway `Mini-Granja-PostgreSQL`, rama `test/postgresql-full-suite-20261214`, PostgreSQL. No confundir con el servicio antiguo `Granja-server` en main/SQLite.
- No desplegar, fusionar, aplicar migraciones, modificar base, datos, variables ni servicios Railway sin autorización explícita.
- No borrar servicios, volúmenes ni backups.
- No afirmar que algo está probado/desplegado si solo está documentado o escrito en una rama.
- Mantener avances por lotes y evitar interrumpir al usuario con solicitudes repetidas de “continúa”.
- El usuario quiere documentación exhaustiva y continuidad; al cerrar cada bloque, actualizar este registro y los documentos específicos.

## 12. Próximos pasos priorizados

1. Completar documentación del modelo universal de planta viva y mercado.
2. Revisar el esquema actual de fundación y señalar brechas sin ejecutar migraciones.
3. Definir catálogo botánico/varietal y superficies, incluyendo huella/espaciamiento real.
4. Diseñar ubicación/clima con una prueba comparativa de cobertura para varias regiones y hemisferios.
5. Diseñar reloj agrícola y simulación mensual reproducible.
6. Elaborar fichas agronómicas de cada especie con fuentes y nivel de confianza.
7. Diseñar módulos UI 1–7 y flujos de vivero/mercado.
8. Implementar por fases en rama feature, con pruebas automatizadas y PostgreSQL aislado de pruebas.
9. Solo después de revisión y autorización, planificar cualquier despliegue.


## 13. Identidad digital de cada planta y tokenización futura — decisión aprobada

- Cada planta comercializable será un ejemplar individual con un identificador interno único y permanente, similar conceptualmente a un NFT por su identidad y trazabilidad, pero **sin acuñación ni tokenización blockchain en la etapa actual**.
- La identidad del ejemplar no cambia cuando cambia de propietario. La transferencia conserva edad biológica, especie, variedad/cultivar, método y fecha de propagación, estado actual e historial de acontecimientos.
- El registro interno de Mini Granja será la fuente de verdad para identidad, propiedad, estado e historial. La trazabilidad registrará acontecimientos relevantes (por ejemplo, propagación, trasplante, cambio de ubicación, hitos de desarrollo, venta y transferencia), sin exigir registrar cada variación menor o cada actualización diaria.
- No se requiere NFT en TON, contrato individual, transacción on-chain ni pago de gas por planta. Evitar costos de acuñación, despliegue, operación y complejidad innecesaria.
- La tokenización queda como posibilidad futura, no como requisito ni compromiso. Solo se reconsiderará si el mercado de plantas vivas demuestra actividad suficiente y existe justificación económica y operativa para asumir la inversión.
- La arquitectura interna debe mantener IDs estables y trazabilidad auditable para no cerrar la posibilidad de una futura representación/tokenización, pero no debe incorporar ahora dependencias blockchain ni diseñarse alrededor de una tokenización hipotética.


## 14. Auditoría de la fundación de identidad vegetal — 2026-12-15

Se revisaron en la rama feature el catálogo, las reglas, la persistencia, la migración 014 y la documentación del mercado. Esta revisión fue estática; no ejecutó pruebas ni aplicó SQL.

Hallazgos:
- El catálogo separa nueve especies de parcela y quince especies de superficies; todavía no define variedades/cultivares ni métodos de propagación.
- `mgr_farm_trees` crea un ID para el árbol, pero su identidad está ligada al registro de parcela y al propietario actual. La persistencia consulta y modifica por `player_id`; no existe transferencia de propietario.
- `mgr_farm_plantings` también tiene ID, pero carece de propietario transferible como entidad viva común, fecha de propagación, variedad, método de propagación, estado sanitario detallado e historial.
- La edad productiva actual se representa con `planted_at` y `mature_at`; no conserva por separado la fecha de propagación. Un trasplante podría reiniciar incorrectamente la edad si se usa plantación como origen.
- No existen todavía tablas/servicios para identidad universal, acontecimientos de vida, viveros, ofertas o compraventa.
- La migración 014 contiene tablas de parcelas, árboles, superficies, plantaciones, inventario y ledger, pero no un pasaporte vegetal común.
- El servicio de plantación en superficies y las operaciones completas de los módulos 3–7 no aparecen implementados en la persistencia revisada.

Decisión de diseño para mantenerlo simple:
1. El inventario de semillas puede seguir siendo cuantitativo, por lotes/cantidades.
2. Cuando una semilla germina y nace un ejemplar jugable —o cuando se incorpora un plantín de vivero— se crea un único ID permanente para esa planta.
3. Ese ID no cambia por crecimiento, trasplante, cambio de superficie ni venta.
4. Una ficha central conserva identidad y estado actual; un historial append-only guarda solo acontecimientos relevantes. No se registra cada pequeño cambio diario.
5. El propietario actual forma parte del estado de la planta. Los cambios de propietario se registran como acontecimientos auditables; no hace falta duplicar inicialmente el historial en varias tablas.
6. Las ubicaciones (parcela arbórea, superficie, vivero/inventario o transporte) se modelan como ubicación actual del mismo ejemplar, no como plantas nuevas.
7. Ofertas y operaciones de venta se añadirán como módulo separado cuando se implemente el mercado. La venta deberá bloquear el ejemplar y transferir saldo/propiedad de forma atómica e idempotente.

La forma concreta de integrar la identidad universal con `mgr_farm_trees` y `mgr_farm_plantings` debe definirse antes de una nueva migración. No duplicar IDs paralelos ni aplicar cambios a la migración 014 ya desplegada; la migración 014 sigue sin aplicarse según el estado conocido. Toda evolución permanece en feature hasta revisión y autorización.


## 15. Vivero administrativo y abastecimiento inicial del mercado — propuesta aprobada en concepto

El usuario propone que desde la pestaña administrativa se puedan generar existencias para el mercado de jugadores: semillas; plantines en diferentes edades/etapas de maduración; árboles y otras plantas en diferentes edades/etapas de desarrollo.

Regla obligatoria: el vivero administrativo nunca podrá generar ejemplares que ya estén dando frutos ni que hayan entrado en etapa productiva. Los ejemplares generados se destinarán a la venta en el mercado de jugadores. La restricción se aplica al momento de generación y debe volver a validarse al publicar la oferta; no debe poder eludirse cambiando manualmente el estado.

Semillas pueden ser existencias cuantitativas/lotes; cada plantín o árbol creado como ejemplar individual recibe un ID permanente y pasaporte. La edad/etapa inicial se registra como parte de su origen y no se reinicia al venderse. Debe quedar identificado que el origen fue vivero administrativo, quién lo generó y cuándo, con auditoría de la acción administrativa.

El sistema debe diferenciar stock de semillas (lotes/cantidades) de ejemplares vegetales individuales (plantines/árboles). Las plantas administrativas se publican como stock del vivero/mercado y se venden a jugadores; no se confunden con regalos administrativos ni con plantas productivas. No se ha decidido aún el precio, límite de stock, frecuencia de generación ni si la publicación será automática o requerirá confirmación administrativa; no inventar esos parámetros.

La operación debe respetar la economía MGR existente y los controles del mercado. No crear MGR, no modificar balances por generar plantas y no aplicar la distribución 10/30/60 hasta que exista una compra elegible y se confirme que esa regla aplica al tipo de venta. No dar por aprobada una comisión ni un precio.


## 16. Diseño funcional del vivero administrativo y abastecimiento del mercado — 2026-12-15

Se documentó el flujo completo en `postgres-native/GRANJA_MGR_VIVERO_ADMINISTRATIVO_Y_FLUJO_MERCADO.md`.

Principios y controles definidos:
- Separar semillas almacenadas por lote/cantidad de plantines, arbustos y árboles juveniles como ejemplares individuales con ID permanente.
- Todo ejemplar administrativo se origina como `admin_nursery`, con actor, fecha, método de propagación, edad/fecha de origen y versión de ficha biológica.
- Regla estricta: nunca generar ni publicar ejemplares que hayan entrado en etapa productiva o tengan historial de fruto/cosecha.
- Validación fail-closed: si faltan datos o ficha biológica suficiente, se rechaza la generación/publicación; no se presume que el ejemplar es juvenil.
- La etapa biológica se deriva de datos y eventos verificables, no de una etiqueta editable por el administrador.
- Separar inventario del vivero y oferta activa. La publicación vuelve a validar la elegibilidad y la custodia.
- La oferta referencia el mismo ID de planta; la venta transfiere el mismo ejemplar y conserva edad, origen e historial.
- Compra/transferencia futura debe ser atómica, idempotente y protegida contra doble venta/concurrencia.
- Generar stock no crea MGR ni altera saldos. Los precios, cupos, comisiones, destino de ingresos y aplicación de 10/30/60 siguen sin decidirse.
- Se propone una entidad de identidad vegetal universal, eventos append-only, lotes de semillas, ofertas y transacciones de mercado. No es SQL definitivo ni una orden de migración.

Estado: solo documentación. No se creó código ni migración; no se ejecutaron pruebas; no se modificó base de datos; no hubo merge ni despliegue. Producción/Railway permanecen intactos.



## 17. Identidad vegetal universal e integración de árboles/plantaciones — 2026-12-15

Documento técnico: `postgres-native/GRANJA_MGR_IDENTIDAD_VEGETAL_UNIVERSAL.md`.

Diseño recomendado:
- Crear una entidad central `mgr_farm_plants`, una fila por ejemplar vivo, con ID permanente, especie/variedad, método y fecha de propagación, origen, etapa biológica, inicio productivo, estado sanitario y propietario/custodio actual.
- La edad biológica se deriva de la fecha de propagación y calendario agrícola; `planted_at` representa ubicación/plantación, no nacimiento.
- Mantener `mgr_farm_trees` y `mgr_farm_plantings` como registros especializados de cultivo (parcela/superficie y datos de cosecha), enlazados a un único `plant_id`. Sus IDs legacy no se reutilizan como identidad universal.
- Una planta tiene una sola ubicación vigente y no puede estar a la vez en vivero, parcela y superficie.
- Añadir historial append-only de acontecimientos relevantes; correcciones se registran, no borran silenciosamente hechos previos.
- Semillas permanecen como lotes/cantidades; el ID individual nace al germinar o al incorporar un plantín individual.
- Vivero y mercado referencian el mismo ejemplar. Generación y publicación validan etapa preproductiva; venta transfiere propiedad sin cambiar ID, edad ni historial.
- La propiedad central debe reconciliarse con columnas legacy durante la transición; discrepancias provocan rechazo, no una elección silenciosa.
- La baja de jugadores no debe borrar en cascada la identidad/historial de plantas que puedan cambiar de dueño.

Estrategia de migración pendiente:
- No se modificó ni aplicó SQL.
- Antes de decidir 014 versus una migración nueva, comprobar su estado real en una base de pruebas aislada autorizada. El dato histórico de que 014 estaba pendiente no sustituye esa comprobación.
- Preservar IDs legacy y hacer backfill auditado; detectar huérfanos/duplicados antes de imponer restricciones.
- No consultar ni modificar producción para esta tarea.

Estado: solo diseño/documentación. No hubo cambios de código, migraciones, DB, tests, merge ni despliegue.


## 18. Aclaración definitiva: Granja MGR es un sistema agrícola nuevo — 2026-12-15

El usuario aclaró expresamente que no existen plantas que deban migrarse: las plantas y árboles del sistema agrícola anterior pertenecen a otro sistema. **Granja MGR será un sistema nuevo e independiente.**

Esta decisión reemplaza cualquier plan previo de adaptar, enlazar, reconciliar o migrar las filas de `mgr_farm_trees` y `mgr_farm_plantings` del prototipo o de cualquier sistema agrícola anterior.

Reglas:
- Cero migración de plantas, árboles, plantaciones, semillas, frutos, cosechas o inventarios del sistema anterior.
- Cero backfill, importación o conversión de IDs agrícolas antiguos.
- La identidad universal de cada planta se crea nativamente en el dominio MGR.
- Las tablas y el código preliminar de la rama feature son prototipos técnicos que pueden rediseñarse/reemplazarse antes de implementar; no representan datos heredados que haya que preservar.
- MGR tendrá su propio catálogo botánico, lotes de semillas, plantas, ubicaciones, superficies, vivero, eventos, inventarios, mercado y servicios.
- Las únicas integraciones compartidas previstas son identidad/cuenta del jugador y saldo MGR canónico/ledger financiero autorizado. No dependerá del sistema agrícola anterior.

Modelo lógico limpio: `postgres-native/GRANJA_MGR_MODELO_DATOS_NUEVO_INDEPENDIENTE.md`.

La identidad universal descrita en `GRANJA_MGR_IDENTIDAD_VEGETAL_UNIVERSAL.md` queda corregida por su sección 10: ya no se propone conectar ni hacer backfill desde registros agrícolas anteriores.

Próximo criterio técnico: revisar el prototipo de la rama y diseñar una base MGR instalable desde cero en un entorno de pruebas vacío. No ejecutar la migración 014 ni SQL hasta cerrar el nuevo diseño y verificar su estado solo en entornos de desarrollo/prueba. No tocar producción.

Estado de esta corrección: documentación solamente; no se modificó código, DB, datos ni servicios; no se ejecutaron pruebas, merge ni despliegue.



## 19. Arquitectura del núcleo independiente — 2026-12-15

Nueva especificación técnica: `postgres-native/GRANJA_MGR_ARQUITECTURA_NUCLEO_INDEPENDIENTE.md`.

Se consolidó el modelo limpio de datos:
- Catálogo botánico y perfiles biológicos versionados.
- Lotes cuantitativos de semillas con ledger propio.
- Identidad universal `mgr_plants` para ejemplares individuales.
- Historial append-only de eventos biológicos, ubicación y propiedad.
- Parcelas definitivas, superficies y relaciones de cultivo enlazadas al mismo `plant_id`.
- Vivero administrativo y mercado como dominios separados que referencian el mismo ejemplar.
- Inventario separado para frutos, fertilizantes, herramientas y materiales.

Se definieron invariantes de integridad, concurrencia, idempotencia y contabilidad, además de criterios de aceptación para una futura instalación limpia en PostgreSQL de pruebas.

**Corrección operativa importante:** la migración `014_mgr_farm.sql` y el código existente son prototipos. No representan datos que deban preservarse ni deben ejecutarse automáticamente. No hay migración de plantas antiguas. Antes de decidir el número o contenido de la migración limpia, se debe comprobar el estado de 014 únicamente en un entorno de pruebas aislado autorizado.

Rama nueva de trabajo: `feature/granja-mgr-core-model-20261215`, creada desde `feature/granja-mgr-isolated-foundation-20261215`.

Estado de este bloque: documentación técnica añadida y registrada en Git. No se creó SQL ni código ejecutable; no se ejecutaron pruebas ni consultas a bases de datos; no se tocó producción, Railway, balances ni datos de jugadores; no hubo merge ni despliegue.


## 20. Fichas botánicas preliminares de las nueve especies de parcelas — 2026-12-15

Documento: `postgres-native/GRANJA_MGR_FICHAS_BOTANICAS_PARCELAS_V1.md`.

Se realizó una primera investigación botánica para naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi. Hallazgos que afectan directamente al modelo:
- Naranjo y limonero requieren registrar cultivar y portainjerto; el patrón influye en vigor, arquitectura, rendimiento, calidad y tolerancia a estrés.
- Peral debe distinguir grupos europeos y asiáticos, sus ventanas de floración y compatibilidad de polinización; también difieren en el punto de cosecha y maduración.
- “Ciruelo” no es una unidad suficientemente precisa: se deben separar grupos europeos, japoneses y otros híbridos, con matrices de compatibilidad propias.
- Higuera debe distinguir tipos común, Smyrna, San Pedro y caprifigo; sus requisitos de polinización son distintos.
- Aguacate necesita ficha de cultivar, tipo floral A/B, polinizadores y drenaje; el anegamiento aumenta el riesgo de pudrición radicular.
- Papaya es una planta herbácea arborescente, no un árbol leñoso; presenta plantas masculinas, femeninas y hermafroditas, y el sexo no debe asignarse arbitrariamente a una plántula.
- Kiwi es una liana leñosa de conducción; muchas variedades son dioicas y requieren macho compatible, hembra y floración coincidente.

Se separaron hechos respaldados de parámetros pendientes. No se copiaron tiempos, temperaturas, horas de frío, rendimientos ni distancias regionales como constantes universales. Granado y los cultivares concretos de cítricos requieren investigación adicional antes de habilitar sus fichas productivas.

Estado: investigación/documentación solamente. No se modificó catálogo ejecutable, SQL, base de datos, balances, servicios ni producción; no se ejecutaron pruebas ni despliegues.


### Addendum de investigación botánica — 2026-12-15

Se amplió `GRANJA_MGR_FICHAS_BOTANICAS_PARCELAS_V1.md` con evidencia adicional:
- Granado (*Punica granatum*) es generalmente autofértil/autopolinizante; visitantes florales pueden contribuir a la transferencia de polen. Puede conducirse como arbusto o arbolito. La propagación vegetativa por esqueje conserva mejor el tipo que la semilla.
- En cítricos, la propagación por injerto de yema conserva la identidad varietal y puede adelantar la entrada en producción frente a plantas de semilla. Mantener copa/cultivar y portainjerto como datos separados.
- No se incorporaron cifras regionales de clima, espaciamiento, producción ni fertilización como constantes universales.

Fuentes: University of Georgia Cooperative Extension, Utah State University Extension, University of Arizona y University of Minnesota Extension (URLs detalladas en el documento botánico).

Estado: documentación e investigación; sin cambios de código, SQL, DB, balances, producción ni despliegues.


## 21. Fichas botánicas preliminares de pequeños frutos — 2026-12-15

Documento: `postgres-native/GRANJA_MGR_FICHAS_BOTANICAS_PEQUENOS_FRUTOS_V1.md`.

Se documentaron los 16 nombres aprobados: frambuesa, zarzamora, arándano, grosella, uchuva, agraz, mortiño, murtilla/murta, maqui, calafate, rosa mosqueta, saúco, curuba, lulo/naranjilla, taxo y granadilla.

Hallazgos de diseño:
- Frambuesa y zarzamora necesitan cohortes/edades de cañas propias (primocañas/floricañas); la edad de la planta madre no sustituye la edad de sus tallos.
- Arándano comercial requiere suelo/sustrato ácido y húmedo pero aireado; se deben seleccionar grupos/cultivares y sus necesidades de frío, no asumir una especie genérica.
- Grosella debe separar *Ribes nigrum*, *R. rubrum* y *R. uva-crispa*.
- Uchuva (*Physalis peruviana*) tiene flores hermafroditas; hay evidencia de autopolinización y cruzada, no de necesidad de plantas macho/hembra.
- Agraz y mortiño pueden ser nombres regionales de *Vaccinium meridionale*; no crear dos cultivos duplicados por el nombre común.
- Murtilla (*Ugni molinae*) es un arbusto perenne y la polinización cruzada/visitantes florales favorecen producción en las fuentes técnicas consultadas.
- Maqui (*Aristotelia chilensis*) es generalmente dioico; para producción fiable hay que registrar individuos femeninos y masculinos, pero literatura describe dioecia incompleta.
- Calafate (*Berberis microphylla*) presenta propagación por semilla y rizoma, dormancia y polinización por insectos; no asumir valores universales.
- Rosa mosqueta requiere identificar especie exacta y evaluar riesgo ecológico/invasividad antes de habilitarla.
- Saúco requiere definir especie/cultivar; esquejes permiten conservar material seleccionado, mientras semilla genera variabilidad.
- Curuba y taxo pueden ser nombres regionales de *Passiflora tripartita* var. *mollissima*; se mantienen como una ficha provisional hasta identificar un taxón distinto.
- Granadilla (*Passiflora ligularis*) es especie distinta; lulo (*Solanum quitoense*) es planta de porte herbáceo/arbustivo y la polinización por vibración puede ser relevante.

Se registraron fuentes técnicas y científicas, con contexto geográfico y advertencia de no extrapolar cifras regionales. Los parámetros de juego (edades, rendimientos, distancias, dosis, horas de frío, precios y ciclos) siguen pendientes. El usuario indicó que las mecánicas de sexo, injertos, herramientas y objetos se diseñarán después de consolidar la biología.

Estado: documentación e investigación solamente. No se modificó código, SQL, DB, catálogo activo, balances, configuración ni producción; no se ejecutaron pruebas ni despliegues.


## 22. Resoluciones taxonómicas de pequeños frutos — 2026-12-15

Documento: `postgres-native/GRANJA_MGR_RESOLUCIONES_TAXONOMICAS_PEQUENOS_FRUTOS_ADDENDUM_V1.md`.

Se profundizó la revisión de nombres regionales y especies:
- *Vaccinium meridionale* corresponde a agraz y también mortiño colombiano en distintas regiones; *Vaccinium floribundum* es otra especie llamada mortiño en el uso andino. No se deben fusionar ni crear duplicados por alias.
- Curuba de Castilla se asocia a *Passiflora tripartita* var. *mollissima* (sinónimo histórico *P. mollissima*). “Taxo” puede ser alias regional, pero *P. tarminiana* es otra especie y requiere ficha propia si se incluye.
- Rosa mosqueta agrupa varias especies de *Rosa*. *R. rubiginosa* está registrada como introducida e invasora en Argentina; exigir identificación taxonómica y evaluación regional de bioseguridad.
- Se conserva la separación de grosellas (*Ribes nigrum*, *R. rubrum* y *R. uva-crispa*).
- Saúco permanece como grupo provisional hasta seleccionar especie/cultivar de *Sambucus*.

El documento incluye fuentes botánicas, institucionales y de biodiversidad. No se fijaron parámetros de juego ni se habilitaron cultivos. La investigación continúa para comparar especies y cultivares regionales.

Estado: documentación únicamente; sin código, SQL, DB, catálogo ejecutable, balances, producción, pruebas ni despliegues.


## 23. Jerarquía botánica del catálogo y cuidados por especie/tipo — 2026-12-15

El usuario definió que un cultivo visible como “Saúco” puede agrupar distintas especies y que dentro de cada especie se distinguirán tipos/variedades/cultivares, cada uno con su identidad y cuidados propios.

Se establece la jerarquía conceptual:
1. Grupo de cultivo o familia comercial (nombre de navegación: Saúco, Grosella, Arándano, Rosa mosqueta, etc.).
2. Especie/taxón botánico.
3. Subespecie, variedad botánica o tipo agronómico, cuando corresponda.
4. Cultivar, selección o clon, si está identificado.
5. Ejemplar individual con ID permanente y pasaporte vegetal.

Reglas:
- El grupo es una agrupación de presentación, no una identidad taxonómica.
- Cada especie tendrá ficha y cuidados propios; no hereda automáticamente los de otras especies agrupadas.
- Los tipos/cultivares añaden diferencias cuando exista evidencia.
- Alias regionales no crean especies ni inventarios duplicados.
- La especie debe identificarse antes de habilitar generación de semillas, plantines o ejemplares que requieran perfil biológico.
- Si la identidad es insuficiente, el material permanece pendiente y no se simula con parámetros genéricos inventados.
- Los cuidados se derivan de taxón, tipo/cultivar, procedencia y condiciones regionales.

Ejemplo: “Saúco” será el grupo; dentro se investigarán especies de *Sambucus*; dentro de cada especie se podrán distinguir tipos y cultivares. El catálogo no ha decidido todavía cuáles estarán disponibles. La misma jerarquía se aplicará a grosellas, arándanos, zarzamoras, cítricos y otros grupos diversos.

La especificación de arquitectura y el addendum taxonómico incorporan esta jerarquía. Es una decisión de organización e investigación; no habilita cultivos ni autoriza código, SQL, DB, despliegue o cambios en producción.


## 24. Cuidados fieles a la biología de cada especie — 2026-12-15

El usuario confirmó expresamente que cada especie debe recibir sus propios cuidados y que el juego debe respetarlos.

Regla fundamental:
- Cada especie/taxón tendrá perfil biológico y cuidados propios, no heredados automáticamente del grupo comercial ni de otra especie cercana.
- Los cultivares, subespecies y tipos tendrán ajustes adicionales cuando las diferencias estén respaldadas.
- Las necesidades se investigarán en contexto regional y contemplarán, cuando corresponda, clima, temperatura, luz, suelo, pH, drenaje, agua, nutrición, poda, conducción, propagación, polinización, compatibilidad, fenología, reposo, sanidad y cosecha.
- Se podrán compartir reglas técnicas entre especies solo cuando exista evidencia de que son aplicables a ambas; no por comodidad del código.
- Cada dato conservará fuente, contexto geográfico, confianza y revisión.
- Cuando falte evidencia crítica, no se inventarán valores ni cuidados. El atributo quedará pendiente y se bloquearán las operaciones que dependan de él hasta resolverlo.
- La fidelidad biológica prevalece sobre la simplificación de implementación.

Esta regla se aplica a todos los grupos de Granja MGR: árboles, arbustos, pequeños frutos, trepadoras y futuras incorporaciones.

Estado: decisión de diseño/documentación; no modifica catálogo activo, código, SQL, DB, economía, Railway ni producción.


## 25. Matriz agronómica inicial de cuidados por especie — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_MATRIZ_CUIDADOS_PEQUENOS_FRUTOS_V1.md`, con una matriz comparativa inicial para pequeños frutos y arbustos, fuentes técnicas y pendientes de investigación.

Criterios:
- Los perfiles se separan por taxón: highbush, rabbiteye, southern highbush y lowbush no son una receta única de arándano; *Ribes nigrum*, *R. rubrum* y *R. uva-crispa* requieren fichas distintas.
- En *Rubus*, la planta madre/corona y las cañas tienen edades y ciclos distintos; la poda depende de si el cultivar fructifica en primocaña o floricaña y de su hábito.
- Uchuva (*Physalis peruviana*) no recibe sexos masculino/femenino como regla general.
- Agraz (*Vaccinium meridionale*) no hereda parámetros de arándano alto.
- Murtilla, maqui, calafate y especies nativas requieren procedencia/ecotipo y validación regional.
- Saúco permanece como grupo sin especie/cultivar definitivo; rosa mosqueta y taxo también quedan condicionados a identidad taxonómica/material.
- Cada recomendación conserva su región/sistema de origen. No se convierte una pauta regional en constante global.
- Si faltan datos críticos, se deja pendiente y se bloquean las operaciones dependientes; no se inventan cuidados.

Estado: matriz documental V1 creada en rama feature. No se modificó código, SQL, DB, producción, economía ni despliegue. La matriz no habilita todavía ningún cultivo.


## 26. Evidencia ampliada de especies andinas y patagónicas — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_ADDENDUM_NATIVAS_ANDINAS_PATAGONICAS_V1.md`, con revisión de agraz, mortiño, maqui, calafate y murtilla.

Resoluciones:
- *Vaccinium meridionale* (agraz) y *Vaccinium floribundum* (mortiño andino) son taxones diferentes aunque algunos nombres comunes se solapen. El agraz tiene experiencias de propagación y cultivos ex situ pequeños en Colombia, pero el manejo productivo sigue poco estandarizado. El mortiño andino presenta domesticación limitada y riesgos de conservación del páramo; no habilitar producción masiva con parámetros inventados.
- *Aristotelia chilensis* (maqui) es generalmente dioico. Registrar sexo del ejemplar cuando esté confirmado y diseñar polinizantes compatibles. No fijar proporciones macho/hembra universales.
- *Berberis microphylla* (calafate) se propaga por semilla y rizoma. Los protocolos de estratificación/germinación varían entre accesiones y estudios; registrar lote/procedencia/tratamiento, no una cantidad fija universal de horas de frío.
- *Ugni molinae* (murtilla) cuenta con variedades seleccionadas Red Pearl INIA y South Pearl INIA, además de ecotipos. El manual FIA/INIA aporta recomendaciones comerciales regionales; diferenciar cultivar, procedencia y zona de adaptación.
- Para las cuatro especies se mantienen pendientes de validación regional; la documentación no habilita todavía cultivos, parámetros de juego ni economía.

Estado: addendum documental creado en rama feature. Sin cambios de código, SQL, DB, catálogo activo, producción o Railway.


## 27. Evidencia ampliada: saúcos, rosas mosqueta y pasifloras — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_ADDENDUM_SAUCO_ROSA_MOSQUETA_PASIFLORAS_V1.md`, con revisión de identidad taxonómica, adaptación, propagación, polinización, soporte y bioseguridad.

Resoluciones:
- **Saúco:** para Argentina, el Código Alimentario reconoce *Sambucus australis* y *S. nigra*. *S. canadensis* se conserva como referencia comparativa internacional con su situación taxonómica explícita. No combinar perfiles de frío, polinización, poda o cosecha entre especies/procedencias.
- **Rosa mosqueta:** el Código Alimentario lista *Rosa rubiginosa* y *R. canina*. *R. rubiginosa* es introducida e invasora en ambientes patagónicos, con uso controlado según la referencia oficial consultada; cualquier propagación, traslado o venta futura deberá comprobar jurisdicción y medidas de contención. La aptitud alimentaria no equivale a autorización ambiental.
- **Curuba/taxo:** curuba de Castilla se documenta como *Passiflora tripartita* var. *mollissima*. «Taxo» puede designar otros materiales, incluido *P. tarminiana*; no duplicar ni fusionar sin identificación.
- **Granadilla:** *P. ligularis* es trepadora de ambientes andinos húmedos de altura; requiere soporte. La fuente UF/IFAS consultada la describe como autocompatible, pero los polinizadores pueden influir en cuaja. No exigir ejemplares macho/hembra.
- **Pasifloras:** la compatibilidad reproductiva varía entre especies; no extrapolar la biología floral de *P. edulis* a otras pasifloras.
- Los rangos ambientales citados proceden de regiones y sistemas productivos específicos; quedan como evidencia contextual, no parámetros universales del juego.

Estado: addendum documental creado en rama feature. Sin cambios de código, SQL, DB, catálogo activo, economía, producción o Railway.


## 28. Evidencia inicial de árboles frutales aprobados — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md`, con revisión inicial de naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi.

Resoluciones:
- **Cítricos:** el ejemplar debe registrar copa/cultivar y portainjerto por separado. El pie modifica adaptación y sanidad; las combinaciones pueden diferir en susceptibilidad a tristeza. En Argentina la producción/comercialización de plantas cítricas está sujeta a fiscalización y trazabilidad de INASE; el juego no simulará certificación oficial.
- **Peral:** requerimiento de frío y polinización dependen del cultivar y región. Williams puede producir partenocárpicamente, pero la polinización compatible puede mejorar características del fruto. La coincidencia de floración debe comprobarse regionalmente.
- **Ciruelo:** separar tipos europeos/japoneses y cultivares. Silvana INTA es un ejemplo documentado de material japonés con unas 510 horas de frío y autoincompatibilidad; no extrapolar a todos los ciruelos.
- **Granado:** existe guía técnica argentina INTA 2025; antes de fijar parámetros hay que extraer y revisar el texto íntegro. Se dejan valores productivos pendientes.
- **Higuera:** distinguir higuera común, San Pedro, Esmirna y cabrahiguera. Brevas e higos se producen sobre cohortes de madera diferentes; poda y necesidad de caprificación dependen del tipo/cultivar.
- **Aguacatero:** registrar cultivar, tipo floral A/B y portainjerto; la sincronía floral depende de temperatura. La evidencia argentina recuperada no alcanza todavía para fijar un perfil local cuantitativo.
- **Papaya:** especie tropical; INTA Argentina documenta sensibilidad al frío, preferencia por buen drenaje y tipos florales. Sexo/tipo floral individual se mantiene desconocido hasta que pueda observarse y confirmarse.
- **Kiwi:** separar especies y cultivares de *Actinidia*. Hayward es femenino y requiere polinizadores masculinos compatibles; las cifras de frío consultadas corresponden al sudeste bonaerense y no son universales. Exige soporte y drenaje con suministro hídrico suficiente.
- Todos los datos quedan contextualizados por taxón, cultivar, portainjerto, procedencia y región. Donde falte evidencia crítica, el atributo queda pendiente y la operación dependiente se bloquea.

Estado: addendum documental creado en rama feature. No se modificaron código, SQL, DB, catálogo ejecutable, economía, producción ni Railway.


## 29. Evidencia ampliada de palta y granado — 2026-12-15

Se amplió `postgres-native/GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md` con las secciones 13–16.

**Palta — *Persea americana*:**
- Se incorporó el manual argentino INTA/UNNE de 2025, EEA Reconquista.
- Diferencia las razas hortícolas antillana, mexicana y guatemalteca; los cultivares comerciales pueden ser híbridos, por lo que no se deduce la raza solo del nombre.
- Registra ejemplos de cultivares tipo A (Hass, Lula, Reed, Duke, Mexicola) y tipo B (Fuerte, Bacon, Ettinger, Edranol, Zutano). La fase floral es hermafrodita y dicógama, no árboles masculinos/femeninos separados. La temperatura regional puede alterar la sincronía.
- Los insectos polinizadores son relevantes; la comunidad local argentina requiere caracterización. No reducir polinización a la presencia obligatoria de un árbol del grupo opuesto.
- Se documentan sensibilidad radicular al anegamiento, necesidad de drenaje/oxígeno, diferencias de agua por raza, riesgos térmicos, viento, daño solar y variación de fenología.
- Se registran portainjertos clonales y de semilla evaluados por productividad, tamaño y tolerancias. Las calificaciones se mantienen asociadas a la fuente, sin universalizarlas.
- Las fechas fenológicas y de cosecha citadas para Corrientes son referencias regionales, no constantes del juego.

**Granado — *Punica granatum*:**
- Se confirmó la guía técnica INTA 2025, de las EEA Concepción del Uruguay y Paraná, pero el acceso de esta revisión solo permitió verificar metadatos, no extraer el texto íntegro; no se le atribuyen parámetros no comprobados.
- Se incorporó evidencia argentina UNJu/INTA Yuto: ensayo comercial de Wonderful, 116 y Acco durante 2013–2015. Wonderful presentó diferencias morfométricas respecto de las otras variedades y dos floraciones con diferencias entre cohortes de frutos.
- Cultivar y cohorte de floración deben quedar individualizados. Requerimientos de frío, agua, polinización, poda, rendimiento y calendario siguen pendientes de fuente primaria completa.

Estado: addendum actualizado y registro maestro documentado en rama feature. Sin cambios de código, SQL, DB, catálogo activo, economía, producción o Railway.


## 30. Evidencia varietal ampliada: cítricos, perales y ciruelos — 2026-12-15

Se amplió `GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md` con las secciones 17–22.

- **Cítricos:** se documentaron cultivares registrados por INTA San Pedro en material de incremento 2019: New Hall, Lane Late, Valencia Late, Washington, Montenegrina, Murcott, Marsh, Flame, Nagami, Tahití, Génova, Okitsu y Sutil. Se distingue naranja, mandarina, tangor, satsuma, pomelo, kumquat, lima y limón. Se amplió la revisión de portainjertos: trifolio Concordia, citrange Troyer y nuevos híbridos evaluados en Bella Vista. No se fija pie universal; copa, pie, compatibilidad, suelo, clima y sanidad deben evaluarse conjuntamente.
- **Peral:** se confirma la relevancia argentina de Williams, Packham's Triumph y Beurré D'Anjou. Williams y Packham's son autoincompatibles; Williams puede presentar partenocarpia, pero eso no equivale a autocompatibilidad. D'Anjou presenta cierto grado de autocompatibilidad según la fuente INTA, aunque se recomiendan polinizantes. Floración y cosecha varían por genotipo, campaña y microzona.
- **Ciruelo:** INTA San Pedro diferencia grupos europeos y japoneses por destino y características del fruto; la mayoría requiere polinización cruzada compatible y floración superpuesta. Silvana INTA se mantiene como ejemplo varietal japonés de unas 510 horas de frío y autoincompatibilidad, sin extrapolarlo a otros cultivares.
- Se incorporaron fuentes INTA/UNNE y se ampliaron pendientes sobre portainjertos, sanidad, requerimientos térmicos y perfiles varietales.

Estado: documentación e investigación en rama feature. No se modificó código, SQL, DB, catálogo ejecutable, economía, balances, contrato, Railway ni producción. No se ejecutaron pruebas ni despliegues.


## 31. Compatibilidad copa–portainjerto cítrico — 2026-12-15

Se amplió `GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md` con las secciones 23–24, basadas en el catálogo INTA Concordia de 2019 y fuentes argentinas complementarias.

Hallazgos relevantes:
- Trifolio Concordia no se recomienda con Murcott, New Hall ni limón Eureka; Rubidoux no se recomienda con New Hall, Fukumoto, Murcott ni W. Murcott.
- Citrumelo 4475 no se aconseja con Murcott, naranja Roble, limoneros ni limas en general; tiene sensibilidad a cancrosis documentada.
- Flying Dragon es enanizante y puede reducir tamaño de copas de limón, pero no se recomienda con Eureka.
- Limonero rugoso se recomienda en contextos húmedos/cálidos y suelos arenosos profundos; es sensible al frío y puede afectar calidad interna de fruta.
- Rangpur tolera relativamente bien salinidad y suelos calcáreos, pero es poco tolerante al frío.
- Naranjo agrio puede adaptarse a ciertos suelos difíciles, pero es muy sensible a tristeza en combinaciones con copas dulces; no usar como pie genérico.
- Citrange Troyer tiene recomendación contextual para suelos arenosos/franco-arenosos y algunos usos industriales/Murcott.
- Se separan compatibilidad hortícola, adaptación edáfica/climática, respuesta sanitaria, calidad/vigor y trazabilidad del vivero.
- La investigación de tetraploidía de 2025 se documenta como selección genética, no como prueba de superioridad agronómica.

Las restricciones y recomendaciones del catálogo corresponden al contexto de Concordia/Río Uruguay y deben validarse antes de extrapolar a otras regiones argentinas. Los datos ausentes permanecen pendientes; no se crean compatibilidades por defecto.

Estado: documentación en rama feature; sin cambios de código, SQL, DB, catálogo ejecutable, economía, balances, contrato, Railway o producción. No se ejecutaron pruebas ni despliegues.


## 32. Evidencia regional complementaria de portainjertos cítricos — 2026-12-15

Se amplió el addendum de árboles frutales con las secciones 25–26:
- **Cleopatra (*Citrus reshni*):** INTA describe árboles de vigor medio, entrada productiva tardía, adaptación relativa a suelos pesados/arcillosos y salinos, con fruta de buena calidad y tamaño generalmente menor. No se equipara salinidad con tolerancia al anegamiento.
- **X639:** EEAOC documenta el híbrido Cleopatra × trifolio, compatibilidad con Eureka/Lisboa en contexto tucumano, vigor semienano y susceptibilidad moderada a *Phytophthora* y a exocortis.
- **Flying Dragon:** EEAOC documenta reducción de tamaño y alta eficiencia en limoneros tucumanos; el catálogo de Concordia desaconseja Eureka sobre ese pie. Las fuentes no se promedian: se conserva región y combinación exacta.
- **Materiales EEAOC:** se registran nombres concretos de selecciones e híbridos liberados o difundidos (Citrandarin 61 AA3, Citrumelo 75 AB/79 AC, 81 G220/81 G513, Benton, C35, Rubidoux, 16/6, Sunki y X639), pendientes de fichas completas por combinación.
- Se establece procedimiento para resolver discrepancias regionales sin inventar compatibilidad universal.

Estado: documentación en rama feature; sin código, SQL, DB, catálogo ejecutable, economía, balances, contrato, Railway o producción.


## 33. Portainjertos de peral: compatibilidad dependiente de cultivar y región — 2026-12-15

Se amplió `GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md` con las secciones 27 y 29.

- El ensayo INTA Alto Valle comparó Franco y BP1 (patrones de *Pyrus*) con membrilleros MC, BA29 y Sydo en Williams, Abate Fetel y Beurré D’Anjou. Franco y BP1 mostraron uniones más favorables en las combinaciones estudiadas; membrilleros presentaron incompatibilidad variable y mayor mortalidad, con especial riesgo en Williams/Sydo.
- Se documenta que el clima cálido, ventoso y seco del Alto Valle puede agravar el estrés en la unión peral–membrillero.
- No se generaliza la conclusión a toda Argentina: Agrarias UNR registra uso de membrillero Angers A en sus suelos arcillosos, con reducción de vigor y adaptación local favorable.
- Beurré Hardy, Passe Crassane y Comice aparecen como posibles filtros/interinjertos para combinaciones determinadas; deben tratarse como tercer componente de la planta y no como garantía automática.
- El pasaporte de peral debe registrar copa, patrón, filtro, región, procedencia y condición sanitaria. Las combinaciones sin evidencia quedan pendientes; las incompatibilidades documentadas en la región aplicable se bloquean salvo solución validada.

## 34. Portainjertos de ciruelo: evidencia de Mendoza y límites de extrapolación — 2026-12-15

Se amplió `GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md` con las secciones 28 y 29.

- Se separan ciruelo europeo (*Prunus domestica*) y japonés (*P. salicina* e híbridos); la respuesta de D’Agen 707 no se extrapola a otros cultivares.
- Ensayos INTA en Mendoza con D’Agen 707 documentan diferencias importantes de vigor, floración, producción y tamaño de fruto entre Nemared, Mariana 2624, Mariana GF 8/1, Citation, Mirobolano 29C y varios híbridos de almendro/duraznero.
- El resumen INTA/EEA Rama Caída 2024 aporta resultados adicionales en D’Agen para deshidratado; algunos grupos de rendimiento varían entre campañas y existe una inconsistencia editorial en la agrupación de Mariana GF 8/1 que debe resolverse con el trabajo completo.
- No se declara un portainjerto universal ni se habilita compatibilidad automática. Vigor, precocidad, producción, tamaño/calidad de fruto, emisión de sierpes y estabilidad de la unión se registran como atributos separados.
- La compatibilidad no documentada para una combinación copa–patrón queda pendiente y no puede publicarse como validada.

Estado: documentación e investigación en rama feature. Sin cambios de código, SQL, DB, catálogo ejecutable, economía, balances, contrato, Railway o producción. No se ejecutaron pruebas ni despliegues.


## 35. Simplificación progresiva de la simulación biológica — 2026-12-15

Se adopta un criterio de implementación gradual para Granja MGR:

- Cada especie tendrá una ficha inicial breve: identidad, ambiente, crecimiento, producción, reproducción y manejo esencial.
- El primer motor no será una enciclopedia ni un simulador fisiológico completo. Modelará solo variables que cambien decisiones del jugador, resultados productivos o diferencias relevantes entre especies.
- Variables base: edad/etapa, estado general, ambiente resumido, estado productivo y eventos/cuidados del historial.
- Los detalles específicos (variedades, portainjertos, polinización, enfermedades, nutrición, poda especializada y parámetros regionales) se incorporarán por etapas.
- La simplificación no autoriza a inventar datos. Lo desconocido se etiqueta como provisional/pendiente; las operaciones que dependan de un dato crítico no validado permanecen bloqueadas.
- La identidad y trazabilidad del ejemplar no se alteran al ampliar su ficha o su comportamiento.
- No se desarrollará ahora un simulador químico, fisiológico o fitopatológico complejo.

Se incorporaron las primeras fichas simplificadas de granado, higuera, aguacatero y papaya en el addendum de árboles frutales, sección 30.

Estado: decisión de diseño y documentación en rama feature. Sin cambios de código ejecutable, SQL, DB, economía, balances, contrato, Railway ni producción.

## 36. Fichas iniciales simplificadas de pequeños frutos — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_FICHAS_PEQUENOS_FRUTOS_V1.md` como catálogo de fichas iniciales para frambuesa, zarzamora, arándanos, grosellas, uchuva, agraz, mortiño, murtilla, maqui, calafate, rosa mosqueta, saúcos, curuba, taxo, lulo y granadilla.

- Las fichas siguen una estructura común: identidad, ambiente, crecimiento, producción, reproducción y manejo.
- Se conservan diferencias reales entre especies y grupos: tipos de caña en frambuesa/zarzamora; grupos de arándano; tres perfiles separados de grosella; procedencia y domesticación pendiente de agraz/mortiño; ecotipos/cultivares de murtilla; dioecia del maqui; propagación por lote del calafate; riesgo invasor regional de rosa mosqueta; especies distintas de saúco; identidad taxonómica pendiente para taxo; y soporte/polinización específicos de pasifloras.
- Los nombres regionales no crean especies ni inventarios duplicados. Los taxones ambiguos no habilitan propagación, cruces ni parámetros definitivos hasta confirmar identidad.
- No se inventan calendarios, rendimientos, dosis ni umbrales universales. Los datos críticos pendientes bloquean la operación que dependa de ellos.
- El documento define reglas mínimas para etapas, arquitectura de crecimiento, polinización, ambiente, cosecha y trazabilidad, sin introducir un simulador complejo.

Estado: documentación en rama feature. No se modificó código ejecutable, SQL, DB, inventarios, economía, balances, contrato, Railway ni producción. No se ejecutaron pruebas ni despliegues.

## 37. Esquema común de ficha biológica, ejemplar e historial — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_ESQUEMA_FICHA_BIOLOGICA_V1.md` para unificar la estructura sin uniformar artificialmente la biología.

- Se separan perfil biológico del catálogo, estado del ejemplar individual e historial cronológico de eventos.
- El perfil común contempla identidad taxonómica, nombres regionales, cultivar, forma de crecimiento, ambiente, etapas, producción, polinización, propagación, cuidados, alcance regional y respaldo de evidencia.
- El ejemplar conserva ID permanente, origen, edad biológica, etapa, condición, estado productivo, ubicación y propietario.
- Los eventos relevantes registran germinación, cambios de etapa, trasplante, cuidados, floración, cosecha, daños, injertos, propagación, transferencia y baja.
- Los valores desconocidos se distinguen de los no aplicables; no se convierten en cero o falso. Las operaciones dependientes de datos críticos no validados permanecen bloqueadas.
- El documento es diseño conceptual, no SQL ni autorización de implementación.

Estado: documentación en rama feature. Sin cambios de código ejecutable, SQL, DB, inventarios, economía, balances, contrato, Railway o producción. No se ejecutaron pruebas ni despliegues.

## 38. Catálogo maestro taxonómico y jerarquía de identidad — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_CATALOGO_MAESTRO_TAXONOMICO_V1.md`.

- Se establece jerarquía: grupo de navegación → taxón → subtaxón/material botánico → cultivar/selección/clon → lote de propagación → ejemplar individual.
- Alias, sinónimos y nombres regionales no crean especies ni inventarios duplicados.
- Los registros distinguen identidad confirmada, provisional y no resuelta. Las operaciones que dependen de identidad precisa se bloquean si falta confirmación.
- Se documenta el catálogo aprobado de árboles/frutales y pequeños frutos, con notas sobre grupos que requieren separación taxonómica y materiales que aún deben identificarse.
- Mango y frutilla permanecen fuera de las novedades exclusivas MGR; taxo no se duplica con curuba; los dos saúcos y los tres grupos de grosella conservan fichas distintas.
- Se define la relación conceptual del catálogo con lotes de semillas, vivero, ejemplares individuales y mercado, sin crear stock ni transacciones.
- Se proponen claves legibles estables; no son todavía IDs de base de datos ni seeds ejecutables.

Estado: documentación en rama feature. No se modificó código ejecutable, SQL, DB, inventarios, economía, balances, contrato, Railway o producción. No se ejecutaron pruebas ni despliegues.

## 39. Puertas de habilitación para vivero y mercado — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_REGLAS_HABILITACION_CATALOGO_V1.md`.

- Se separan los estados en investigación, documentado, listo para vivero, listo para mercado, suspendido y retirado.
- Se establecen puertas independientes de identidad, ficha jugable mínima, tipo de material, seguridad/normativa, trazabilidad y reglas de producción.
- La autorización se aplica por operación concreta: una planta juvenil puede estar habilitada para venta aunque todavía no se pueda prometer cosecha.
- Injertos, dioecia, polinización, taxones ambiguos y especies invasoras tienen controles específicos.
- El vivero administrativo no puede generar plantas productivas ni ocultar historial; el control debe contrastar perfil, edad y eventos.
- Suspender una oferta no borra ejemplares ni historial; una transferencia conserva el mismo ID.
- Toda transición de habilitación queda auditada con motivo, actor, fecha, evidencia y alcance.

Estado: especificación documental en rama feature. Sin cambios de código ejecutable, SQL, DB, inventarios, ofertas, economía, balances, contrato, Railway o producción. No se ejecutaron pruebas ni despliegues.

## 40. Diseño del vivero administrativo — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_DISENO_VIVERO_ADMINISTRATIVO_V1.md`.

- Se definen cuatro tipos de material: lotes de semillas, plantines individuales, árboles/arbustos juveniles y material vegetativo de propagación.
- El administrador puede elegir solo edades y etapas juveniles permitidas por la ficha biológica; la edad exacta se deriva de origen verificable y nunca se inventa.
- Se prohíbe generar o publicar plantas productivas. La validación contrasta edad, etapa, eventos de floración/cuaja/fruto/cosecha e historial; no confía en una etiqueta editable.
- La creación de ejemplares y el consumo de semillas deben ser atómicos e idempotentes para impedir duplicados o pérdidas por reintentos.
- La creación, edición, habilitación y publicación son acciones separadas con permisos y auditoría.
- Publicar en mercado no es automático y no se fijan precios, comisiones ni pagos.

## 41. Ciclo de vida del material de vivero y mercado — 2026-12-15

Se creó `postgres-native/GRANJA_MGR_CICLO_VIDA_MATERIAL_VIVERO_MERCADO_V1.md`.

- Se separan lotes por cantidad, ejemplares individuales y ofertas comerciales.
- Se definen estados de lote, ejemplar y oferta sin confundir venta con identidad biológica.
- Las ofertas apuntan al mismo ejemplar/lote; la compra transfiere titularidad y conserva ID, edad, origen e historial.
- Se contemplan reservas con vencimiento, concurrencia, idempotencia y consistencia entre inventario, propiedad y confirmación económica.
- Trasplante cambia ubicación, venta cambia propietario; ninguno reinicia edad ni identidad.
- El diseño no implementa pagos ni modifica la economía MGR.

Estado: documentación funcional en rama feature. No se creó SQL, DB, inventario, oferta, saldo ni transacción; no se modificó producción, Railway, contrato MGR o granja común. No se ejecutaron pruebas ni despliegues.


## 42. Diseño físico paramétrico de los siete módulos — 2026-12-15

Documento: `postgres-native/GRANJA_MGR_DISENO_MODULOS_FISICOS_V1.md`.

Se documentó el diseño físico de los siete módulos sin inventar escala, dimensiones ni capacidades:

- Módulos 1 y 2 conservan el patrón funcional de las diez parcelas arbóreas ya aprobado (parcelas 1–5 y 6–10). La geometría y dimensiones exactas de las parcelas existentes deben inspeccionarse antes de asignar distancias físicas; no se rediseña el mecanismo desplegado.
- Módulos 3–7 se especifican como superficies paramétricas: camellones con soporte, camellones de suelo ácido, hileras de arbustos, pérgolas/espalderas y suelo abierto.
- La capacidad deriva de geometría útil, pasillos, márgenes, separación adulta, sistema de conducción y posiciones ocupadas. No se fijan cupos arbitrarios.
- La aptitud combina identidad vegetal, módulo, clima, suelo, drenaje, luz, agua, soporte, polinización y capacidad física. Estados: apto, apto con condición, pendiente o bloqueado.
- Se establece que el tamaño juvenil no reduce el espacio que debe reservarse para el porte adulto.
- Trasplantes y cambios de ubicación deben ser consistentes y conservar ID, edad e historial.
- Quedan pendientes la escala física del terreno, dimensiones de los módulos nuevos, inspección geométrica de parcelas existentes, parámetros de soporte y espaciamientos por especie/cultivar.

Esta documentación no crea tablas, migraciones, SQL, servicios ni UI; no modifica producción, parcelas comunes ni economía MGR. La simplificación biológica progresiva permanece vigente: los parámetros específicos se incorporan por especie y con respaldo contextual.


## 43. Auditoría de geometría y capacidad del código MGR — 2026-12-15

Se revisaron estáticamente la migración `014_mgr_farm.sql` y los módulos `domains/mgr-farm/catalog.js`, `rules.js` y `persistence.js` de la rama feature. No se ejecutaron pruebas ni se aplicó SQL.

Hallazgos:
- Las diez parcelas arbóreas MGR son registros propios numerados 1–10 por jugador, comprados definitivamente; cada una admite un cultivo arbóreo. No contienen dimensiones físicas, área, orientación, separación, huella adulta ni pasillos.
- Las parcelas comunes no son las parcelas MGR y no deben utilizarse como fuente de geometría o lógica.
- Las cinco familias de superficies MGR guardan `capacity_units` y cada plantación `units_used`. Es una capacidad abstracta, no una medida física ni un número real de plantas.
- La regla actual asigna cada especie de superficie a un único tipo de superficie. Es una primera clasificación provisional, no una matriz agronómica completa por especie/cultivar/región.
- El esquema revisado no modela geometría de camas/filas, espaciamiento, volumen y pH de sustrato, altura/carga de soporte ni accesos.
- La persistencia inspeccionada incluye compra/plantación arbórea y cosecha, pero no se encontró un servicio completo de plantación para superficies.
- Kiwi aparece en el catálogo arbóreo, pero la estructura de soporte requerida no está modelada. La ficha del cultivo debe condicionar su habilitación.

Decisiones:
1. Mantener las diez parcelas como posiciones lógicas MGR independientes. No atribuirles medidas ni copiar geometría de la granja común.
2. Mantener `capacity_units` como abstracción interna provisional; nunca mostrarla como metros, superficie o cupo agronómico real.
3. Antes de habilitar superficies a jugadores, definir perfiles geométricos versionados y capacidad calculada por huella adulta, separación, pasillos, soporte y condiciones de suelo.
4. No reinterpretar unidades ya guardadas como medidas físicas.
5. Evolucionar la compatibilidad fija actual a una matriz versionada por taxón/material/cultivar y perfil regional, sin inventar compatibilidades.
6. Resolver identidad/edad biológica antes de usar `planted_at` como si representara fecha de germinación o propagación.
7. No implementar ni migrar todavía: esta revisión es documental y estática.

Documento detallado: `postgres-native/GRANJA_MGR_DISENO_MODULOS_FISICOS_V1.md`, sección 14. Se corrigió además `GRANJA_MGR_ISOLATED_DESIGN.md` para aclarar que la granja común no aporta geometría ni lógica reutilizable.


## 44. Superficie patrón de parcelas y capacidad agronómica — 2026-12-15

Se aprueba una superficie total patrón de **200 m² por parcela** para el diseño físico MGR.

- Las diez parcelas arbóreas conservan su identidad lógica independiente y cada una admite un único ejemplar.
- Las demás parcelas usan los mismos 200 m² como referencia, calculando la capacidad por especie/material, porte adulto, sistema de cultivo, filas, pasillos y soportes.
- Los 200 m² son superficie total; no equivalen automáticamente a superficie plantable. Deben descontarse accesos, márgenes, drenajes, instalaciones y estructuras.
- La forma geométrica queda pendiente; 14,14 × 14,14 m es solo una representación cuadrada posible.
- Los ejemplares juveniles reservan desde la plantación su espacio adulto previsto. La poda queda a elección del jugador y no será requisito para que la parcela admita el ejemplar.
- No se establece un límite universal de cinco plantas por parcela. Algunas especies pueden admitir más; otras, especialmente trepadoras o arbustos vigorosos, requieren más espacio y estructuras.
- Las separaciones publicadas son referencias contextualizadas, no cupos definitivos. Las fichas de cada especie/cultivar y el plano útil determinarán la capacidad real.
- Frambuesa y zarzamora requieren modelar setos, expansión por brotes y sistema de conducción; kiwi, curuba y granadilla requieren soporte y superficie estructural; polinización y composición varietal pueden limitar la plantación aunque exista espacio.

Se documentó el primer estudio en postgres-native/GRANJA_MGR_DISENO_MODULOS_FISICOS_V1.md, sección 15. La superficie de 200 m² está aprobada como decisión de diseño; geometría exacta, superficie útil y capacidades individuales siguen pendientes. No se implementó código, SQL, migraciones ni despliegues.


## 45. Fuentes fidedignas y fichas públicas verificables — 2026-12-15

Se crea `postgres-native/GRANJA_MGR_FUENTES_FICHAS_BIOLOGICAS_V1.md` como política obligatoria para documentar y exponer las fichas de cada ejemplar.

- Toda afirmación agronómica relevante debe asociarse a una fuente concreta, con autor/institución, título, fecha, URL/DOI, región, taxón/material, sistema de cultivo y página/sección/tabla cuando corresponda.
- Priorizar organismos públicos, institutos nacionales de investigación, universidades, extensión agraria y artículos científicos revisados por pares. Tesis e informes locales son válidos para especies poco estudiadas si se declara su alcance; no se generalizan fuera de su contexto.
- La ficha del jugador tendrá resumen legible y una sección desplegable de fuentes/notas técnicas. Los datos provisionales y pendientes deben identificarse claramente.
- Separar mediciones, rangos observados, recomendaciones, inferencias de diseño y reglas del juego. No confundir espaciamiento comercial con tamaño de copa o raíz, ni sistemas podados con porte natural sin poda.
- Se documentó evidencia inicial para frambuesa, zarzamora, arándano, grosellas, agraz, mortiño, murtilla y curuba. Granadilla, uchuva, maqui, calafate, rosa mosqueta, saúco, taxo y lulo conservan investigaciones pendientes o contextuales.
- Mortiño permanece experimental; taxo mantiene identidad por confirmar; saúcos se separan por especie; grosellas y arándanos mantienen grupos/taxones separados; las fuentes no autorizan extrapolar automáticamente entre especies del mismo género.
- La superficie total patrón de cada parcela sigue siendo 200 m². Los marcos publicados son antecedentes de investigación y no capacidades definitivas; se debe descontar área no plantable y diseñar filas, pasillos y soportes.

La política y las fuentes iniciales están en `GRANJA_MGR_FUENTES_FICHAS_BIOLOGICAS_V1.md`. No se implementó código, SQL, migraciones, interfaz ni despliegue.


## 46. Cierre de la investigación de superficies — 2026-12-15

Se consolidó la investigación de ocupación para las nueve parcelas arbóreas y los dieciséis candidatos de pequeños frutos en el documento de fuentes biológicas, sección 36.

**Dictamen:** 200 m² no queda validado como dimensión definitiva universal de las parcelas arbóreas. La superficie se conserva como referencia provisional, no como parámetro listo para código. Faltan dimensiones de copa libre para varias combinaciones regionales y una geometría de parcela que permita calcular márgenes, accesos y separación.

Para árboles, la dimensión final debe cubrir la huella adulta acreditada del material elegido sin exigir poda reductora, más margen operativo. Si el material mayor necesita más superficie, se ampliará el módulo o se limitará el catálogo a materiales compatibles; no se falseará el porte.

Para pequeños frutos, 200 m² sigue siendo una unidad inicial razonable de diseño, pero no establece un número universal de plantas. El área útil y las necesidades de filas, soportes y polinizadores determinan la capacidad.

No se sustituye 200 m² por otra cifra sin evidencia suficiente. Este cierre es documental: no modifica código, SQL, base de datos, producción ni despliegues.


## 47. Cambio de superficie patrón arbórea a 20 × 20 m — 400 m²

Por decisión del usuario, la parcela arbórea patrón pasa a ser **20 m × 20 m = 400 m² brutos**, sustituyendo la referencia provisional de 200 m².

La evidencia comparada permite adoptar 400 m² como base de diseño para los nueve cultivos arbóreos iniciales con materiales compatibles y sin poda reductora. Se mantiene una reserva de verificación para paltos asilvestrados de vigor excepcional y combinaciones de cítricos/portainjertos de vigor desconocido. La parcela no contiene necesariamente todas las raíces; el límite de 20 × 20 m se refiere al módulo físico del juego, no a confinamiento radicular real.

El kiwi ocupa estructura de conducción y debe conservar sus requisitos de polinización. Papaya es un cultivo arborescente y no un árbol leñoso de gran copa.

La evaluación detallada está en la sección 37 del documento de fuentes biológicas. No hay cambios de código, base de datos, SQL ni despliegues.


## 48. Potencial individual de tamaño y crecimiento real — 2026-12-15

Se aprueba que cada ejemplar vegetal de Granja MGR reciba al generarse un **potencial individual de tamaño máximo**, asignado mediante sorteo controlado dentro de límites biológicos documentados para su especie y, cuando corresponda, variedad/cultivar y procedencia.

El modelo distingue obligatoriamente:
- potencial individual asignado al crear el ejemplar (estable, no se vuelve a sortear);
- tamaño actual realmente desarrollado;
- desarrollo alcanzado respecto de su potencial;
- condición y vigor actuales, variables según cuidados, ambiente, edad y estrés.

El potencial no garantiza que el ejemplar alcance ese tamaño. Los cuidados adecuados permiten acercarse al techo individual; los cuidados deficientes ralentizan, limitan o detienen el crecimiento y pueden causar deterioro según la biología de cada especie. No se altera retroactivamente el potencial por mal cuidado.

El sorteo nunca podrá salir de rangos biológicamente plausibles ni producir tamaños incompatibles con la parcela y el material vegetal habilitado. Para las parcelas arbóreas de 20 × 20 m, solo se habilitarán materiales cuyo sobre adulto de diseño sea compatible con el módulo, salvo decisión posterior explícita. La métrica de tamaño se adaptará a árboles, arbustos, matas y trepadoras; no se reducirá todo a altura.

Cada especie conserva cuidados propios y, cuando el cultivar o procedencia cambien el comportamiento, también tendrá reglas diferenciadas. La definición de rangos requiere fuentes verificables; donde falte evidencia, el valor quedará provisional y no se inventará.

Documento de diseño: postgres-native/GRANJA_MGR_DISENO_MODULOS_FISICOS_V1.md, sección 18. Esta aprobación no autoriza cambios de código, SQL, migraciones, base de datos ni despliegues; esos trabajos quedan pendientes de completar primero la matriz biológica.
