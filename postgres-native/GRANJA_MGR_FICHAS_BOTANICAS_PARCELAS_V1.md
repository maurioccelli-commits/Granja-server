# Granja MGR — fichas botánicas de parcelas (versión 1)

**Fecha:** 2026-12-15  
**Rama:** `feature/granja-mgr-core-model-20261215`  
**Estado:** investigación documental preliminar. No habilita especies ni fija parámetros de juego.

## 1. Alcance y criterio

Esta primera entrega cubre los nueve nombres aprobados para la zona de parcelas: naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi.

La unidad real de cultivo no será siempre la especie a secas: cuando la biología dependa de cultivar, clon, grupo varietal o portainjerto, el ejemplar deberá identificarlos. Los rangos agronómicos publicados para una región no se trasladan automáticamente a otra.

**Regla de evidencia:** se registran hechos cualitativos respaldados y preguntas pendientes. No se copian calendarios, temperaturas, horas de frío, distancias ni rendimientos de una región de extensión como si fueran universales. Los parámetros numéricos se definirán por cultivar, zona climática y sistema productivo, con fuente y contexto.

## 2. Fichas preliminares

### 2.1 Naranjo — *Citrus × sinensis*

- **Hábito:** árbol frutal perenne, siempreverde.
- **Identidad de cultivo:** registrar cultivar y portainjerto por separado (copa/injerto y patrón).
- **Propagación:** para conservar fielmente un cultivar comercial, usar propagación vegetativa/injerto o yema; una planta de semilla no debe etiquetarse como clon del cultivar madre. La propagación por semilla puede producir plantas distintas y, en cítricos, raramente garantiza un árbol que florezca/fructifique de forma equivalente al cultivar.
- **Relación patrón-copa:** el patrón modifica vigor, arquitectura de copa, rendimiento, tamaño/calidad de fruto y tolerancia a estrés biótico y abiótico. La selección depende de suelo, pH, plagas, enfermedades y clima.
- **Polinización:** no imponer una regla universal de pareja sin conocer cultivar; documentar cultivar, compatibilidad y sistema reproductivo antes de simular cuajado.
- **Ambiente:** evaluar heladas, calor, agua, drenaje y suelo en relación con patrón y cultivar.
- **Etapas a modelar:** establecimiento, brotaciones, diferenciación floral, floración, cuajado, crecimiento del fruto, maduración y posibles floraciones/cosechas según cultivar y región.
- **Pendiente:** seleccionar cultivares iniciales adecuados para las regiones climáticas que el jugador podrá elegir; investigar alternancia, autofertilidad, patrón y ventanas de cosecha por cultivar.

### 2.2 Limonero — *Citrus × limon*

- **Hábito:** árbol perenne siempreverde.
- **Identidad:** cultivar y portainjerto son datos obligatorios para una simulación fiel.
- **Propagación:** distinguir planta de semilla de clon injertado/enraizado. No atribuir al árbol de semilla las características varietales de un cultivar nombrado. El injerto de yema conserva la identidad varietal y puede adelantar la entrada en producción frente a una planta de semilla.
- **Ambiente:** sensibilidad al frío y respuesta productiva dependen del material vegetal y del sitio; evaluar exposición, microclima, viento, drenaje y agua.
- **Floración/fructificación:** no convertir la floración en un único evento anual fijo; registrar los ciclos observados para el cultivar y el ambiente elegido.
- **Pendiente:** validar cultivares, patrón, comportamiento de floración y cuajado, y calendario regional. No fijar temperatura crítica ni rendimiento universal.

**Fuente compartida para naranjo y limonero:** UF/IFAS explica que el patrón influye en vigor, arquitectura, rendimiento, tamaño y calidad del fruto y tolerancia a estrés; su selección depende de suelo, pH, presión de plagas/enfermedades y clima. La fuente es una guía de Florida y se usa aquí para justificar la relación patrón-copa, no para copiar sus recomendaciones regionales.

### 2.3 Peral — *Pyrus* spp.; especie/cultivar pendiente

