# Granja MGR — Diseño físico de los siete módulos V1

**Estado:** diseño conceptual y paramétrico; no es implementación ni autorización para modificar producción.  
**Rama:** `feature/granja-mgr-core-model-20261215`  
**Objetivo:** definir cómo se representan los espacios de cultivo, cómo se calcula su capacidad y qué validaciones impiden ubicar una planta en un espacio inadecuado, sin inventar dimensiones ni capacidades.

## 1. Principios obligatorios

1. La granja MGR es independiente del sistema agrícola común. No migrar ni reutilizar plantaciones, inventarios o IDs de plantas anteriores.
2. Una planta individual conserva su `plant_id`, edad biológica, origen e historial al trasplantarse, cambiar de módulo o venderse.
3. La capacidad se calcula a partir de geometría útil, accesos, separación adulta y sistema de conducción; nunca mediante un cupo arbitrario.
4. La ficha de cada taxón/cultivar determina dónde puede plantarse. No heredar automáticamente los requisitos de otra especie del mismo grupo comercial.
5. Un espacio no apto no se vuelve apto por cambiar una etiqueta. Las mejoras de suelo, drenaje o estructura deben ser objetos/atributos verificables y quedar registradas.
6. Los valores desconocidos permanecen pendientes. No se transforman en valores por defecto silenciosos.
7. La interfaz puede mostrar una capacidad estimada, pero la operación de plantación debe recalcular y validar la capacidad en servidor dentro de una transacción.

## 2. Escala física: pendiente de definición

No se encontró en la documentación revisada una escala común del terreno MGR ni dimensiones confirmadas para los cinco módulos nuevos. Por tanto, esta versión **no fija metros cuadrados, largos, anchos, alturas, número de filas ni cupos**.

Cada módulo nuevo tendrá geometría configurable y versionada:
- ancho y largo del área cultivable;
- orientación del eje principal;
- bordes no cultivables y zonas de seguridad;
- pasillos de acceso y mantenimiento;
- zonas ocupadas por soportes, postes, anclajes o instalaciones;
- unidades y precisión de medida;
- versión del plano y fecha de vigencia.

Las medidas deben expresarse en unidades físicas consistentes (preferentemente metros y metros cuadrados). No mezclar celdas visuales de interfaz con medidas agronómicas.

### 2.1 Área útil

La superficie bruta no equivale a superficie plantable.

`área_útil = área_bruta - pasillos - bordes - instalaciones - zonas_no_plantables`

La geometría real puede ser rectangular o componerse de polígonos/segmentos. Para una primera versión se recomienda admitir rectángulos y franjas rectangulares; polígonos irregulares quedan como extensión, sin falsear la capacidad.

### 2.2 Capacidad por especie y sistema

La capacidad se deriva de la distribución real y de la huella adulta del ejemplar:
- distancia entre plantas en la fila;
- distancia entre filas;
- margen a bordes;
- tamaño adulto previsto y forma de conducción;
- acceso para poda, cosecha y mantenimiento;
- volumen/estructura de soporte cuando corresponda.

Como estimación inicial para una retícula rectangular regular:

`filas = floor((ancho_útil - 2 × margen_lateral) / distancia_entre_filas) + 1`

`plantas_por_fila = floor((largo_útil - 2 × margen_cabecera) / distancia_en_fila) + 1`

`capacidad_estimada = filas × plantas_por_fila`

Esta fórmula solo se aplica si la geometría, márgenes y espaciamientos están completos y validados. No se aplica a una pérgola, una hilera lineal o un árbol aislado sin adaptar el modelo. Los espacios de paso y maniobra nunca se cuentan como superficie de plantación.

La capacidad disponible debe descontar posiciones ocupadas, reservadas o bloqueadas. Una planta retirada o trasladada libera su posición solo cuando la operación queda confirmada.

## 3. Módulos 1 y 2 — Diez parcelas de árboles

### Módulo 1
- Conserva las parcelas arbóreas 1 a 5 del patrón funcional existente.
- No rediseñar desde cero compra, propiedad, visualización ni comportamiento de las parcelas existentes.
- Cada parcela debe representar una posición de cultivo individual compatible con el tamaño adulto y el perfil de la especie.
- No asumir que todas las especies admitidas tienen igual copa, raíz, vigor, altura o necesidad de polinización.

