# Auditoría funcional de especificaciones heredadas — bloque 2

**Fecha:** 2026-12-16  
**Rama:** `feature/granja-mgr-independent-game-20261216`  
**Documentos revisados:** decisiones maestras, identidad vegetal universal, mercado de plantas vivas, vivero administrativo, auditoría de identidad, modelo lógico independiente, mapas de dominio/rutas y auditoría del ciclo de vida anterior.

## 1. Resultado ejecutivo

La documentación heredada contiene ideas funcionales útiles, pero mezcla tres niveles que deben mantenerse separados:

1. **Reglas vigentes del juego nuevo:** las que ya están consolidadas en `docs/granja-mgr/`.
2. **Diseños funcionales históricos prometedores:** identidad individual vegetal, pasaporte/historial, vivero administrativo y mercado de plantas vivas.
3. **Detalles técnicos de la implementación Node/PostgreSQL anterior:** tablas, migraciones, endpoints, JSON de jugador, adaptadores y reglas de compatibilidad. No se adoptan como arquitectura Rust.

La especificación vigente del juego nuevo prevalece. Este documento no convierte una propuesta histórica en alcance aprobado ni autoriza implementación.

## 2. Elementos útiles para conservar como requisitos candidatos

### 2.1 Trazabilidad e identidad de plantas

El diseño histórico propone un identificador permanente por ejemplar vivo, independiente de propietario y ubicación; edad derivada de la fecha de propagación; historial de eventos no destructivo; una sola ubicación/custodia vigente; y transferencia sin reiniciar edad ni borrar historia.

**Valor:** evita duplicar ejemplares, falsear edad o borrar producción pasada cuando en una fase futura se habilite el intercambio de plantas.

**Tratamiento actual:** conservar como diseño candidato para el dominio de plantas individuales. No implica que cada una de las 42 plantas iniciales de frambuesa deba tener ya un pasaporte completo en la primera entrega. La granularidad de simulación y el costo de mantener identidad por ejemplar deben decidirse al diseñar el dominio Rust.

### 2.2 Semillas por lotes

La propuesta distingue semillas almacenadas por lotes/cantidades de las plantas individuales que nacen al germinar. La germinación consumiría una unidad del lote y crearía el ejemplar en una operación atómica.

**Valor:** separación clara entre inventario fungible de semillas e identidad persistente de una planta viva.

**Tratamiento actual:** compatible conceptualmente con inventarios separados y trazabilidad aprobados. El esquema, los orígenes de lote y sus movimientos se diseñarán desde cero.

### 2.3 Historial append-only e integridad

Se consideran útiles como requisitos candidatos:
- registrar eventos relevantes con actor, fecha efectiva y fecha de registro;
- no borrar silenciosamente hechos biológicos o comerciales;
- usar idempotencia en operaciones repetibles;
- impedir doble ubicación, doble venta y transferencias concurrentes;
- conservar evidencia de correcciones y auditoría administrativa;
- calcular etapa/eligibilidad desde datos verificables y reglas versionadas, no desde etiquetas editables por el cliente.

**Tratamiento actual:** principios de integridad y auditoría se alinean con la arquitectura nueva; los detalles de tablas y transacciones deben especificarse en Rust/PostgreSQL sin copiar el modelo anterior.

## 3. Mercado de plantas vivas y vivero administrativo

Los documentos históricos describen un mercado donde un jugador desarrolla un ejemplar y vende ese mismo ejemplar a otro jugador, preservando identidad, edad y eventos. También describen un vivero administrativo que genera lotes de semillas y ejemplares juveniles para abastecer el mercado.

La propuesta incluye salvaguardas valiosas: no publicar ejemplares que ya hayan producido frutos/cosechas, validar elegibilidad de forma cerrada ante datos insuficientes, separar inventario del vivero de ofertas activas, volver a validar al publicar y realizar compra/transferencia con idempotencia y control de concurrencia.

