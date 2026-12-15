# Granja MGR — reglas de habilitación del catálogo

**Versión:** 1.0  
**Fecha:** 2026-12-15  
**Estado:** especificación documental en rama feature; no ejecutable.

## 1. Propósito

Evitar que una especie o material se publique en vivero/mercado solo porque exista una entrada en el catálogo. La aprobación conceptual, la preparación agronómica y la habilitación comercial son estados diferentes.

## 2. Estados del material

Cada taxón/cultivar/material tendrá uno de estos estados operativos:

- **En investigación:** entrada registrada, información insuficiente para juego.
- **Documentado:** ficha inicial disponible, pero faltan validaciones para alguna operación.
- **Listo para vivero:** puede generarse el tipo de material juvenil expresamente autorizado.
- **Listo para mercado:** puede ofrecerse a jugadores con identidad, descripción y trazabilidad adecuadas.
- **Suspendido:** se bloquea nueva generación/publicación por problema de identidad, sanidad, normativa o datos.
- **Retirado:** no se ofrecen nuevas unidades; los ejemplares existentes conservan identidad e historial.

El estado comercial no reemplaza el estado taxonómico ni el estado sanitario.

## 3. Puertas de habilitación

### Puerta A — Identidad

Requisitos:
- taxón identificado al nivel necesario;
- nombre científico y alias no ambiguos;
- cultivar/selección identificado cuando se venda como tal;
- procedencia del material registrada cuando sea relevante.

Bloquea: publicación como especie/cultivar concreto, propagación varietal y operaciones dependientes de identidad.

### Puerta B — Ficha jugable mínima

Requisitos:
- forma de crecimiento;
- etapas biológicas aplicables;
- ambiente esencial;
- forma de producción;
- método de propagación admisible;
- cuidados básicos;
- condición de polinización si afecta la fructificación.

No exige completar todos los datos cuantitativos. Los datos no críticos pueden quedar pendientes, claramente señalados.

### Puerta C — Tipo de material del vivero

Cada oferta debe declarar exactamente qué se vende:
- lote de semillas;
- semilla individual, solo si la unidad de venta lo requiere;
- plantín individual;
- ejemplar juvenil establecido;
- árbol joven de edad/etapa declarada;
- material vegetativo de propagación.

No se permite una categoría genérica que oculte si el producto es semilla, plantín o planta individual.

### Puerta D — Seguridad biológica y normativa

Comprobar cuando corresponda:
- riesgos conocidos de invasividad o expansión;
- restricciones regionales de propagación/venta;
- condición sanitaria y origen del material;
- restricciones de traslado o cuarentena aplicables;
- identificación correcta de partes vegetales y madurez cuando el juego represente cosecha.

Si existe una restricción legal o sanitaria relevante no resuelta, suspender la operación afectada. No asumir que una especie es legal para todas las regiones.

### Puerta E — Trazabilidad

Toda unidad vendida debe permitir reconstruir:
- taxón y cultivar, si se conoce;
- lote/planta madre/vivero de origen;
- fecha y método de propagación;
- edad/etapa declarada;
- eventos de manejo relevantes;
- ID permanente si se trata de un ejemplar individual.

Los lotes de semillas mantienen cantidad y origen; no se inventan IDs individuales para semillas almacenadas.

### Puerta F — Reglas de producción

Antes de habilitar cosecha:
- definir qué etapa permite floración/cuaja/fruto/cosecha;
- definir si requiere polinizador, sexo compatible o soporte;
- definir criterio observable de madurez/cosecha;
- no usar un tiempo o rendimiento universal si no está validado para el material.

Si un requisito esencial para producir está desconocido, se puede vender como planta juvenil si las puertas anteriores lo permiten, pero no prometer producción ni habilitar cosecha simulada.

## 4. Reglas especiales

### 4.1 Injertos

Un ejemplar injertado debe registrar copa, patrón y filtro/interinjerto si existe. La compatibilidad se valida para la combinación y contexto regional; ausencia de evidencia no equivale a compatibilidad. No habilitar injertos no validados por defecto.