### Módulo 2
- Incorpora las parcelas 6 a 10 con el mismo patrón funcional que el módulo 1.
- Mantiene compra definitiva; no alquiler.
- Debe compartir reglas de validación y trazabilidad con el módulo 1, sin compartir estado de la granja común.

### Reglas comunes
- Una parcela admite un único ejemplar arbóreo vigente, salvo que una ficha agronómica documente expresamente un sistema distinto.
- El sistema debe comprobar especie, cultivar, patrón/portainjerto cuando exista, porte adulto, clima y condiciones de suelo.
- El espacio debe poder mostrar árbol juvenil y adulto sin que el crecimiento cambie la identidad ni genere duplicados.
- La capacidad total de estos módulos es diez posiciones por la decisión funcional aprobada; no se deduce de metros cuadrados.
- La distancia física real entre parcelas, su orientación y los márgenes del conjunto quedan pendientes de inspeccionar el plano/sistema de parcelas ya desplegado. No inventarlos ni alterarlos en esta fase.

## 4. Módulo 3 — Camellones con soporte

**Uso:** cultivos que se benefician o requieren conducción en hileras y soporte lineal; la asignación final depende de la ficha de cada taxón y cultivar.

Representación:
- uno o más camellones con eje/orientación;
- longitud y ancho cultivable;
- separación entre camellones;
- pasillos de servicio;
- tipo de soporte, altura útil, puntos de anclaje y carga admisible;
- posiciones de plantación a lo largo de cada hilera.

Validaciones:
- no plantar si el soporte requerido no existe o no está habilitado;
- comprobar altura, capacidad y sistema de conducción compatible;
- comprobar que la separación permita ventilación, mantenimiento y cosecha;
- registrar si el cultivo es conducido, tutorado o necesita reposición de soporte;
- no asignar automáticamente aquí a toda planta trepadora: cada ficha define su sistema adecuado.

## 5. Módulo 4 — Camellones de suelo ácido

**Uso:** especies acidófilas que requieren un medio de cultivo con pH y propiedades adecuados. No es una etiqueta decorativa ni garantiza por sí sola la aptitud.

Representación:
- camellón/cama con dimensiones y volumen de sustrato;
- perfil de sustrato y rango de pH objetivo por especie/cultivar;
- drenaje y capacidad de retención de agua;
- fuente y fecha de caracterización del sustrato;
- historial de enmiendas y mediciones;
- acceso para riego y mantenimiento.

Validaciones:
- comparar el rango medido/registrado con el rango admitido por la ficha biológica;
- si no hay medición o el dato está vencido/no confiable, marcar aptitud como pendiente y bloquear nuevas plantaciones que dependan de ese dato;
- no asumir que todas las especies llamadas arándano o grosella comparten requisitos idénticos;
- registrar las enmiendas como eventos; no cambiar el historial de forma retroactiva;
- controlar drenaje: pH adecuado no compensa anegamiento o falta de aireación radicular.

Los rangos numéricos específicos se incorporarán por especie y perfil regional cuando estén respaldados. Esta versión no fija un único pH universal.

## 6. Módulo 5 — Hileras de arbustos

**Uso:** arbustos y especies de porte bajo/medio que se organizan en filas sin necesitar una estructura aérea permanente, siempre que su ficha lo permita.

Representación:
- filas independientes con longitud;
- distancia entre plantas y entre filas;
- margen lateral y cabeceras;
- pasillos de cosecha/mantenimiento;
- método de conducción o poda si aplica;
- posiciones individuales de plantación.

Validaciones:
- separar distancias entre plantas de distancias entre filas;
- usar porte adulto y cultivar, no el tamaño del plantín;
- contemplar expansión por hijuelos, rizomas o crecimiento lateral cuando la especie lo presente;
- impedir solapamiento incompatible entre copas/raíces o invasión de pasillos;
- no forzar en este módulo especies que necesiten soporte obligatorio o condiciones de suelo distintas.

## 7. Módulo 6 — Pérgolas y espalderas

**Uso:** trepadoras y cultivos cuyo sistema de conducción requiera estructura aérea. Pérgola y espaldera son tipos distintos de estructura, no nombres intercambiables.

