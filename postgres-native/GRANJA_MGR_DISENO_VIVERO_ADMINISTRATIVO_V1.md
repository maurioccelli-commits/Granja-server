# Granja MGR — diseño del vivero administrativo

**Versión:** 1.0  
**Fecha:** 2026-12-15  
**Estado:** especificación funcional en rama feature. No es código ni autorización de ejecución.

## 1. Objetivo y límites

El vivero administrativo permite preparar material vegetal juvenil para incorporarlo al mercado de jugadores. Debe ser sencillo para el administrador y estricto en las validaciones biológicas y de trazabilidad.

El vivero no es una herramienta para crear plantas productivas, inventar edades, duplicar ejemplares ni generar MGR. No modifica el sistema agrícola común.

## 2. Tipos de material que puede generar

### A. Lote de semillas

Representa una cantidad de semillas con identidad y procedencia compartidas.

Campos mínimos:
- especie/taxón y cultivar, si se conoce;
- cantidad y unidad;
- origen/procedencia y planta madre si corresponde;
- fecha de obtención/ingreso;
- método de obtención y tratamiento, si está documentado;
- estado del lote: disponible, reservado, agotado, descartado;
- viabilidad o fecha de vencimiento solo si hay datos fiables.

Las semillas almacenadas no reciben IDs de ejemplar individual. La germinación consume una unidad del lote y crea un nuevo ejemplar con identidad propia, enlazado al lote de origen.

### B. Plantín

Ejemplar individual ya germinado, en etapa de plántula/establecimiento.

Campos mínimos:
- taxón/cultivar y perfil biológico;
- ID permanente del ejemplar;
- edad biológica conocida o intervalo/etapa si la edad exacta no está respaldada;
- origen del lote o planta madre;
- fecha de germinación si se conoce;
- estado sanitario y condición;
- contenedor/tamaño solo cuando ese dato forme parte de la oferta.

### C. Árbol o arbusto juvenil

Ejemplar individual de edad/etapa juvenil declarada.

El administrador puede elegir entre etapas juveniles admitidas por el perfil de especie, por ejemplo:
- recién establecido;
- juvenil temprano;
- juvenil avanzado;
- preadulto/no productivo.

Estas etiquetas son categorías de presentación, no sustitutos de edad biológica. El ejemplar conserva su edad real conocida, método de cálculo y fecha de referencia. Si la edad exacta no se conoce, se registra como desconocida o estimada, nunca como exacta.

### D. Material vegetativo de propagación

Estacas, acodos, hijuelos, rizomas, puntas enraizadas u otros materiales permitidos por la especie.

Se registra método, material madre, fecha, lote y estado de enraizamiento/establecimiento. No se presenta como planta establecida hasta que cumpla la etapa definida por su perfil.

## 3. Flujo administrativo

1. Seleccionar una especie/material del catálogo.
2. El sistema muestra solo los tipos de material admitidos por su perfil y estado de habilitación.
3. Seleccionar tipo de material y cantidad.
4. Completar origen: lote, planta madre, proveedor o procedencia documentada.
5. Elegir etapa/edad inicial dentro de los límites permitidos.
6. El sistema calcula las validaciones aplicables: identidad, etapa, método de propagación, sanidad, soporte, polinización y restricciones regionales.
7. Mostrar resumen previo: qué se creará, cuántas unidades, qué edad/etapa se asignará, origen, datos desconocidos y advertencias.
8. Confirmar la operación con actor administrativo y motivo.
9. Registrar evento inmutable de creación y actualizar el lote/stock correspondiente.
10. La publicación en mercado es un paso separado y no automático.

No se permite que una edición posterior cambie el origen, edad histórica o etapa de nacimiento sin dejar corrección auditada.

## 4. Reglas contra la creación de plantas productivas

La validación debe ser de servidor y no depender de campos ocultos o etiquetas del formulario.

Antes de crear o publicar un ejemplar:
- comprobar que el tipo de material y etapa estén permitidos por el perfil;
- comprobar edad biológica y cronología de eventos;
- comprobar que no existan eventos de floración, cuaja, fructificación o cosecha;
- comprobar que el estado productivo sea no productivo;
- comprobar coherencia entre etapa, edad y especie;
- comprobar que no se está copiando un ejemplar existente;
- comprobar que el origen y actor estén registrados.

Si la especie puede fructificar a una edad variable o el historial está incompleto, el sistema debe bloquear la categoría de edad/etapa que no pueda demostrar como juvenil. No basta con que el administrador marque “no productiva”.