- **No cerrar todavía como *Pyrus communis* universal:** el catálogo debe distinguir peral europeo (*P. communis*) y perales asiáticos cultivados (grupo/especies como *P. pyrifolia*), si ambos se ofrecerán.
- **Hábito:** árbol caducifolio; el reposo y la brotación dependen de cultivar y acumulación de frío/temperatura.
- **Propagación:** los árboles comerciales suelen estar injertados sobre portainjertos que influyen en tamaño, vigor, adaptación y entrada en producción.
- **Polinización:** muchos perales europeos mejoran su producción con polinización cruzada compatible. La coincidencia de floración es esencial; no basta con que ambos árboles se llamen “peral”. Algunos cultivares son parcialmente autofértiles.
- **Fruto y cosecha:** los perales europeos suelen cosecharse maduros fisiológicamente pero aún firmes y completar maduración fuera del árbol; los asiáticos suelen madurar en el árbol y tienen textura crujiente.
- **Suelo:** requieren drenaje adecuado; tolerancia a suelos pesados varía por portainjerto y contexto.
- **Pendiente:** separar grupos europeos/asiáticos, definir cultivares y matriz de polinizadores compatibles, necesidades de frío, portainjertos y cosecha por región.

### 2.4 Ciruelo — *Prunus* spp.; no activar como especie única

- **Decisión taxonómica:** “ciruelo” es un nombre comercial amplio. Separar al menos ciruelo europeo (*Prunus domestica*), japonés (*P. salicina* y cultivares/híbridos relacionados) y, si se decide incluirlos, ciruelos americanos/híbridos.
- **Hábito:** árboles caducifolios; requerimientos de frío, floración, vigor y rusticidad dependen del grupo y cultivar.
- **Polinización:** no asumir compatibilidad entre grupos. El polen de ciruelos europeos no es intercambiable automáticamente con el de japoneses. Dentro de cada grupo también se debe validar autocompatibilidad y pareja compatible.
- **Propagación:** registrar cultivar y portainjerto; no confundir un híbrido comercial con una especie pura.
- **Pendiente:** definir qué grupo(s) y cultivares integrarán el juego, su compatibilidad de polinización, frío requerido, fechas fenológicas y adaptación regional.

### 2.5 Granado — *Punica granatum*

- **Hábito:** arbusto grande o arbolito caducifolio/semi-caducifolio según clima y manejo; puede conducirse con varios troncos o como árbol.
- **Identidad:** cultivar importa por calidad, tamaño, color, dureza de semilla, maduración y adaptación.
- **Propagación:** investigar y diferenciar esquejes leñosos, acodo y semilla; las plantas de semilla no garantizan fidelidad varietal.
- **Reproducción:** el granado es generalmente autofértil/autopolinizante, aunque insectos y otros visitantes florales pueden contribuir a transferir polen. Aun así, floración, cuajado y retención del fruto son fases diferentes; no convertir todas las flores en frutos.
- **Propagación:** los esquejes vegetativos conservan mejor las características del cultivar; la semilla no garantiza descendencia fiel al tipo.
- **Ambiente:** se adapta a climas cálidos, desde semiáridos a subtropicales; calor y duración de estación influyen en maduración. Drenaje, agua disponible, heladas, humedad y lluvia pueden afectar producción y calidad.
- **Arquitectura:** puede crecer como arbusto multirramificado o conducirse como arbolito; la elección cambia poda, huella y manejo.
- **Pendiente:** validar tipos florales y diferencias varietales, fechas fenológicas, tolerancia climática, poda, sanidad y cultivares aptos para las regiones seleccionables.

### 2.6 Higuera — *Ficus carica*

- **Hábito:** árbol o arbusto caducifolio, con copa amplia y raíces que requieren espacio; la conducción puede mantenerla baja.
- **Tipos reproductivos/productivos:** distinguir caprifigo, Smyrna, San Pedro y tipo común. No son intercambiables.
- **Polinización:** los tipos comunes producen frutos partenocárpicos y no requieren polinización; Smyrna requiere polinización por avispa del higo desde caprifigos; San Pedro puede producir brevas sin polinización y requerirla para la cosecha principal, según cultivar/condiciones.
- **Consecuencia de diseño:** para una primera versión jugable, seleccionar cultivares comunes adaptados a las regiones habilitadas reduce dependencias ecológicas. Si se incluyen Smyrna/San Pedro, representar también el sistema de polinización y su compatibilidad regional.
- **Propagación:** esquejes son un método habitual para conservar cultivares; registrar procedencia clonal y edad de enraizamiento.
- **Ambiente:** evitar anegamiento; luz, calor, frío y humedad condicionan crecimiento y calidad. No universalizar calendarios de Florida, California o Mediterráneo.
- **Pendiente:** escoger tipo/cultivar, distinguir brevas e higos principales, validar adaptación regional y reglas de poda/renovación.

### 2.7 Aguacatero — *Persea americana*

