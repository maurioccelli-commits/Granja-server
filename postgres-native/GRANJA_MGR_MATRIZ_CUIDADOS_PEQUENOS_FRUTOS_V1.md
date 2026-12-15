# Granja MGR — matriz agronómica de cuidados por especie (V1)

**Fecha:** 2026-12-15  
**Rama:** `feature/granja-mgr-core-model-20261215`  
**Estado:** investigación documental inicial. No habilita cultivos, no fija valores de simulación definitivos y no autoriza código/SQL/producción.

## 1. Principio de uso

Esta matriz no es una receta universal para un grupo comercial. Cada fila corresponde a un taxón o grupo taxonómico que todavía debe concretarse. Los rangos publicados se conservan ligados a su región, sistema y fuente; no se convierten automáticamente en constantes globales.

Etiquetas:
- **Confirmado en fuente regional:** respaldado para la especie/grupo y contexto citado.
- **Variable por cultivar/ecotipo:** necesita identificación del material.
- **Pendiente:** evidencia insuficiente para definir una regla fiable.
- **No extrapolar:** no copiar parámetros de otro taxón.

Cada perfil definitivo debe guardar: taxón aceptado y sinónimos; cultivar/ecotipo/clon; procedencia; zona de adaptación; clima; suelo/pH/textura/drenaje; agua; nutrición; luz; frío/calor; arquitectura; poda; soporte; propagación; sexo y sistema floral; compatibilidad y polinizadores; fenología; sanidad; cosecha; fuentes, contexto, confianza y fecha de revisión.

## 2. Matriz comparativa inicial

