# Herramientas, insumos e inventario agrícola

**Fecha:** 2026-12-16  
**Estado:** propuesta de modelo; cantidades y reglas de consumo pendientes de aprobación.  
**Ámbito:** primera versión del ciclo de frambuesa Heritage.

## 1. Objetivo

Definir cómo registrar herramientas reutilizables, insumos consumibles, cosechas y almacenamiento sin mezclar sus naturalezas contables. El servidor debe poder explicar qué recurso se recibió, dónde está, qué acción lo consumió y qué saldo/capacidad queda.

## 2. Tipos de recurso

### Herramientas reutilizables

Ejemplos del paquete inicial conversado:
- tijera de cosecha;
- regadera;
- azada;
- pala.

Una herramienta es un activo individual del inventario de herramientas, no una cantidad fungible de insumo. Debe tener identificador interno, tipo, condición/durabilidad, origen, estado operativo y registro de movimientos/uso.

La tijera tiene como referencia conversada 8 usos, vinculados a ocho cosechas de un año productivo de referencia; no significa ocho usos inmediatos al plantar. El desgaste exacto de regadera, azada y pala está pendiente. No inventar durabilidad, reparación ni reemplazo.

### Insumos consumibles

Ejemplos: agua y fertilizante. Se registran como cantidades con unidad definida (litros, gramos, kilogramos o dosis normalizadas según corresponda). Cada consumo se asocia a una acción agrícola concreta y queda auditado.

Se mencionaron 100 L de agua y una dosis de fertilizante como posibilidades, pero no son cantidades aprobadas. No acreditarlas como kit definitivo ni establecer consumos por riego/fertilización hasta cerrar el balance.

### Inventario de cosecha

La fruta cosechada es un bien físico fungible, separado de semillas, herramientas e insumos. Se registra por lotes con cultivo, fecha/hora, cantidad, unidad, calidad/estado cuando corresponda y ubicación de custodia.

## 3. Origen y restricciones de activos iniciales

Todo recurso entregado gratuitamente como parte del paquete inicial debe conservar el origen `starter_grant` y la concesión que lo generó.

Las herramientas y activos marcados como regalo:
- no se venden;
- no se transfieren;
- no se convierten a MGR;
- no se contabilizan como ingresos;
- no pueden cambiar de origen por una operación ordinaria del jugador.

La restricción debe comprobarse en el servidor, no solo ocultando botones en la interfaz. El registro de concesión y los movimientos posteriores deben permitir auditar su procedencia.

## 4. Modelo conceptual

Entidades propuestas:

- **ToolInstance:** herramienta reutilizable individual.
- **ConsumableBalance:** saldo de un insumo por granja, ubicación y unidad.
- **InventoryLot:** lote de un bien cosechado o semilla.
- **StorageLocation:** ubicación de almacenamiento y su capacidad.
- **InventoryMovement:** evento inmutable de entrada, consumo, cosecha, salida, merma o traslado.
- **StarterGrant:** concesión inicial idempotente, versionada y con origen.
- **AgriculturalAction:** acción que consume herramienta/insumo y produce un resultado verificable.

Los saldos y capacidades disponibles se derivan de movimientos confirmados o se mantienen como proyecciones reconciliables. No modificar saldos sin movimiento auditable.

## 5. Consumo de herramientas e insumos

Cada acción debe declarar sus requisitos antes de ejecutarse:

1. Validar que el jugador tiene acceso a la parcela y que la acción está permitida.
2. Comprobar disponibilidad y estado de las herramientas requeridas.
3. Comprobar cantidades de insumos, si los requiere.
4. Validar idempotencia de la solicitud.
5. Aplicar el efecto agrícola y registrar consumos/movimientos en una transacción.
6. Devolver el estado actualizado al cliente.

Si falla una condición, no se consume parcialmente ningún recurso. Una solicitud repetida con la misma clave idempotente no vuelve a desgastar la herramienta ni consumir insumos.

No se desgastan herramientas por el mero paso del tiempo, salvo que una regla futura aprobada lo establezca. La herramienta se consume/desgasta por una acción concreta y registrada.

