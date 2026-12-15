# Granja MGR — esquema común de ficha biológica

**Versión:** 1.0  
**Fecha:** 2026-12-15  
**Estado:** diseño documental; no es esquema SQL ni autorización de implementación.

## 1. Objetivo

Definir una estructura común para describir cualquier especie de Granja MGR sin obligar a que todas se comporten igual. La ficha común organiza la información; el perfil de cada especie determina qué campos aplican y qué reglas biológicas deben respetarse.

Se separan tres conceptos:

1. **Perfil biológico:** datos relativamente estables de especie, subespecie, cultivar o selección.
2. **Ejemplar individual:** estado actual de una planta concreta, con identidad permanente.
3. **Historial de eventos:** hechos ocurridos durante su vida, en orden cronológico.

## 2. Perfil biológico (catálogo)

| Campo | Uso |
|---|---|
| taxon_id | Identificador interno del taxón confirmado. |
| scientific_name | Nombre científico aceptado o nombre provisional explícitamente marcado. |
| common_names | Alias regionales; no generan identidades nuevas. |
| taxonomic_status | confirmed, provisional o unresolved. |
| cultivar_id | Cultivar/selección/clon, opcional hasta identificarlo. |
| growth_form | Árbol, arbusto, caña, herbácea, trepadora u otra forma documentada. |
| environment_profile | Requisitos cualitativos relevantes: clima, frío/calor, agua, drenaje, luz y suelo. |
| life_stages | Etapas que realmente aplican a esa especie. |
| production_profile | Cómo y sobre qué estructura produce; temporada y condiciones pendientes si no están validadas. |
| pollination_profile | No requerida, autocompatible, cruzada/favorecida, dioica, dependiente de combinación o desconocida. |
| propagation_methods | Métodos admitidos y condiciones para conservar identidad varietal. |
| care_profile | Cuidados esenciales y eventos de manejo que tienen efecto jugable. |
| regional_scope | Región/ambiente donde la información está respaldada. |
| evidence_status | Nivel de respaldo y datos pendientes. |

Los campos que no aplican se marcan como not_applicable; los que se desconocen como unknown. No convertir desconocido en cero, falso o valor por defecto.

## 3. Estado del ejemplar individual

Cada planta individual mantiene como mínimo:

- specimen_id: ID interno permanente e inmutable.
- taxon_id y, si se conoce, cultivar_id.
- origin_type: semilla, plantín, vivero, propagación vegetativa u otro origen válido.
- origin_reference: lote, planta madre, vivero o referencia de procedencia cuando corresponda.
- biological_age: edad biológica acumulada; no se reinicia al vender o trasplantar.
- life_stage: etapa actual según perfil de especie.
- general_condition: saludable, estresada, dañada o en recuperación.
- environment_state: solo los factores relevantes para esa especie y superficie.
- productive_state: no productiva, floración, cuaja, fruto en desarrollo, cosechable, reposo u otro estado definido por el perfil.
- current_location: módulo/superficie y posición.
- ownership_reference: propietario actual, separado de identidad biológica.
- created_at y updated_at: control técnico de registro, no edad biológica.

La edad, el origen, el ID y el historial no pueden editarse para simular un ejemplar más joven o de otra procedencia. Las correcciones excepcionales deben dejar evento auditable.

## 4. Historial de eventos

Registrar solo eventos relevantes, sin convertir cada actualización de reloj en una entrada. Tipos iniciales:

- germinación/alta de ejemplar;
- cambio de etapa;
- trasplante o cambio de superficie;
- poda o conducción;
- riego/cuidados relevantes;
- floración, cuaja y cosecha;
- daño, estrés y recuperación;
- injerto, con patrón, copa y filtro separados cuando existan;
- propagación, con planta madre/lote y método;
- venta, transferencia o cambio de propietario;
- baja o muerte, con causa si se conoce.

Cada evento contiene: ID, ejemplar, tipo, fecha/hora del juego, datos del evento, origen de la acción y actor responsable. Los eventos anteriores no se sobrescriben al cambiar el estado actual.

## 5. Reglas de validación

1. Un perfil unresolved no puede habilitar operaciones que dependan de identidad taxonómica precisa.
2. Una combinación de injerto no documentada no se marca como compatible por defecto.
3. Un requisito crítico desconocido bloquea la operación dependiente; un dato secundario puede permanecer visible como pendiente.
4. La ficha de cultivar puede especializar la ficha de especie, pero no contradecirla sin una excepción respaldada.
5. El perfil regional se aplica solo en su ámbito; no extrapolar parámetros a otra región sin validación.
6. Los alias se resuelven al mismo taxon_id cuando representan la misma especie.
7. Un lote de semillas representa cantidad y procedencia; cada ejemplar nace con specimen_id al germinar o ingresar como plantín individual.
8. Venta, trasplante o cambio de superficie conserva ID, edad biológica, origen e historial.
9. Un ejemplar no se vuelve productivo solo porque una etiqueta administrativa lo declare; el estado debe ser coherente con especie, edad, eventos y perfil.
10. La creación administrativa de material juvenil no puede crear ejemplares ya productivos ni omitir trazabilidad.

## 6. Límites de la primera versión

No incluir todavía:
- simulación química/fisiológica completa;
- cálculo exhaustivo de fertilización;
- modelo detallado de plagas y patógenos;
- meteorología horaria;
- predicción exacta de rendimiento;
- blockchain/NFT o acuñación;
- generación automática de MGR por crecimiento o cosecha.

El motor inicial utiliza etapas, condición general, ambiente resumido, estado productivo y eventos relevantes. Cada especie activa solo las variables que realmente cambian decisiones o resultados.

## 7. Relación con el catálogo

- Árboles frutales: GRANJA_MGR_ADDENDUM_ARBOLES_FRUTALES_V1.md.
- Pequeños frutos: GRANJA_MGR_FICHAS_PEQUENOS_FRUTOS_V1.md.
- Decisiones generales: GRANJA_MGR_DECISIONES_MAESTRAS.md.

## 8. Estado

Documento de arquitectura conceptual en rama feature. No crea ni modifica tablas, SQL, código, datos de jugadores, inventarios, saldos, economía, contrato MGR, Railway ni producción. No se ejecutaron pruebas ni despliegues.