Representación:
- tipo de estructura y geometría;
- largo, ancho y altura útil;
- orientación;
- separación y posición de postes/anclajes;
- material y capacidad de carga documentada;
- líneas/cables o planos de conducción;
- posiciones de plantación y zona radicular asociada.

Validaciones:
- la ficha de la especie/cultivar define si requiere pérgola, espaldera u otro soporte;
- la estructura debe estar construida y habilitada antes de plantar;
- capacidad de carga y dimensiones deben admitir el crecimiento y manejo previsto;
- no sobreocupar la estructura por el mero hecho de que haya suelo libre debajo;
- comprobar polinización, sexo y presencia de ejemplares compatibles cuando la biología de la especie lo requiera;
- una planta que no fructifica por falta de polinizador no debe recibir producción ficticia.

Kiwi, granadilla, curuba/taxo y otras trepadoras candidatas no se asignan automáticamente a una estructura idéntica: la decisión queda vinculada a su identidad botánica y ficha de cultivo.

## 8. Módulo 7 — Suelo abierto para plantas y arbustos

**Uso:** plantas y arbustos que admiten cultivo directo en suelo abierto, sin camellón ácido especializado ni soporte aéreo obligatorio.

Representación:
- parcelas o franjas de suelo delimitadas;
- textura/drenaje/condición de suelo cuando sea relevante;
- posiciones individuales o distribución por hileras;
- distancia adulta y márgenes;
- acceso para mantenimiento y cosecha;
- zonas de exclusión o rotación, si la especie lo requiere.

Validaciones:
- no tratar todo suelo abierto como suelo universal;
- comprobar clima, drenaje, luz y suelo contra la ficha de cada especie;
- separar plantas de porte arbustivo, herbáceo o semiarbustivo cuando sus huellas difieran;
- respetar expansión vegetativa y propagación lateral;
- una especie experimental o de identidad no resuelta no queda habilitada para plantación productiva por tener espacio libre.

## 9. Reglas transversales de compatibilidad

La plantación requiere compatibilidad simultánea en:
1. Identidad taxonómica y material vegetal suficientemente resueltos.
2. Estado de habilitación de la especie/cultivar.
3. Módulo y tipo de superficie admitidos.
4. Clima y perfil regional compatibles.
5. Suelo, pH y drenaje cuando sean relevantes.
6. Luz y disponibilidad hídrica según ficha.
7. Espaciamiento y porte adulto.
8. Soporte y conducción cuando sean necesarios.
9. Polinización/sexo/compatibilidad cuando corresponda.
10. Capacidad física disponible y ausencia de solapamientos.

Resultados posibles:
- **Apto:** todos los requisitos críticos comprobados.
- **Apto con condición:** solo si la condición se representa y verifica (por ejemplo, sustrato preparado o soporte instalado).
- **Pendiente:** falta un dato no crítico para explorar, pero sí necesario antes de confirmar plantación.
- **Bloqueado:** incompatibilidad o falta de un requisito crítico.

La interfaz debe explicar el motivo concreto; no basta con un mensaje genérico de error.

## 10. Crecimiento y ocupación

- La posición se reserva para un ejemplar individual con ID permanente.
- La edad biológica y el estado de crecimiento avanzan sin crear nuevos ejemplares.
- La huella adulta se considera desde la plantación, aunque el ejemplar sea juvenil.
- El sistema puede mostrar visualmente el tamaño actual, pero no debe permitir ocupar el espacio que necesitará otro ejemplar al alcanzar su porte previsto.
- Poda/conducción solo modifican la huella prevista si la ficha y el sistema de manejo documentan que ese sistema es viable.
- Trasplante libera la posición de origen y ocupa la de destino en una sola operación consistente; si falla, no debe quedar la planta duplicada ni sin ubicación.

## 11. Parámetros pendientes antes de fijar capacidades

1. Inspeccionar las dimensiones y geometría reales de las parcelas arbóreas ya desplegadas, sin modificarlas.
2. Definir la escala física del terreno para los módulos 3 a 7.
3. Definir dimensiones iniciales de cada módulo nuevo o permitir que el jugador las adquiera/amplíe mediante unidades configurables.
4. Establecer catálogo de estructuras y límites de carga/altura con evidencia técnica.
5. Completar espaciamientos por especie/cultivar y sistema de conducción, contextualizados por región.
6. Determinar qué mediciones de suelo serán ingresadas por el jugador, derivadas de un perfil regional o representadas como atributos de juego; no fingir análisis de laboratorio.
7. Definir la política de ampliación, subdivisión y rediseño de módulos, preservando posiciones e historial.