## 6. Cosecha y creación de lotes

Una cosecha real genera un lote físico en el inventario. El lote debe tener como mínimo:

- identificador único;
- granja propietaria;
- parcela y cohorte de origen;
- evento de cosecha de origen;
- cultivar;
- instante de cosecha UTC;
- cantidad y unidad;
- versión de reglas de producción;
- ubicación inicial;
- estado de frescura, cuando el modelo de deterioro esté aprobado.

La creación del lote y el movimiento de entrada al almacén deben formar parte de la misma transacción que liquida el evento de cosecha. No crear un lote por reintento.

Las demostraciones del tutorial utilizan datos simulados separados y no crean lotes reales.

## 7. Almacenamiento y capacidad

Cada ubicación de almacenamiento tiene una capacidad expresada en una unidad compatible con el contenido. La capacidad se valida al ingresar o trasladar lotes. Una operación que exceda el espacio disponible debe rechazarse completamente o dividirse solo mediante una regla explícita; nunca debe perder producto silenciosamente.

Se han mencionado capacidades tentativas de 100, 250, 500, 1.000 y 2.000 kg. Son opciones de diseño, no niveles ni precios aprobados. La capacidad inicial definitiva sigue pendiente.

La fruta almacenada no se suma automáticamente a la oferta del mercado. Solo entra en el cálculo de oferta cuando se ofrece/vende según las reglas de mercado vigentes.

## 8. Frescura, calidad y mermas

El deterioro debe ser gradual, determinista y trazable, no una eliminación arbitraria. Sin embargo, no se activa deterioro automático hasta aprobar:
- vida útil por cultivo;
- curva o intervalos de pérdida de calidad/cantidad;
- condiciones y efectos del tipo de almacenamiento, si las hubiera;
- momento y frecuencia de evaluación;
- tratamiento de ventas parciales y lotes mezclados.

Mientras esos parámetros estén pendientes, el modelo puede conservar fecha de cosecha y lote, pero no debe destruir inventario ni aplicar porcentajes de merma inventados.

## 9. Reglas de consistencia

- Semillas, frutos, herramientas e insumos tienen tipos y unidades diferentes.
- No se permite saldo negativo ni capacidad negativa.
- Cada movimiento referencia su causa y actor.
- Las acciones con efectos múltiples son transaccionales.
- Las claves idempotentes impiden duplicar consumos o cosechas.
- Las concesiones iniciales son únicas por jugador y versión del paquete.
- Un activo regalo conserva sus restricciones durante toda su vida.
- Los cambios de unidad requieren conversión explícita y validada; no sumar litros con kilogramos.
- El frontend nunca decide consumos, durabilidad, cantidades cosechadas ni capacidad libre.

## 10. Pendientes de aprobación/calibración

1. Cantidad inicial definitiva de agua.
2. Cantidad, tipo y dosis de fertilizante.
3. Consumo por riego y reglas de reposición.
4. Requisitos de herramienta para preparar, plantar, regar y cosechar.
5. Durabilidad final de cada herramienta, excepto la referencia conversada de 8 usos de tijera que también debe confirmarse en el balance final.
6. Capacidad y niveles definitivos de almacén.
7. Vida útil, frescura y deterioro por cultivo.
8. Política de almacenamiento cuando la cosecha supera la capacidad libre.
9. Si se permite comprar, reparar, reemplazar o mejorar herramientas en la primera versión.

## 11. Criterios de aceptación para pruebas futuras

- Repetir una acción no duplica consumo ni desgaste.
- Una acción fallida no deja consumos parciales.
- El servidor rechaza consumir un recurso inexistente o insuficiente.
- Una herramienta regalo no puede venderse, transferirse ni convertirse a MGR, incluso mediante llamadas directas a la API.
- Cada cosecha real genera un solo lote y un movimiento de entrada.
- El almacenamiento nunca supera la capacidad configurada.
- El tutorial no altera inventario, herramientas ni lotes reales.
- Cada movimiento puede rastrearse hasta la acción o concesión que lo originó.