- **Hábito:** árbol perenne siempreverde.
- **Identidad:** registrar cultivar de copa, raza/grupo hortícola cuando esté documentado y portainjerto.
- **Floración:** las flores presentan dicogamia protogínica sincronizada; cultivares se clasifican en tipos florales A y B, que difieren en el momento de fase femenina y masculina. La sincronía puede variar con temperatura y condiciones ambientales.
- **Polinización:** la presencia de tipos A y B puede mejorar disponibilidad de polen y cuajado en ciertas condiciones, pero no debe implementarse como regla binaria universal. Considerar insectos polinizadores, solapamiento real y cultivar.
- **Raíces/suelo:** necesita drenaje eficaz; el encharcamiento aumenta el riesgo de pudrición radicular por *Phytophthora*. La profundidad efectiva, salinidad y calidad del agua deben formar parte de la aptitud del sitio.
- **Propagación:** separar patrón (frecuentemente originado de semilla) y copa injertada; la identidad varietal corresponde a la copa. El patrón afecta adaptación y sanidad.
- **Pendiente:** catálogo de cultivares A/B, límites climáticos por raza/cultivar, portainjertos, polinizadores y tolerancia a salinidad/agua.

### 2.8 Papaya — *Carica papaya*

- **Corrección morfológica:** no es un árbol leñoso; es una planta herbácea arborescente, de tallo generalmente no ramificado y vida productiva relativamente corta.
- **Identidad:** cultivar/línea y sexo floral deben registrarse. No basta con una especie genérica.
- **Sexualidad:** existen plantas masculinas, femeninas y hermafroditas; la expresión floral puede variar con genotipo y ambiente. Las masculinas normalmente no son productivas como plantas frutales comerciales.
- **Polinización:** las hermafroditas pueden autopolinizarse; las femeninas requieren polen compatible para cuajado normal. La respuesta exacta depende del cultivar y condiciones.
- **Propagación:** comúnmente por semilla, pero la descendencia puede segregar en tipos sexuales y no ser idéntica a la planta madre. Registrar lote y progenie; no prometer sexo antes de que pueda determinarse, salvo material/cultivar con método fiable validado.
- **Ambiente:** requiere clima cálido, sol y suelo bien drenado; es sensible a heladas y al exceso de agua por su sistema radicular.
- **Pendiente:** elegir líneas/cultivares y decidir cómo se representa el sexo: selección de plantines sexados, generación de lotes segregantes o vivero con sexo conocido solo cuando haya evidencia. No asignar sexo arbitrario al nacer.

### 2.9 Kiwi — *Actinidia* spp.; especie y tipo pendiente

- **No cerrar como un único kiwi:** distinguir kiwi verde/fuzzy (*Actinidia deliciosa*), kiwi dorado (*A. chinensis*) y kiwiberries u otras especies si se incorporan en el futuro.
- **Hábito:** liana leñosa caducifolia, no árbol de copa libre. Requiere estructura resistente de conducción (pérgola/espaldera) y poda especializada.
- **Sexualidad:** muchas variedades son dioicas: plantas masculinas y femeninas separadas. La producción requiere una hembra y un macho compatible con floración coincidente. Existen cultivares autofértiles, pero deben identificarse expresamente.
- **Polinización:** registrar sexo, cultivar, compatibilidad, coincidencia de floración y presencia de polinizadores. No vender un plantín sin sexo conocido como hembra productiva.
- **Propagación:** esquejes e injertos permiten conservar cultivar/sexo; semilla produce variabilidad y el sexo puede no conocerse en etapa juvenil.
- **Ambiente:** especie templada con requerimientos de frío que varían según especie/cultivar; brotes y flores pueden ser sensibles a heladas tardías. Necesita suelo drenado y humedad disponible; viento y carga estructural de la pérgola importan.
- **Pendiente:** escoger especie/cultivares para el clima de juego, validar horas de frío por cultivar, sexo y polinizadores, estructura y espaciamiento según sistema de conducción.

## 3. Consecuencias para el diseño del juego

1. **El catálogo de nueve nombres no equivale a nueve perfiles simples.** Ciruelo, peral y kiwi deben dividirse en grupos/especies/cultivares antes de habilitar producción.
2. **La ficha de planta debe conservar material vegetal:** especie, cultivar/clon, portainjerto, sexo floral cuando aplique, método de propagación y origen del material.
3. **La polinización es una relación del huerto:** requiere compatibilidad, solapamiento de floración y polinizadores; no debe ser una bonificación automática por tener dos plantas cercanas.
4. **El vivero no puede prometer características que no conoce.** Si el sexo, cultivar o portainjerto no está documentado, la ficha debe mostrar “desconocido” y limitar las garantías.
5. **La edad no es la única variable productiva.** Una planta injertada y una de semilla de la misma especie no deben tener idéntico historial ni necesariamente la misma precocidad.
6. **La ubicación de la granja condiciona el catálogo disponible.** Mostrar compatibilidad y advertencias antes de comprar; una especie incompatible no debe simular una cosecha normal por el mero paso del tiempo.
7. **Las superficies deben respetar la forma de crecimiento.** Kiwi requiere pérgola/espaldera; árboles necesitan huella de copa y raíces; papaya debe tener un perfil de planta herbácea arborescente y no usar automáticamente parámetros de árboles leñosos.

