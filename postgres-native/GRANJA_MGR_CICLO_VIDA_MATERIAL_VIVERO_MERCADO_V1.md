# Granja MGR — ciclo de vida del material de vivero al mercado

**Versión:** 1.0  
**Fecha:** 2026-12-15  
**Estado:** especificación funcional documental; no ejecutable.

## 1. Objetivo

Definir cómo pasa el material vegetal desde su preparación administrativa hasta el vivero, publicación, compra y transferencia, sin duplicar plantas ni perder edad, origen o trazabilidad.

## 2. Dos clases de activo

### 2.1 Lote por cantidad

Aplica a semillas y materiales que se almacenan/entregan por unidades o cantidades.

Identidad del lote:
- lot_id permanente;
- taxón/cultivar o identidad provisional permitida;
- procedencia, planta madre/proveedor y método;
- cantidad inicial, disponible, reservada, vendida/transferida, descartada;
- unidad de medida;
- eventos de ingreso, fraccionamiento, consumo, reserva, venta y descarte.

Reglas:
- la cantidad disponible nunca puede ser negativa;
- toda salida debe tener causa y evento;
- fraccionar un lote crea sublotes enlazados al lote padre y conserva la genealogía;
- no mezclar lotes de origen distinto sin crear un lote compuesto con todas las procedencias preservadas;
- la germinación consume una cantidad y crea ejemplares individuales enlazados al lote;
- el ID del lote nunca se reutiliza.

### 2.2 Ejemplar individual

Aplica a plantines, árboles, arbustos y otros materiales que ya son una planta individual.

Identidad:
- specimen_id permanente;
- perfil taxonómico y cultivar/material;
- origen enlazado a lote/planta madre/proveedor;
- edad biológica y calidad de su dato (exacta, estimada, desconocida);
- etapa biológica y condición;
- historial de eventos;
- ubicación y propietario actual.

La oferta comercial apunta al mismo specimen_id; nunca contiene una copia de la planta.

## 3. Estados del lote

- draft: aún no validado;
- available: cantidad disponible;
- reserved: parte o todo reservado;
- depleted: agotado por consumo/venta;
- discarded: descartado con motivo;
- suspended: bloqueado por sanidad, identidad o normativa.

Las cantidades disponibles, reservadas, vendidas, consumidas y descartadas deben reconciliar con la cantidad ingresada, respetando la unidad y conversiones permitidas.

## 4. Estados del ejemplar

- nursery_propagation: en propagación;
- nursery_establishing: en establecimiento;
- nursery_ready: establecido y disponible en vivero;
- reserved: reservado para una operación;
- listed: publicado en mercado;
- owned: propiedad de un jugador;
- suspended: bloqueado temporalmente;
- retired: retirado, muerto o descartado con motivo.

La transferencia se registra como evento y se actualiza el propietario actual. El historial conserva todos los titulares anteriores.

## 5. Estados de la oferta

La oferta de mercado es un objeto separado del lote/ejemplar.

- draft: preparación privada;
- published: visible y comprable;
- reserved: compra en curso, con vencimiento definido;
- sold: operación completada;
- withdrawn: retirada por el vendedor;
- expired: vencida;
- blocked: bloqueada por validación o moderación.

Una oferta no crea ni destruye el material. Retirar o vencer una oferta devuelve el ejemplar/lote a disponible, salvo que exista otra restricción.

## 6. Flujo de publicación

1. El vendedor elige un lote o ejemplar de su inventario.
2. El servidor valida propiedad, estado y cantidad disponible.
3. Valida habilitación del material para mercado.
4. Comprueba trazabilidad, edad/etapa, identidad y restricciones regionales.
5. El vendedor fija el precio y moneda/unidad de cobro conforme a las reglas económicas que se definan por separado.
6. Se muestra la ficha al comprador con especie, cultivar si se conoce, tipo de material, edad/etapa, origen y datos pendientes.
7. La oferta se publica sin alterar la identidad del activo.
8. Si se retira o vence, el activo vuelve a disponible si sigue siendo válido.

El precio es libre según la decisión del proyecto; este documento no fija comisiones, impuestos, límites ni destino de ingresos.

## 7. Flujo de compra y transferencia

1. El comprador solicita adquirir la oferta.
2. El servidor bloquea/reserva la oferta y el activo para impedir compras simultáneas.
3. Comprueba que el vendedor siga siendo titular y que el activo siga disponible.
4. Valida el precio y la operación económica usando el sistema autorizado correspondiente; este diseño no modifica ni implementa ese sistema.
5. Si la operación económica se confirma, transfiere titularidad y registra evento.
6. Si falla o expira, libera la reserva sin transferir titularidad ni alterar el activo.
7. La oferta pasa a sold y deja de ser comprable.

Para ejemplares individuales, el comprador recibe el mismo specimen_id. Para lotes, se transfiere la cantidad comprada mediante movimiento de inventario; si se fracciona, el sublote conserva vínculo al lote original.

## 8. Invariantes de integridad

- Un ejemplar individual tiene exactamente un propietario actual, salvo estados explícitos de custodia/administración.
- Un ejemplar no puede estar listado en dos ofertas activas al mismo tiempo.
- Una cantidad no puede venderse/reservarse dos veces.
- Un ejemplar vendido no puede seguir apareciendo como disponible del vendedor.
- Un ejemplar no se duplica al publicar, comprar, retirar o transferir.
- El ID, edad biológica, origen, taxón/cultivar e historial se conservan.
- La venta no rejuvenece ni cambia la etapa biológica.
- El cambio de ubicación no modifica propietario; el cambio de propietario no cambia ubicación automáticamente.
- Toda operación tiene clave de idempotencia para evitar duplicados por reintentos.
- La actualización de oferta, inventario, propiedad y operación económica debe ser consistente; si no puede completarse, no se declara venta exitosa.

## 9. Reservas y concurrencia

Las reservas deben tener identificador y fecha de expiración, impedir compras simultáneas, liberar el activo al expirar o fallar, no mover dinero ni titularidad por sí solas y registrar el resultado.

La confirmación de compra debe ejecutarse como una operación atómica o un flujo transaccional recuperable. Nunca dejar el activo vendido sin cambio de propietario, ni cobrar sin entregar el activo. Los detalles técnicos de pagos se especificarán en el diseño económico separado.

## 10. Trasplante, traslado y venta

- El trasplante cambia ubicación y registra fecha/motivo; no cambia ID, edad ni dueño.
- El traslado entre superficies conserva identidad e historial.
- La venta cambia propietario, no crea un ejemplar nuevo.
- La entrega puede actualizar ubicación si el comprador elige destino, como evento separado.
- Una planta retirada o muerta no se reactiva mediante una nueva oferta; cualquier recuperación excepcional exige regla biológica y evento auditable.

## 11. Auditoría y soporte

Registrar eventos para creación/ingreso de lote, consumo por germinación, fraccionamiento, creación de ejemplar, cambio de etapa/condición, reserva/publicación/retiro/vencimiento, compra confirmada o fallida, transferencia de propietario, cambio de ubicación, suspensión, descarte, baja y corrección administrativa.

Cada evento debe permitir reconstruir quién hizo qué, cuándo, sobre qué activo, qué cambió y por qué. No se sobrescriben eventos históricos.

## 12. Estado

Diseño conceptual en rama feature. No implementa mercado ni pagos, no crea SQL/tablas/inventarios/ofertas, no mueve saldos MGR, no cambia economía, contrato, Railway ni producción. No se ejecutaron pruebas ni despliegues.