| Taxón / grupo | Suelo y agua | Clima / luz | Arquitectura y manejo | Reproducción / polinización | Estado |
|---|---|---|---|---|---|
| Frambuesa — *Rubus idaeus* y cultivares | Drenaje y humedad regular; parámetros de suelo/nutrición se regionalizan | Cultivar define frío, calor y adaptación | Corona perenne; cañas con cohortes; floricaña vs primocaña; espaldera según vigor | Flores generalmente hermafroditas/autofértiles; insectos favorecen polinización completa | Base biológica confirmada; cultivar y clima pendientes |
| Zarzamora — *Rubus* spp. | Buen drenaje y agua regular durante desarrollo/carga; especificar sistema | Hábito y tolerancia dependen de especie/cultivar | Erecta, semierecta o rastrera; espinas/no espinas; floricaña o primocaña; soporte según hábito | En general autofértil; insectos mejoran cuajado y llenado | No habilitar hasta seleccionar taxón/cultivar |
| Arándano alto — *Vaccinium corymbosum* | Ácido, típicamente pH 4.5–5.5 según fuente/sistema; raíz superficial, humedad estable y drenaje estricto | Requerimiento de frío varía ampliamente por cultivar; pleno sol suele favorecer producción | Arbusto multicaña; renovación de madera vieja; acolchado y manejo cuidadoso de raíces | Polinizadores insectos importantes; cultivar compatible puede mejorar cuajado/tamaño | Perfil inicial sólido, falta selección de cultivar/región |
| Rabbiteye — *Vaccinium virgatum* (sin. *V. ashei*) | Ácido; puede tolerar condiciones distintas a highbush, pero sigue requiriendo suelo adecuado y drenado | Adaptado a regiones cálidas/subtropicales; frío por cultivar | Arbusto vigoroso; prácticas propias | Polinización cruzada entre cultivares suele ser importante para producción | Mantener separado de highbush |
| Southern highbush — híbridos de *Vaccinium* | Ácido y normalmente mayor materia orgánica/gestión de sustrato que rabbiteye en ciertos sistemas | Seleccionado para inviernos suaves; cultivar define frío | Arbusto; puede cultivarse en suelo preparado o contenedor | Compatibilidad entre cultivares y polinizadores según selección | No asumir equivalente a highbush norteño/rabbiteye |
| Lowbush — complejo *Vaccinium angustifolium* y afines | Perfil ecológico y manejo de cobertura distintos | Adaptación a climas fríos; no usar calendario de highbush | Porte bajo, colonias/renovación; manejo de cobertura específico | Polinización por insectos | Investigación específica pendiente |
| Grosella negra — *Ribes nigrum* | Suelo fértil, fresco y drenado; tolerancia al calor limitada según cultivar | Prefiere climas frescos; calor puede afectar calidad/vigor | Arbusto multicaña; fructifica fuertemente en madera joven; renovación regular | Muchas variedades autofértiles; polinizadores benefician | Ficha independiente requerida |
| Grosella roja/blanca — complejo *Ribes rubrum* | Suelo fresco y drenado; evitar saturación | Clima fresco/templado; evitar heladas en floración | Fructifica en espolones y madera de 2–3 años; poda distinta de negra | Generalmente autofértil; insectos pueden mejorar producción | Ficha independiente requerida |
| Grosella espinosa — *Ribes uva-crispa* | Drenaje; vigilar estrés por calor y enfermedades foliares | Sitios con sombra ligera vespertina pueden reducir estrés en climas cálidos | Arbusto espinoso; estructura y poda propias | Generalmente autofértil según guías regionales | Ficha independiente requerida |
| Uchuva — *Physalis peruviana* | Suelo suelto, rico en materia orgánica y bien drenado; humedad regular sin anegamiento | Producción favorecida por condiciones templadas/frescas y buena luz; calor excesivo perjudica floración/fruto en fuentes consultadas | Planta herbácea de porte ramificado; tutorado/poda según sistema, no árbol | Flores hermafroditas; autopolinización y cruzada documentadas; no requiere sexos separados | Identidad definida; regionalizar clima y ciclo |
| Agraz — *Vaccinium meridionale* | No copiar pH/manejo del arándano alto sin ensayos de la especie | Arbusto andino de montaña; adaptación ligada a procedencia | Domesticación y sistemas de cultivo menos estandarizados | Biología reproductiva y compatibilidad de material seleccionado pendientes | Investigación prioritaria; no extrapolar |
| Mortiño — *Vaccinium* spp. por resolver | Depende del taxón exacto | Depende del taxón y origen | No crear ficha productiva antes de identificar material | Pendiente | Nombre común no basta |
| Murtilla — *Ugni molinae* | Buen drenaje; puede prosperar en suelos de fertilidad baja en su área nativa; evitar compactación/anegamiento | Manual chileno documenta adaptación destacada al secano costero del centro-sur de Chile y ambientes húmedos; no generalizar fuera de allí | Arbusto siempreverde; camellones pueden ayudar en suelos compactados/húmedos; formación/renovación | Polinización cruzada y visitantes florales pueden mejorar rendimiento/calibre; validar cultivar | Buena base regional chilena; adaptación externa pendiente |
| Maqui — *Aristotelia chilensis* | Perfil de suelo/agua de cultivo comercial aún debe fijarse por ecotipo | Nativo del centro-sur de Chile; respuesta a clima y procedencia por estudiar | Arbusto/arbolito; poda/formación y densidad requieren sistema elegido | Generalmente dioico; registrar plantas masculinas/femeninas y sincronía; reportes de variación floral impiden regla absoluta | No habilitar sin material identificado y diseño de polinizantes |
| Calafate — *Berberis microphylla* | Adaptación a ambientes patagónicos; suelo/drenaje/agua por ecotipo | Resistencia a condiciones frías no implica tolerancia universal a calor | Arbusto espinoso; brotes basales/rizomas; porte y densidad por ecotipo | No asumir dioecia; confirmar compatibilidad y visitantes florales | Domesticación y protocolos por completar |
| Rosa mosqueta — *Rosa* spp. | Depende de especie; no fijar pauta genérica | Identidad y adaptación regional primero | Arbusto espinoso; escaramujo es fruto accesorio; poda depende de objetivo | Flores hermafroditas; confirmar especie/cultivar | Bloqueada hasta identificar taxón y evaluar invasividad regional |
| Saúco — *Sambucus* spp. | *S. nigra* tolera diversos suelos siempre que no se aneguen; establecimiento requiere riego y plantas establecidas pueden ser más tolerantes a sequía | Sol o semisombra según especie/cultivar; floración y maduración regionales | Arbusto/arbolito; poda de renovación posible; no aplicar poda ornamental automáticamente a cultivares frutales | Flores hermafroditas; autofertilidad/beneficio de otro cultivar depende del taxón/cultivar | Grupo pendiente: elegir especie antes de cerrar ficha |
| Curuba — *Passiflora tripartita* var. *mollissima* | Requiere perfil de cultivo andino específico; agua y drenaje por validar | Adaptación de altura/temperatura depende de material | Liana; soporte obligatorio; conducción y poda propias | Compatibilidad y polinizadores deben verificarse por material | No extrapolar de granadilla |
| Taxo — *Passiflora* spp. | Depende de especie | Depende de especie y procedencia | Alias de curuba en ciertos territorios; si es otra pasiflora, ficha nueva | Pendiente | Bloqueado hasta nombre científico y origen |
| Lulo — *Solanum quitoense* | Requiere humedad y drenaje equilibrados; especificar ecotipo/sistema | Cultivo de ambientes frescos/tropicales de altura; sombra y radiación dependen de material | Herbácea perenne de porte arbustivo; vida productiva y tutorado regionales | Flores con morfologías distintas; vibración floral por abejorros favorece liberación de polen | Falta perfil cuantitativo regional |
| Granadilla — *Passiflora ligularis* | Agua estable en fases reproductivas; evitar encharcamiento; no convertir lluvia local en constante universal | Cultivo de zonas tropicales de altura; cultivar/procedencia determinan adaptación | Liana vigorosa; pérgola/espaldera durable obligatoria | Autocompatibilidad y polinizadores deben confirmarse por material | Perfil inicial; falta selección de cultivar/región |