## 4. Matriz de validación antes de activar una especie

Para cada combinación especie-cultivar se exige:
- nombre científico aceptado y sinónimos;
- región y procedencia del material;
- cultivar/clon y portainjerto cuando aplique;
- método de propagación y fidelidad varietal;
- hábito, arquitectura y dimensiones adultas;
- fenología local y necesidades de frío/calor;
- agua, suelo, pH, salinidad y drenaje;
- sexo, autocompatibilidad y matriz de polinizadores;
- edad de primera floración/producción diferenciada por propagación;
- cosecha, maduración y poscosecha;
- plagas/enfermedades relevantes y riesgos de transporte;
- fuente, fecha de consulta, contexto geográfico, intervalo y nivel de confianza.

Si faltan datos críticos para simular una etapa, la especie queda en estado de investigación y no se activa en mercado ni producción.

## 5. Fuentes consultadas

### Cítricos
- UF/IFAS, *2026–2029 Florida Citrus Production Guide: Rootstock and Scion Selection*: https://ask.ifas.ufl.edu/publication/HS1308  
  Evidencia: efecto del patrón sobre vigor, arquitectura, rendimiento, calidad y tolerancia a estrés; selección dependiente de suelo, pH, plagas, enfermedades y clima.
- University of Arizona, *Budding Citrus Trees*: https://extension.arizona.edu/sites/default/files/2024-08/az1146.pdf  
  Evidencia: el injerto de yema conserva la identidad varietal y produce antes que un árbol de semilla. Es una publicación técnica; no fija tiempos universales para el juego.
- University of Minnesota Extension, *Growing citrus indoors*: https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/growing-citrus-indoors  
  Evidencia complementaria: las plantas de semilla pueden no ser fieles al parental y raramente alcanzan floración/fructificación en ese contexto.

### Peral
- Oregon State University Extension, *Are Asian and European pears compatible?*: https://extension.oregonstate.edu/ask-extension/featured/are-asian-european-pears-compatible  
  Evidencia: las diferencias de época de floración dificultan la compatibilidad entre perales asiáticos y europeos.
- Oregon State University Extension, *Growing tree fruits and nuts at home*: https://extension.oregonstate.edu/catalog/ec-819-growing-tree-fruits-nuts-home  
  Evidencia: pares de cultivares polinizadores, diferencias de maduración entre peras europeas y asiáticas y uso de portainjertos.
- Utah State University Extension, *How to Grow Pears in Your Home Garden*: https://extension.usu.edu/yardandgarden/research/growing-pears-in-the-home-garden  
  Evidencia: cultivares asiáticos con distintos grados de autofertilidad y uso de portainjertos.

### Ciruelo
- Utah State University Extension, *How to Grow Plums in Your Home Garden*: https://extension.usu.edu/yardandgarden/research/plums-in-the-home-garden  
  Evidencia: grupos de ciruelos y necesidad de polinizadores; polen de ciruelo europeo no se considera compatible automáticamente con ciruelo japonés.
- University of Minnesota Extension, *Growing stone fruits in the home garden*: https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/growing-stone-fruits-in-the-home-garden  
  Evidencia: autocompatibilidad y compatibilidad dependen del grupo/cultivar.

### Higuera
- UF/IFAS, *The Fig*: https://ask.ifas.ufl.edu/publication/MG214  
  Evidencia: tipos caprifigo, Smyrna, San Pedro y común, con necesidades de polinización distintas.
- Alabama Cooperative Extension, *Fig Production Guide*: https://www.aces.edu/blog/topics/crop-production/fig-production-guide/  
  Evidencia: distinción entre tipos persistentes/comunes, Smyrna y San Pedro.

### Granado
- University of Georgia Cooperative Extension, *Pomegranate Production*: https://extension.uga.edu/publications/files/pdf/C%20997_4.PDF  
  Evidencia: autofertilidad y polinización por visitantes florales; la floración puede darse en varias oleadas según variedad y región.
- Utah State University Extension, *Pomegranate, Fruit of the Desert*: https://extension.usu.edu/yardandgarden/research/pomegranate-fruit-of-the-desert  
  Evidencia: hábito arbustivo o arbolito conducido, autopolinización, adaptación semiárida/subtropical y propagación por esquejes para mantener el tipo.

