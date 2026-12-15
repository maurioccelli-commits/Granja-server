# Granja MGR — catálogo maestro taxonómico inicial

**Versión:** 1.0  
**Fecha:** 2026-12-15  
**Estado:** catálogo conceptual/documental en rama feature. No es seed SQL ni catálogo ejecutable.

## 1. Objetivo

Organizar el catálogo para que la interfaz sea sencilla, pero los datos biológicos sean precisos. La navegación comercial puede agrupar nombres familiares; internamente cada taxón, variedad y ejemplar mantiene su identidad propia.

## 2. Jerarquía obligatoria

1. **Grupo de navegación:** categoría visible, por ejemplo Árboles frutales, Pequeños frutos, Pasifloras o Grosellas. No es una identidad biológica.
2. **Taxón:** especie o entidad botánica confirmada. Tiene una ficha biológica propia.
3. **Subtaxón/material botánico:** subespecie, variedad botánica, ecotipo o población, cuando sea relevante y esté identificado.
4. **Cultivar/selección/clon:** material hortícola concreto con características propias.
5. **Lote de propagación:** conjunto de semillas o material vegetativo de origen conocido. Es una unidad de inventario por cantidad, no un ejemplar individual.
6. **Ejemplar:** planta individual con ID permanente, edad, origen e historial.

Un nombre común, traducción, sinónimo o alias regional no crea una nueva especie ni una segunda existencia del mismo material. Si un nombre popular puede representar varios taxones, queda como entrada provisional hasta identificarlo.

## 3. Estados de identidad

- **Confirmado:** identidad botánica suficientemente determinada para operar con su ficha.
- **Provisional:** hay una hipótesis taxonómica razonable, pero falta identificar especie/cultivar/procedencia.
- **No resuelto:** el nombre puede representar más de un taxón y no permite asignar cuidados definitivos.

Los estados se aplican al registro de catálogo, no al estado sanitario de la planta. Las operaciones que dependan de identidad precisa (propagación varietal, compatibilidad de injerto, polinización dirigida o comercialización con nombre varietal) se bloquean si la identidad necesaria no está confirmada.

## 4. Catálogo inicial aprobado

### 4.1 Árboles y frutales leñosos

| Clave estable propuesta | Nombre de catálogo | Identidad inicial | Estado | Nota |
|---|---|---|---|---|
| granado | Granado | *Punica granatum* | Confirmado a nivel de especie | Cultivar pendiente por ejemplar/lote. |
| higuera | Higuera | *Ficus carica* | Confirmado a nivel de especie | Diferenciar grupos/cultivares y producción de brevas/higos. |
| aguacatero | Aguacatero / palto | *Persea americana* | Confirmado a nivel de especie | Copa y patrón son componentes separados cuando haya injerto. |
| papaya | Papaya | *Carica papaya* | Confirmado a nivel de especie | Tipo floral/sexo del ejemplar no se presume. |
| naranjo | Naranjo | *Citrus* spp. | Provisional hasta especie/cultivar | No tratar todos los cítricos como una sola especie ni asumir patrón universal. |
| limonero | Limonero | *Citrus* spp. | Provisional hasta especie/cultivar | Registrar cultivar, patrón y región. |
| peral | Peral | *Pyrus* spp. | Provisional hasta especie/cultivar | Copa, patrón y filtro/interinjerto separados. |
| ciruelo | Ciruelo | *Prunus* spp. | Provisional hasta grupo/cultivar | Separar europeo, japonés e híbridos. |
| kiwi | Kiwi | *Actinidia* spp. | Provisional hasta especie/cultivar | Registrar sexo, cultivar, polinizador y soporte cuando corresponda. |

Los nombres de género se mantienen provisionales hasta que el material concreto del catálogo se asigne a especie y cultivar. No se inventan cultivares ni combinaciones de injerto.

### 4.2 Pequeños frutos y arbustos