Un árbol creado como juvenil no puede aparecer con frutos, flores, cosechas previas ni historial productivo oculto. Si se desconoce su historial, no puede venderse como ejemplar juvenil de edad certificada.

## 5. Edades y etapas

- Las edades deben derivarse de fechas de origen verificables y del calendario agrícola de juego definido por el motor.
- Distinguir edad cronológica registrada de etapa biológica.
- No todas las especies avanzan a la misma velocidad; la ficha de especie define transiciones válidas.
- El administrador puede seleccionar una etapa inicial permitida, pero no forzar una transición biológica imposible.
- Para material generado de forma administrativa, registrar explícitamente que es material de vivero y el evento que lo originó.
- La edad no se reinicia al vender, trasplantar, cambiar de dueño o cambiar de parcela.

## 6. Identidad, duplicados y trazabilidad

- Cada ejemplar individual recibe un ID permanente único.
- Lotes de semillas y lotes de material vegetativo reciben ID de lote y control de cantidad.
- La creación en lote genera IDs individuales solo para los ejemplares efectivamente creados.
- Una repetición de solicitud por error de red no debe duplicar stock ni ejemplares: la operación requiere clave de idempotencia.
- Toda creación queda ligada al administrador, fecha, motivo, perfil biológico, origen y parámetros aplicados.
- La corrección de un error no elimina el evento original; crea un evento correctivo auditable.
- La baja de un material no libera ni reutiliza su ID.

## 7. Preparación para venta

La publicación es independiente de la creación. Antes de publicar:
- comprobar estado “listo para mercado” del material;
- comprobar identidad y descripción correctas;
- comprobar edad/etapa declarada y trazabilidad;
- comprobar sanidad y restricciones regionales;
- definir si la oferta es por lote/cantidad o por ejemplar individual;
- mostrar claramente datos confirmados y pendientes.

No se publica automáticamente todo lo que se crea. El administrador puede mantener material en vivero, reservarlo o descartarlo con evento registrado.

## 8. Permisos y auditoría

- Solo roles administrativos autorizados pueden crear material.
- La autorización se verifica en servidor en cada operación.
- Las acciones sensibles requieren motivo y quedan registradas.
- Crear material, editar descripción, cambiar estado de habilitación y publicar oferta son permisos/acciones separados.
- Ninguna acción del vivero permite editar balances, saldos MGR, contratos, tesorería ni parámetros de conversión.
- Las operaciones administrativas no deben tener una ruta alternativa que evite las mismas validaciones.

## 9. Estados de material

Estados sugeridos:
- borrador;
- en propagación;
- establecido;
- disponible en vivero;
- reservado;
- publicado;
- vendido/transferido;
- agotado;
- descartado;
- suspendido.

Los estados se aplican al lote o ejemplar según corresponda. “Vendido” en un ejemplar significa que cambió el propietario; no significa que se creó otro ejemplar.

## 10. Errores y bloqueos esperados

El sistema debe rechazar, con mensaje claro:
- especie o cultivar no habilitado para ese material;
- edad incompatible con la etapa;
- etapa productiva o historial de producción;
- origen ausente cuando es obligatorio;
- lote sin unidades suficientes;
- material madre no identificado cuando la propagación lo requiere;
- identidad ambigua para la operación solicitada;
- restricción regional o sanitaria pendiente;
- duplicación por reintento;
- usuario sin permiso.

El error no debe consumir semillas, modificar stock ni dejar ejemplares parciales. La creación y el descuento del lote deben ser atómicos.

## 11. Interfaz mínima sugerida

Pantallas:
1. Catálogo habilitado.
2. Tipo de material.
3. Datos de origen y edad/etapa.
4. Revisión y validaciones.
5. Confirmación.
6. Historial de operaciones.
7. Inventario del vivero.
8. Publicación separada al mercado.

El formulario debe ocultar opciones que no aplican a la especie y explicar por qué una operación está bloqueada. No mostrar campos agronómicos complejos si no afectan esa acción.

## 12. Fuera de alcance

No incluye todavía:
- SQL, migraciones o tablas;
- creación real de inventario;
- cálculo automático de precios;
- comisiones o impuestos;
- pagos o transferencias MGR;
- tokenización/NFT on-chain;
- integración con producción o la granja común;
- automatización de compras/ventas.

## 13. Estado

Diseño funcional documental en rama feature. No se ha implementado ni probado en aplicación. No crea datos ni inventarios, no modifica SQL/DB, economía, saldos, contrato MGR, Railway o producción.