## 3. Diferencias críticas que el motor debe respetar

### 3.1 Arándanos no son una única receta
- *V. corymbosum* highbush, rabbiteye (*V. virgatum*), southern highbush (híbridos) y lowbush tienen diferencias de adaptación, frío, suelo/sustrato, vigor y polinización.
- Como referencia regional, fuentes de highbush sitúan el pH óptimo aproximadamente en 4.5–5.5, con variación por suelo y sistema. UF/IFAS describe pH 4.0–5.5 para sus sistemas de Florida; no debe combinarse sin contexto con recomendaciones de otras regiones.
- Rabbiteye y southern highbush no deben compartir un mismo perfil de materia orgánica, riego o selección de cultivar.
- Agraz (*V. meridionale*) no hereda el perfil comercial de *V. corymbosum*.

### 3.2 Ribes: tres fichas mínimas
- *R. nigrum*: la producción se apoya especialmente en madera joven.
- *R. rubrum*: espolones y madera de dos/tres años son importantes.
- *R. uva-crispa*: arquitectura espinosa y poda/espaciamiento propios.
- La guía de Washington State University resume preferencias generales, pero las fechas de poda y riego de esa región no son calendario universal.

### 3.3 Cañas de Rubus
- La corona/raíces son perennes; las cañas tienen cohortes.
- Floricaña: caña del segundo año, fructifica y luego muere.
- Primocaña: crecimiento del primer año; algunos cultivares producen en esa misma caña.
- El sistema debe conocer hábito (erecto/semierecto/rastrero), espinas, tipo de fructificación y cultivar antes de ofrecer poda, soporte o calendario.
- Nunca reiniciar edad de la planta madre al retirar una caña ya cosechada.

### 3.4 Especies nativas y poco domesticadas
Agraz, mortiño no resuelto, maqui, calafate y algunas selecciones de murtilla necesitan datos de ecotipo/procedencia y ensayos regionales. No completar huecos con parámetros de arándano, grosella o zarzamora comercial.