| Clave estable propuesta | Nombre de catálogo | Identidad inicial | Estado | Nota |
|---|---|---|---|---|
| frambuesa | Frambuesa | *Rubus idaeus* y materiales relacionados | Provisional por material | Distinguir primocane/floricane y cultivar. |
| zarzamora | Zarzamora | *Rubus* spp. | Provisional hasta especie/cultivar | Hábito, espinas y remontancia dependen del material. |
| arandano | Arándano | *Vaccinium* spp. | Provisional hasta grupo/especie | Separar highbush, southern highbush, rabbiteye y lowbush. |
| grosella-negra | Grosella negra | *Ribes nigrum* | Confirmado a nivel de especie | Perfil propio. |
| grosella-roja | Grosella roja | *Ribes rubrum* y cultivares afines | Confirmado a nivel de grupo | Confirmar material concreto. |
| grosella-espinosa | Grosella espinosa | *Ribes uva-crispa* y materiales afines | Confirmado a nivel de grupo | Confirmar material concreto; registrar espinas. |
| uchuva | Uchuva / uvilla / aguaymanto | *Physalis peruviana* | Confirmado a nivel de especie | Alias regionales unificados. |
| agraz | Agraz | *Vaccinium meridionale* | Confirmado a nivel de especie | Mantener procedencia/ecotipo. |
| mortino | Mortiño andino | *Vaccinium floribundum* | Confirmado a nivel de especie | Cultivo comercial experimental; no extrapolar arándano. |
| murtilla | Murtilla / murta | *Ugni molinae* | Confirmado a nivel de especie | Distinguir ecotipos y selecciones INIA. |
| maqui | Maqui | *Aristotelia chilensis* | Confirmado a nivel de especie | Dioico; sexo individual solo si está confirmado. |
| calafate | Calafate | *Berberis microphylla* | Confirmado a nivel de especie | Registrar procedencia y protocolo por lote. |
| rosa-mosqueta | Rosa mosqueta | *Rosa rubiginosa*, *R. canina* y otras identificadas | Provisional por especie | No mezclar especies; revisar riesgo/normativa regional. |
| sauco-austral | Saúco austral | *Sambucus australis* | Confirmado a nivel de especie | Perfil independiente. |
| sauco-negro | Saúco negro | *Sambucus nigra* | Confirmado a nivel de especie | Perfil independiente; no fusionar con saúco austral. |
| curuba | Curuba | *Passiflora tripartita* var. *mollissima* | Confirmado como referencia inicial | Trepadora; soporte y polinización propios. |
| taxo | Taxo | *Passiflora* spp. por identificar | No resuelto | No crear identidad duplicada con curuba sin identificación. |
| lulo | Lulo / naranjilla | *Solanum quitoense* | Confirmado a nivel de especie | Alias unificados; registrar material con/sin espinas. |
| granadilla | Granadilla | *Passiflora ligularis* | Confirmado a nivel de especie | Trepadora; no heredar automáticamente parámetros de maracuyá. |

### 4.3 Grupos que no deben duplicarse

- **Uchuva, uvilla y aguaymanto:** nombres regionales para el mismo registro taxonómico *Physalis peruviana*.
- **Murtilla y murta:** alias del mismo taxón *Ugni molinae*; las selecciones/cultivares sí son registros diferenciados bajo ese taxón.
- **Lulo y naranjilla:** alias regionales de *Solanum quitoense* en el contexto del catálogo; registrar material concreto.
- **Grosellas:** un grupo visual, tres perfiles taxonómicos separados.
- **Saúcos:** grupo visual, al menos dos especies distintas en el catálogo aprobado.
- **Taxo y curuba:** no fusionar ni duplicar hasta identificar el taxón del material vendido.
- **Rosa mosqueta:** nombre de grupo; no equivale a una sola especie.

### 4.4 Exclusiones y límites

- Mango y frutilla permanecen en la granja común; no se incorporan como novedades exclusivas MGR.
- No incorporar por defecto *Sambucus canadensis*; se conserva solo como referencia comparativa en la documentación.
- No crear especies adicionales a partir de sinónimos, nombres comerciales o variantes ortográficas.
- El catálogo aprobado no implica que cada material ya esté disponible en vivero o mercado.

## 5. Claves estables

Las claves propuestas son identificadores legibles para documentación e integración. No sustituyen IDs internos generados para registros reales. Una vez adoptada una clave, no debe cambiar por modificación del nombre común, traducción o corrección ortográfica. Si una identificación se divide o corrige taxonómicamente, se conserva el registro anterior como alias/redirect auditable y se crea la identidad nueva sin reescribir la historia de ejemplares existentes.

## 6. Relación con vivero, mercado y ejemplares

- El catálogo define qué material biológico existe y qué operaciones son válidas; no crea stock.
- El vivero genera lotes de semillas o ejemplares juveniles de edad/etapa permitida, siempre asociados a un perfil y origen. No puede crear plantas productivas ni frutos presentes.
- Un lote de semillas se maneja como cantidad; no recibe ID de ejemplar por cada semilla almacenada.
- Al germinar o ingresar un plantín individual, se crea un ejemplar con ID permanente y origen enlazado al lote/planta madre/vivero.
- La venta transfiere la titularidad del mismo ejemplar; no crea una copia ni reinicia edad, origen o historial.
- Los árboles y plantas no se tokenizan on-chain en esta fase. La trazabilidad es un registro interno auditable.
- El catálogo no define precios, comisiones, stock, saldos ni emisión MGR.

## 7. Secuencia de implementación recomendada

1. Aprobar taxones y claves del catálogo conceptual.
2. Completar perfiles biológicos mínimos de los materiales que se habilitarán primero.
3. Diseñar validaciones de identidad, propagación, polinización e injerto.
4. Definir estructura de lotes de propagación y ejemplares individuales.
5. Diseñar vivero administrativo y mercado sobre esas entidades, sin permitir bypass de reglas.
6. Recién después preparar esquema SQL/migraciones aisladas de Granja MGR y pruebas en rama de desarrollo.

## 8. Estado

Este archivo es documentación y propuesta de catálogo. No crea registros en DB, seeds SQL, inventarios, plantas, semillas, precios ni transacciones. No altera la granja común, jugadores, saldos, economía, contrato MGR, Railway ni producción. No se ejecutaron pruebas ni despliegues.