## 12. Fuera de alcance de esta versión

- No se crean tablas, migraciones, SQL, endpoints ni interfaces.
- No se modifica la granja común ni sus parcelas.
- No se asignan precios, costes MGR, rendimientos ni recompensas.
- No se fijan cantidades máximas para los módulos 3 a 7.
- No se simula química de suelo ni fisiología vegetal avanzada.
- No se usan GPS ni datos de ubicación del dispositivo sin consentimiento.
- No se habilitan automáticamente especies que siguen en estado experimental o con identidad pendiente.

## 13. Criterio de aceptación del diseño

El diseño se considerará listo para convertirse en especificación técnica cuando:
- la escala y dimensiones estén definidas o el mecanismo de adquisición/configuración quede aprobado;
- las parcelas existentes estén inspeccionadas y sus dimensiones no se hayan supuesto;
- cada especie habilitada tenga módulo compatible y reglas mínimas de espaciamiento;
- la capacidad pueda explicarse y recalcularse;
- las condiciones de suelo y soporte sean verificables;
- ninguna operación pueda duplicar, perder o mover una planta parcialmente;
- las incertidumbres estén visibles y no se sustituyan por constantes inventadas.


## 14. Auditoría del código MGR existente — 2026-12-15

Se revisaron estáticamente `014_mgr_farm.sql`, `domains/mgr-farm/catalog.js`, `rules.js` y `persistence.js` en la rama feature. No se ejecutaron pruebas ni se aplicó la migración.

### 14.1 Parcelas arbóreas

La migración 014 define `mgr_farm_parcels` con clave por jugador y número de parcela (1–10), compra definitiva y referencia/precio/fecha. `mgr_farm_trees` admite un único cultivo por parcela y conserva un ID técnico de árbol.

Lo que el código ya garantiza:
- diez números de parcela por jugador;
- compra definitiva;
- una plantación arbórea por parcela;
- catálogo inicial de nueve entradas (naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi);
- compra y plantación transaccionales/idempotentes en los servicios revisados.

Lo que **no** define:
- largo, ancho, área, orientación ni separación entre parcelas;
- huella adulta, volumen radicular o distancia de seguridad;
- zonas de paso o acceso;
- orientación solar, pendiente, drenaje o características del suelo;
- geometría propia para kiwi, papaya u otros materiales con portes diferentes;
- cultivar, portainjerto, método de propagación, fecha biológica de origen ni pasaporte universal.

Por tanto, los números 1–10 son posiciones lógicas/propiedad, no medidas físicas. No hay base para afirmar que cada parcela tenga una dimensión determinada ni para importar medidas de las parcelas de la granja común.

### 14.2 Cinco superficies nuevas

La migración 014 define cinco familias de superficie y un campo `capacity_units` entero positivo. Las plantaciones declaran `units_used`; la validación comprueba compatibilidad por una única asignación de especie a tipo de superficie y que la suma de unidades no supere la capacidad.

Esto es un **límite abstracto de unidades de juego**, no una capacidad geométrica ni un área física. El catálogo actual asigna cada especie de superficie a un solo tipo, lo que sirve como primera regla simple, pero no alcanza para representar variantes de cultivar, sistemas de conducción, preparación de suelo, ecotipos ni condiciones regionales.

No existe en el esquema revisado una geometría de filas/camas, medidas, posiciones, distancia entre plantas, separación entre filas, volumen de sustrato, pH medido, altura/carga de soporte ni zonas de paso. Tampoco existe un servicio completo de plantación de superficies en el archivo de persistencia inspeccionado.

### 14.3 Decisión de evolución