## 4. Fuentes técnicas consultadas

1. Agriculture and Agri-Food Canada — perfil de cultivo de arándano alto: https://agriculture.canada.ca/en/science/agriculture-and-agri-food-research-centres/pest-management-centre/pesticide-risk-reduction-pest-management-centre/crop-profiles/crop-profile-highbush-blueberry-canada
2. Penn State Extension — Highbush Blueberry Production: https://extension.psu.edu/highbush-blueberry-production
3. UF/IFAS — Blueberry Gardener's Guide (rabbiteye y southern highbush, Florida): https://ask.ifas.ufl.edu/publication/MG359
4. Mississippi State University Extension — Establishment and Maintenance of Blueberries: https://accessibility.extension.msstate.edu/publications/establishment-and-maintenance-blueberries
5. UMass Amherst — Highbush Blueberries: https://www.umass.edu/agriculture-food-environment/fruit/NE%20Small%20Fruit%20Management%20Guide/chapter-3-highbush-blueberries
6. Washington State University — Berries and Small Fruits, currants/gooseberries: https://extension.wsu.edu/pnw-gardeners-handbook/chapter-9-berries-and-small-fruits/
7. University of Maryland Extension — Less Common Fruits (edad de madera productiva de Ribes): https://www.extension.umd.edu/resource/less-common-fruits-home-garden
8. Ontario — Growing currants and gooseberries (polinización y cosecha): https://www.ontario.ca/page/growing-currants-and-gooseberries-home-gardens
9. UF/IFAS — Floricane Blackberry Pruning Guide: https://ask.ifas.ufl.edu/publication/HS1458
10. NC State Extension — Blackberry Pruning: A Practical Guide: https://content.ces.ncsu.edu/blackberry-pruning-a-practical-guide
11. OSU Extension — Nutrient Management of Raspberries and Blackberries: https://extension.oregonstate.edu/catalog/pnw-780-nutrient-management-raspberries-blackberries-oregon-washington
12. RHS — Growing Sambucus: https://www.rhs.org.uk/plants/sambucus/growing-guide
13. PROSEA / PlantUse — *Physalis peruviana*: https://plantuse.plantnet.org/en/Physalis_peruviana_%28PROSEA%29
14. FIA/OPIA Chile — Manual técnico de producción de la murtilla (*Ugni molinae*): https://opia.fia.cl/601/w3-article-81742.html
15. Kew Plants of the World Online — taxonomía de curuba: https://powo.science.kew.org/taxon/urn:lsid:ipni.org:names:282224-2/general-information

## 5. Pendientes antes de convertir la matriz en reglas de juego

1. Elegir regiones climáticas elegibles para cada especie y material vegetal.
2. Seleccionar cultivares/ecotipos reales, con nombre y procedencia, para arándanos, frambuesas, zarzamoras, Ribes, saúco, pasifloras y especies nativas.
3. Completar datos primarios de agraz, maqui, calafate, mortiño y rosa mosqueta con literatura científica/agronómica regional.
4. Confirmar sexo, autocompatibilidad, compatibilidad cruzada y polinizadores por especie/cultivar.
5. Definir pH, textura, drenaje y humedad desde fuente y sistema de cultivo; no imponer valores si falta evidencia.
6. Definir requerimientos de frío y tolerancia a calor/heladas por cultivar.
7. Establecer calendario fenológico por hemisferio y clima, no por mes universal.
8. Revisar seguridad de partes comestibles y bioseguridad/invasividad antes de habilitar propagación o mercado.
9. Someter cada ficha a revisión y aprobación antes de transformarla en parámetros ejecutables.

**Regla de bloqueo:** si la especie o el cultivar no están identificados con precisión suficiente, el ejemplar puede permanecer como candidato documental, pero no se habilitan acciones que dependan de cuidados, polinización, propagación o seguridad aún desconocidos.