### 4.2 Dioecia y polinización

En especies dioicas, el sexo se registra como desconocido hasta confirmación. No etiquetar una planta juvenil como macho/hembra sin base. No fijar proporciones universales de polinizadores. Para materiales autocompatibles o de polinización cruzada, usar el perfil específico del cultivar cuando esté documentado.

### 4.3 Identidad incierta

Taxo y otros nombres regionales ambiguos pueden figurar como entradas de investigación, pero no pueden duplicar inventario ni comercializarse como especie determinada hasta resolver identidad.

### 4.4 Especies con riesgo invasor

Para rosa mosqueta y cualquier otra especie con riesgo invasor regional, la habilitación debe considerar ubicación de la granja y jurisdicción aplicable. Si la regla territorial no está comprobada, bloquear propagación/venta en esa región, no toda la especie mundialmente.

### 4.5 Material juvenil

La administración puede generar semillas, plantines y árboles/arbustos jóvenes en etapas permitidas. Nunca puede crear una planta que ya esté dando frutos ni ocultar historial productivo. La validación debe comprobar perfil, edad, eventos e historial, no confiar en una etiqueta editable.

## 5. Separación vivero/mercado/ejemplar

- El catálogo define material y reglas; no es inventario.
- El vivero crea una oferta de material juvenil permitido, asociada a lote u origen.
- El mercado publica una oferta con precio y propietario vendedor; el precio libre es una decisión separada de esta especificación.
- La compra de un ejemplar transfiere el mismo ID; no crea una planta duplicada.
- La compra de un lote transfiere cantidad/origen según las reglas del lote.
- La baja de una oferta no borra la ficha ni el historial de ejemplares.
- Una especie suspendida no borra ejemplares ya existentes; solo restringe nuevas operaciones según la causa.

## 6. Matriz inicial de cautela

| Material | Cautela que debe resolverse antes de habilitar operaciones específicas |
|---|---|
| Taxo | Identidad botánica exacta; evitar duplicación con curuba. |
| Rosa mosqueta | Especie exacta, invasividad y normativa local. |
| Maqui | Sexo del ejemplar y polinización compatible. |
| Mortiño | Validar procedencia y protocolo de cultivo; mantener experimental. |
| Agraz | Procedencia/ecotipo y protocolo de establecimiento. |
| Arándano | Grupo de cultivo, acidez/sustrato y polinización por cultivar. |
| Kiwi | Especie/cultivar, sexo y polinizador cuando corresponda; soporte. |
| Aguacatero | Cultivar, patrón, drenaje y tolerancia al frío regional. |
| Papaya | Tipo floral/sexo, región térmica y ciclo del material. |
| Saúcos | Separación de *S. australis* y *S. nigra*; no intercambiar perfiles. |
| Pasifloras | Especie exacta, soporte y polinización propia. |
| Cítricos | Cultivar, patrón y compatibilidad regional del injerto. |
| Peral | Copa, patrón, posible filtro y contexto regional. |
| Ciruelo | Grupo europeo/japonés, cultivar y patrón compatible. |
| Frambuesa/zarzamora | Tipo de caña, hábito y cultivar para definir poda/producción. |
| Grosellas | Especie concreta; no compartir un perfil único. |
| Murtilla/calafate | Procedencia, ecotipo y protocolo de propagación por lote. |

La matriz no declara automáticamente no habilitadas todas las especies; identifica qué dato debe estar disponible para la operación concreta.

## 7. Auditoría de cambios

Toda transición de estado operativo debe guardar:
- material afectado;
- estado anterior y nuevo;
- motivo;
- actor que autorizó;
- fecha;
- evidencia o referencia documental;
- alcance regional y operaciones habilitadas/bloqueadas.

No se debe borrar la historia de una habilitación retirada o suspendida.

## 8. Estado

Especificación documental. No crea tablas, SQL, código, inventario, ofertas, plantas, semillas, precios ni transacciones. No modifica la granja común, economía, balances, contrato MGR, Railway o producción. No se ejecutaron pruebas ni despliegues.