### Aguacate
- UC ANR, *Avocado Flowering and Cross-Pollination*: https://ucanr.edu/sites/default/files/2016-09/166371.pdf  
  Evidencia: tipos florales A/B y secuencia de fases femenina/masculina; efecto de condiciones ambientales.
- UC IPM, *Avocado Site Selection*: https://ipm.ucanr.edu/home-and-landscape/avocado-site-selection/  
  Evidencia: drenaje, sensibilidad a frío y diferencias por grupo/variedad.
- UC IPM, *Phytophthora Root Rot*: https://ipm.ucanr.edu/agriculture/avocado/phytophthora-root-rot/  
  Evidencia: exceso de humedad y mal drenaje favorecen pudrición radicular.

### Papaya
- Texas A&M AgriLife Extension, *Papaya*: https://aggie-horticulture.tamu.edu/fruit-nut/fact-sheets/papaya/  
  Evidencia: tipos sexuales, drenaje, sensibilidad a frío y dificultad de sexar plántulas antes de floración.
- University of Hawai‘i CTAHR, *Papaya General Information*: https://cms.ctahr.hawaii.edu/ckm/Home/Crops/Fruits-and-Nuts/Papaya/Papaya-General-Information  
  Evidencia: plantas femeninas, masculinas y hermafroditas; cambios de expresión floral según condiciones.
- Revisión científica, *Sex determination in papaya: Current status and perspectives* (2023): https://pubmed.ncbi.nlm.nih.gov/37562730/  
  Evidencia: complejidad genética y ambiental de la determinación/expresión sexual.

### Kiwi
- Oregon State University Extension, *Growing kiwifruit: A guide to kiwiberries and fuzzy kiwifruit for Pacific Northwest producers*: https://extension.oregonstate.edu/catalog/pub/pnw507  
  Evidencia: dioecia en la mayoría de cultivares, necesidad de macho compatible, estructura de conducción y años hasta producción comercial en el contexto del Pacífico Noroeste.
- UC ANR, *Kiwifruit*: https://ucanr.edu/sites/default/files/2025-03/plant_Kiwi.pdf  
  Evidencia: liana, necesidad de espaldera, drenaje, sensibilidad a heladas y propagación por esqueje/semilla.

## 6. Límites de esta entrega

- Las fuentes de extensión proceden de regiones concretas (Florida, California, Oregón, Utah, Texas, Hawái, Minnesota). Se usan para documentar mecanismos biológicos, no para extrapolar sus calendarios o cifras a todas las ubicaciones.
- Granado todavía requiere una ficha respaldada por fuentes técnicas específicas.
- Naranjo y limonero requieren fichas por cultivar/portainjerto y región; la evidencia de patrón-copa no sustituye la ficha agronómica de cada cítrico.
- No se fijaron parámetros de juego, edades, rendimientos, espaciamientos, dosis ni temperaturas críticas.
- No se creó ni modificó código ejecutable, SQL, base de datos, catálogo activo, balances ni configuración. No se ejecutaron pruebas ni despliegues.


## 7. Addendum de validación — granado y propagación de cítricos

La investigación complementaria permite precisar dos puntos que estaban abiertos:
- **Granado:** las fuentes de University of Georgia y Utah State describen la especie como autofértil/autopolinizante y señalan la participación de insectos/visitantes florales. La floración puede presentarse en oleadas según variedad y ambiente. El hábito puede ser arbustivo o conducido como arbolito. Los esquejes son una vía vegetativa para conservar el tipo; las plantas de semilla no son necesariamente fieles al cultivar.
- **Naranjo y limonero:** el injerto de yema conserva el cultivar y puede entrar en producción antes que un ejemplar de semilla. El patrón y la copa deben seguir identificados por separado. Las fuentes consultadas no justifican aún fijar un único calendario o regla de polinización para todos los cultivares de ambos cítricos.

Fuentes añadidas:
- University of Georgia Cooperative Extension, *Pomegranate Production*: https://extension.uga.edu/publications/files/pdf/C%20997_4.PDF
- Utah State University Extension, *Pomegranate, Fruit of the Desert*: https://extension.usu.edu/yardandgarden/research/pomegranate-fruit-of-the-desert
- University of Minnesota Extension, *Growing citrus indoors*: https://extension.umn.edu/garden-and-home/yard-and-garden/gardening-in-minnesota/growing-citrus-indoors

La guía de Utah State contiene cifras y recomendaciones para el suroeste semiárido de Estados Unidos; no se importan como parámetros universales de la granja.