- Mantener `capacity_units` como mecanismo provisional de capacidad abstracta solo para prototipos internos; no presentarlo al jugador como metros, metros cuadrados o número real de plantas.
- Antes de habilitar compras/plantaciones de superficies en producción, reemplazar o complementar esa abstracción con perfiles geométricos y reglas de espaciamiento validadas.
- No reinterpretar retroactivamente registros de unidades como dimensiones físicas.
- En parcelas arbóreas, conservar la estructura lógica 1–10 y añadir un perfil físico/versionado por parcela o por modelo de parcela cuando la escala esté aprobada. No asignar medidas por intuición.
- Separar posición lógica (parcela 1–10) de geometría del terreno. El plano visual puede ser ilustrativo hasta que existan medidas reales.
- Las reglas de especie/superficie deben evolucionar de una asignación fija a una matriz de compatibilidad versionada, sin habilitar combinaciones no investigadas.
- El código actual de plantación usa `planted_at` y `mature_at`; no debe confundirse `planted_at` con edad desde semilla/propagación. La identidad biológica universal y la edad real se resolverán en su propio bloque antes de una migración.
- Kiwi necesita soporte; el hecho de que figure en el catálogo de parcelas no significa que el soporte esté modelado o construido. La misma regla aplica a cualquier cultivo cuya ficha exija estructura.

### 14.4 Corrección de alcance sobre la granja común

La independencia MGR prevalece. La granja común puede servir únicamente como referencia visual de navegación si resulta útil; no se reutilizan su estado, código de parcelas, geometría no documentada, reglas, tablas ni mecanismos de cultivo. Las diez parcelas arbóreas MGR son entidades nuevas y propias.



## 15. Superficie patrón de parcelas y primer estudio de capacidad — 2026-12-15

### 15.1 Decisión de superficie

Se establece **200 m² de superficie total por parcela** como dimensión patrón aprobada para el diseño MGR. La decisión aplica como unidad geométrica común para las parcelas arbóreas y para las parcelas de los demás módulos, salvo que una futura necesidad estructural documentada exija una configuración especial.

- Las diez parcelas arbóreas siguen siendo diez posiciones lógicas independientes y cada una admite un solo ejemplar arbóreo.
- Los 200 m² son superficie total de parcela, no se consideran automáticamente 200 m² plantables.
- La superficie útil se calcula después de descontar márgenes, pasillos, accesos, drenajes, instalaciones y zonas ocupadas por estructuras.
- La forma geométrica todavía no está cerrada. Un cuadrado de aproximadamente 14,14 × 14,14 m es una representación posible de 200 m², no una decisión de orientación o trazado.
- El ejemplar juvenil reserva desde el inicio la ocupación prevista de su etapa adulta. La poda es decisión del jugador y no requisito para que el ejemplar quepa en la parcela.
- La parcela arbórea debe admitir un ejemplar adulto de gran porte sin depender de poda reductora. Las fichas de las nueve especies arbóreas deben terminar de validarse para confirmar que 200 m² y su distribución dejan márgenes adecuados.

### 15.2 Capacidad de los demás cultivos

La capacidad de una parcela de 200 m² no se fija por un cupo universal de 1 a 5 ejemplares. Se calcula por especie, cultivar/material, porte adulto, sistema de cultivo y geometría de filas/soportes. La cantidad puede ser superior a cinco cuando la agronomía y la distribución física lo permitan.

Referencias iniciales consultadas:
- Frambuesa: referencias de 0,6–0,9 m entre plantas y aproximadamente 2–3 m entre filas en sistemas de producción; la planta forma una hilera/masa por emisión de brotes, por lo que no se debe contar cada caña como ejemplar individual.
- Zarzamora: la separación depende de porte erecto, semierecto o rastrero; los tipos rastreros vigorosos pueden necesitar aproximadamente 1,8–2,4 m entre plantas y 2,4–3 m entre filas.
- Arándano alto: referencias cercanas a 1,5 m entre plantas y 1,8–2,4 m entre filas, según variedad y sistema.
- Grosellas: referencias cercanas a 0,9–1,5 m entre plantas y 2,4–3 m entre filas; distinguir negra, roja y espinosa.
- Uchuva/aguaymanto: las referencias argentinas consultadas describen conducción en espaldera con 1 m entre plantas y 1,5 m entre camellones; otras guías comerciales documentan marcos más amplios, de 2 × 3 m o 3 × 2 m. La capacidad dependerá del sistema y del vigor, y el soporte debe computarse.
- Murtilla: manual técnico chileno indica 1,2 m sobre hilera y 3 m entre hileras.
- Maqui: para producción de fruto se documenta 2 × 2 m; la densidad para producción de hojas es distinta y no debe reutilizarse.
- Calafate: una referencia técnica de domesticación en Patagonia indica 2 m entre filas por 1 m entre plantas; requiere validar el material y el ambiente de cultivo antes de convertirlo en regla universal.
- Saúco: las referencias para huerto comercial y seto varían; una fuente técnica para Sambucus nigra sugiere 2,1–2,4 m entre plantas y 3–3,6 m entre filas. No extrapolar automáticamente a S. australis.
- Curuba: requiere espaldera o emparrado; una guía técnica describe postes a 4–6 m en la hilera y 2–4 m entre filas para espaldera, con sistemas alternativos de emparrado.
- Granadilla: se documentan sistemas de emparrado de 4 × 4, 5 × 5 y 6 × 6 m; el soporte forma parte de la ocupación.
- Lulo/naranjilla: hay referencias productivas de 2 × 2 m y otras de 3 × 3 m, por lo que el perfil regional y el sistema deben determinar la regla habilitada.

