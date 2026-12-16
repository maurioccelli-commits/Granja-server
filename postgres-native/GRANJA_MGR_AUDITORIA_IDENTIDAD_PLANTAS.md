> **Aviso de vigencia — 2026-12-16:** este archivo se conserva como documento histórico de origen. Para el juego agrícola independiente MGR, la guía normativa y las decisiones posteriores están en [docs/granja-mgr/README.md](../docs/granja-mgr/README.md), especialmente [DECISIONES_VIGENTES.md](../docs/granja-mgr/DECISIONES_VIGENTES.md) y [HISTORIAL_Y_RECONCILIACION.md](../docs/granja-mgr/HISTORIAL_Y_RECONCILIACION.md). Si el contenido histórico contradice esa guía, prevalece la guía nueva. No interpretar este documento por separado como autorización para implementar sus decisiones antiguas. El historial se preserva deliberadamente.

---

# Granja MGR — auditoría de identidad y trazabilidad vegetal

**Fecha:** 2026-12-15  
**Rama revisada:** `feature/granja-mgr-isolated-foundation-20261215`  
**Alcance:** revisión estática de `catalog.js`, `rules.js`, `persistence.js`, `014_mgr_farm.sql` y documentos funcionales.  
**No realizado:** ejecución de tests, conexión a PostgreSQL, aplicación de migraciones, despliegue o cambios en producción.

## Resultado

La fundación tiene identificadores técnicos para árboles y plantaciones, pero aún no ofrece una identidad universal que acompañe al mismo ejemplar a través de vivero, parcela, trasplante y compraventa.

### Brechas observadas
1. `mgr_farm_trees.id` identifica un árbol en su parcela actual, pero la fila está vinculada al `player_id` y `parcel_no`. Las operaciones de persistencia buscan el árbol por propietario actual. No hay transferencia.
2. `mgr_farm_plantings.id` identifica una plantación de superficie, pero no hay pasaporte completo ni servicios de ciclo de vida/transferencia para ese registro.
3. `planted_at` no representa necesariamente la edad biológica: la fecha de propagación puede ser anterior y debe sobrevivir a trasplantes.
4. No hay un historial de acontecimientos del ejemplar, vivero, listados ni mercado implementados.
5. La migración 014 aún no define una entidad central compartida por los árboles y las plantas de superficies.

### Diseño mínimo recomendado
- **Semillas:** pueden seguir siendo cantidades agrupadas en inventario.
- **Nacimiento del ejemplar:** crear ID individual permanente cuando germina/entra al juego o cuando se incorpora un plantín individual.
- **Ficha viva:** identidad, especie/cultivar, método y fecha de propagación, edad biológica, propietario, ubicación y estado actual.
- **Historial:** eventos importantes append-only; no registrar cada cambio menor diario.
- **Ubicación:** vivero/inventario, parcela arbórea, superficie, traslado u otra ubicación. Mover no crea una planta nueva.
- **Propiedad:** un propietario actual en la ficha; transferencias anotadas en el historial.
- **Mercado:** módulo separado para ofertas y transacciones; bloqueo, débito/crédito y cambio de propietario atómicos e idempotentes.

No se requiere NFT, token on-chain, contrato por planta ni pago de gas. La arquitectura interna conserva la posibilidad futura sin asumir ahora esa inversión.

## Próximo trabajo técnico
Diseñar el esquema relacional mínimo que permita que `mgr_farm_trees` y `mgr_farm_plantings` apunten al mismo concepto de ejemplar, definir los eventos permitidos y revisar las consecuencias sobre las operaciones actuales. Solo después preparar una propuesta de migración nueva o una corrección de la 014, según confirme el estado de aplicación. No ejecutar SQL en entornos conectados sin autorización.


## 4. Propuesta aprobada en concepto: vivero administrativo

El usuario propone abastecer el mercado desde la pestaña administrativa mediante generación de semillas, plantines de distintas edades/etapas y árboles/plantas de distintas edades. Los ejemplares vegetales individuales deben tener origen administrativo auditable y recibir ID permanente.

Restricción no negociable: el vivero administrativo no puede crear ejemplares que ya estén dando frutos ni que hayan ingresado en etapa productiva. Solo semillas y plantas preproductivas podrán formar parte de este stock. Validar al crear y al publicar; no confiar únicamente en una etiqueta de estado editable.

Semillas pueden manejarse por lote/cantidad. Cada plantín o árbol individual recibe su propio ID, edad/fecha de propagación y etapa inicial. El origen debe registrar que fue generado por el vivero administrativo, actor y fecha. La venta conserva el mismo ejemplar y su historial.

Pendiente de definición: precios, límites/cupos, frecuencia de generación y publicación automática o confirmación administrativa. No se modifica la economía MGR ni se crea saldo por generar stock.