**Estado en el juego nuevo:** la documentación vigente ya indica expresamente que el alcance y prioridad del mercado de plantas vivas deben revisarse. Por tanto:
- mercado de plantas vivas: **PENDIENTE de priorización y aprobación de alcance**;
- vivero administrativo y stock de plantines: **PENDIENTE de priorización y aprobación de alcance**;
- identidad universal como soporte de esas funciones: **diseño candidato**, no mandato de implementación inmediata;
- precios, cupos, comisiones, destino de ingresos, garantías y reglas de distribución: **PENDIENTES**, no deben inferirse.

No se incorporan estas funciones a la primera versión funcional definida en el plan vigente, que prioriza alta, parcela, 42 Heritage, ciclo persistente, cosecha y almacenamiento.

## 4. Conflictos y correcciones necesarias respecto del material heredado

- Las instrucciones antiguas de migrar, enlazar o hacer backfill de `mgr_farm_trees` y `mgr_farm_plantings` quedan descartadas: el usuario confirmó que el nuevo juego no tiene plantas antiguas que migrar.
- Cualquier instrucción de preservar IDs, jugadores, cuentas, inventarios o estado agrícola del juego anterior queda descartada.
- Los mapas de rutas, la estructura JSON del jugador, los nombres de tablas y el orden interno del ciclo Node no son contratos obligatorios para el juego nuevo.
- Los detalles de compatibilidad exacta con la interfaz anterior no deben limitar la API Rust nueva, salvo que una necesidad funcional se vuelva a aprobar.
- Los documentos antiguos que describen clima, suelo y manejo no pueden reintroducir esas variables en la primera versión uniforme, porque están fuera del alcance actual.
- El diseño histórico de identidad vegetal no autoriza NFT ni transacciones blockchain por planta; no existe aprobación vigente para tokenizar cada ejemplar.

## 5. Requisitos transversales que sí deben guiar el nuevo diseño

1. Dominio agrícola independiente y datos propios.
2. Separación entre lotes de semillas, ejemplares vivos, cosechas y otros inventarios.
3. Trazabilidad de origen y movimientos de inventario.
4. Operaciones críticas idempotentes y transaccionales.
5. Concurrencia protegida en compras, transferencias y movimientos de stock.
6. Auditoría de acciones administrativas y correcciones.
7. Reglas versionadas cuando un dato biológico o económico pueda cambiar con el tiempo.
8. Ninguna regla tentativa o valor económico no calibrado se convierte en constante de producción.
9. Sin importación de datos ni código operativo del juego anterior.
10. Priorizar el ciclo agrícola básico antes de ampliar a viveros y mercados secundarios.

## 6. Decisiones y pendientes resultantes

| Tema | Estado actual | Próximo criterio |
|---|---|---|
| Identidad individual vegetal | Candidato de diseño | Decidir granularidad para la primera versión y necesidad de pasaporte |
| Historial de eventos | Principio recomendado | Definir eventos mínimos del ciclo agrícola |
| Semillas por lote | Compatible con el diseño actual | Especificar lote, movimientos y consumo por germinación |
| Mercado de plantas vivas | PENDIENTE | Aprobar alcance, fase y economía antes de diseñar endpoints |
| Vivero administrativo | PENDIENTE | Definir si es herramienta de abastecimiento inicial o función posterior |
| Elegibilidad preproductiva | Requisito candidato si se aprueba el mercado | Fichas biológicas versionadas y evidencia suficiente |
| NFT por planta | No aprobado | No diseñar ni implementar |
| Migración/backfill de plantas antiguas | DESCARTADO | No realizar |

## 7. Próximo paso

Completar la matriz de dominios de la primera versión (jugador/granja, parcela, cultivo, ciclo, inventario, cosecha, almacenamiento y ledger) y después proponer la estructura del workspace Rust. La arquitectura no debe incorporar todavía módulos de vivero o mercado de plantas vivas como dependencias obligatorias.