Fuentes de referencia inicial: RHS, UC ANR, Arizona Cooperative Extension, Ontario, FIA/OPIA Chile, Universidad de Talca, ICA Colombia y fichas técnicas de cultivo. Las separaciones citadas son antecedentes para investigación, no capacidades finales de juego.

### 15.3 Reglas de cálculo y límites

- No convertir automáticamente una separación comercial en huella universal de un ejemplar: las filas, pasillos, maquinaria, soportes, manejo y expansión vegetativa alteran el área real.
- No calcular capacidad final dividiendo 200 m² por el producto de dos distancias sin descontar bordes, accesos y zonas no plantables.
- En especies que forman setos o se expanden por hijuelos/raíces (por ejemplo, frambuesa), definir una unidad de ejemplar/cepa o mata y su zona de expansión; no contar tallos/cañas como individuos.
- En trepadoras, reservar superficie de suelo y área/volumen de soporte; contar postes, anclajes, pasillos y carga estructural.
- En especies de polinización cruzada, la capacidad física no sustituye la validación de composición de cultivares/sexos y sincronía floral.
- Los datos insuficientes se marcan pendientes; no se inventan distancias ni cupos.
- El máximo de cinco ejemplares no es una regla aprobada. La capacidad resultará de la ficha y del plano real de cada parcela.

### 15.4 Estado

La superficie patrón de 200 m² queda aprobada como decisión de diseño. La forma, orientación, área útil y capacidad numérica por especie siguen pendientes de diseño y validación. Este bloque es documental: no crea tablas, migraciones, SQL, servicios ni UI, y no modifica producción. No se ejecutaron pruebas ni despliegues.


## 16. Dictamen tras la investigación integral del catálogo — 2026-12-15

La investigación documental de las nueve parcelas arbóreas y los dieciséis candidatos de pequeños frutos está consolidada en el documento de fuentes biológicas, sección 36.

**Corrección de estado:** los 200 m² dejan de considerarse una medida final confirmada para todas las parcelas arbóreas. Se conservan solo como superficie de referencia provisional. La evidencia disponible no permite garantizar que todas las combinaciones de árboles adultos puedan desarrollarse sin poda reductora y con márgenes operativos dentro de cualquier geometría de 200 m².

La superficie final se determinará por geometría y huella adulta acreditada del material de mayor ocupación, con margen explícito y sin reducir artificialmente el porte. Las parcelas de pequeños frutos pueden conservar 200 m² como unidad de módulo inicial, pero su capacidad dependerá del área útil, filas, soportes, accesos y requisitos de polinización.

No se fija aún una nueva cifra arbitraria. No se implementa ni despliega nada con este dictamen documental.


## 17. Nueva parcela arbórea patrón: 20 × 20 m — 400 m²

Se adopta **20 m × 20 m (400 m² brutos)** como nueva parcela arbórea patrón de diseño, sustituyendo la referencia provisional anterior de 200 m².

La comparación de las envolventes adultas documentadas respalda esta superficie para el catálogo inicial bajo selección de material compatible. La referencia de peral estándar sin competencia y las referencias de copa de higuera y palto caben geométricamente en 20 m. Se conserva validación pendiente para paltos asilvestrados de vigor excepcional y combinaciones de cítricos/portainjertos no identificadas.

La parcela no implica que las raíces queden confinadas dentro de 400 m². Tampoco autoriza poda reductora para encajar árboles. La geometría y el área bruta deben conservarse; accesos, drenajes y estructuras se planifican dentro del módulo sin invadir la huella adulta.

El kiwi se considera sistema trepador con estructura y requisito de polinización, no árbol de copa libre. La suficiencia de 20 × 20 m para el soporte no elimina ese requisito biológico.

No se modifica código ni se despliega. Antes de implementación, trasladar el parámetro de 20 × 20 m a los modelos físicos y calcular capacidades de los otros módulos respecto de esta unidad.


## 18. Potencial individual de tamaño y desarrollo condicionado — 2026-12-15

Se incorpora como regla general que cada ejemplar vegetal recibe, al generarse dentro del juego, un **potencial individual de tamaño máximo** determinado mediante sorteo controlado. El sorteo no es libre: opera dentro del intervalo biológico documentado para la especie, especie botánica, cultivar/variedad, procedencia y material de propagación que correspondan.

### 18.1 Valores separados por ejemplar

Cada individuo debe distinguir, como mínimo:

1. **Potencial individual asignado:** techo de tamaño que ese ejemplar podría alcanzar en condiciones adecuadas. Se determina una sola vez al crear el individuo y queda registrado; no se vuelve a sortear por cambios de cuidado, trasplantes o recargas.
2. **Tamaño actual:** dimensiones efectivamente desarrolladas en el estado de juego (por ejemplo, altura y extensión de copa o, cuando corresponda, longitud/volumen de guía y ocupación del soporte).
3. **Desarrollo alcanzado:** proporción del potencial expresada por el crecimiento real, sin asumir que todos los individuos alcanzan el 100 %.
4. **Condición/vigor actual:** estado dinámico que refleja cuidados, ambiente, edad, estrés, daños y recuperación. No debe confundirse con el potencial genético.

### 18.2 Sorteo biológicamente acotado

- El intervalo de sorteo se define por material vegetal validado y fuentes contextualizadas; no se usa un único rango genérico para todo un género o grupo comercial.
- Si no hay evidencia suficiente para fijar el intervalo de una especie/cultivar, el potencial queda provisional o usa un perfil conservador explícitamente marcado; no se inventan extremos.
- El sorteo debe ser reproducible/auditable mediante el registro del valor asignado y la versión de reglas/datos usada al crear el ejemplar.
- La variación individual representa diferencias plausibles entre ejemplares; no debe crear mutantes gigantes ni tamaños incompatibles con la parcela y el material aprobado.
- Para árboles de la parcela patrón, el potencial sorteado debe respetar el sobre de tamaño admitido por el catálogo de materiales compatibles con 20 × 20 m. Si un material excede ese sobre, no se habilita en esa parcela sin una decisión de diseño explícita.

### 18.3 Desarrollo según cuidados

El tamaño alcanzado evoluciona con el tiempo y depende de la calidad y continuidad de los cuidados, la adecuación del ambiente, disponibilidad de recursos, edad y eventos adversos. Cuidados adecuados permiten acercarse al potencial; cuidados insuficientes pueden ralentizar, detener o reducir el desarrollo. El mal cuidado no debe cambiar retroactivamente el potencial asignado.

La falta de cuidados no debe traducirse automáticamente en muerte: sus efectos se modelan por especie y pueden incluir crecimiento reducido, estrés, pérdida de vigor, daños o deterioro, según la biología documentada. La recuperación tampoco debe ser instantánea ni borrar el historial.

### 18.4 Diferencias entre formas de crecimiento

El tamaño no se representa solo con altura. El modelo debe elegir métricas adecuadas a la forma biológica: altura y copa para árboles; altura, anchura y expansión de mata/seto para arbustos; longitud de guías, cobertura y estructura ocupada para trepadoras; y dimensiones arborescentes específicas para papaya. La unidad de parcela y el límite de ocupación deben usar esas métricas pertinentes.

### 18.5 Estado y alcance

Esta decisión es de diseño biológico y documental. No implementa todavía algoritmo, generador aleatorio, columnas SQL, migraciones, interfaz ni cambios de producción. Antes de programar se deben completar rangos documentados por especie/material, definir las métricas de tamaño aplicables y acordar cómo se computan cuidados y ambiente.
