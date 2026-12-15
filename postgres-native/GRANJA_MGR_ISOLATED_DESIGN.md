# Granja MGR — separación de dominio y persistencia

## Alcance confirmado

Esta funcionalidad es un subsistema independiente de la granja común. Incluye:
- Diez parcelas MGR como máximo por jugador; cada parcela comprada queda en propiedad permanente.
- Nueve frutales comunes: naranjo, limonero, peral, ciruelo, granado, higuera, aguacatero, papaya y kiwi.
- Semillas/plantines, abono colorado, herramientas, frutos e inventario MGR propios.
- Compras exclusivamente con el saldo interno MGR del jugador.

## Frontera de separación obligatoria

Granja MGR NO debe:
- Agregar ni modificar campos de las estructuras comunes `farm`, `plots`, `seeds`, `seedLots`, `harv` o `extra`.
- Reutilizar los catálogos comunes `CROPS`, `FARM_RULES`, `seeds.js` ni los handlers comunes de `farm-actions.js`.
- Descontar cosecha común, semillas comunes o inventario común.
- Modificar precios, desbloqueos, producción, parcelas, tienda o interfaz de la granja común.

Las tablas `mgr_farm_*` son exclusivas del subsistema MGR. La única integración compartida permitida en esta etapa es la identidad del jugador (`players.id`) y el saldo MGR canónico (`players.mgr_balance_nano`), con el asiento financiero correspondiente en `mgr_ledger`.

## Persistencia inicial

La migración 014 crea:
- `mgr_farm_parcels`: propiedad permanente y compra idempotente de parcelas 1–10.
- `mgr_farm_inventory`: semillas, frutos, abono, herramientas y materiales MGR.
- `mgr_farm_trees`: un frutal por parcela comprada, con maduración, próxima cosecha y versión.
- `mgr_farm_ledger`: auditoría idempotente de operaciones y variaciones de recursos.

Las nueve especies usan identificadores nuevos, sin colisionar con los IDs numéricos de cultivos comunes. Kiwi se modela como `kiwi_vine`, aunque se presenta en el catálogo de frutales.

## Reglas transaccionales para la siguiente fase

1. Toda compra bloquea la fila del jugador con `SELECT ... FOR UPDATE`, valida saldo y descuenta MGR en la misma transacción.
2. Cada operación usa una referencia única; reintentar una petición no puede duplicar compras, plantaciones ni cosechas.
3. El asiento de dinero se escribe en `mgr_ledger`; el movimiento de parcela/inventario se escribe en `mgr_farm_ledger`, dentro de la misma transacción.
4. No se aceptan cantidades negativas ni saldo MGR negativo.
5. Solo se puede plantar en una parcela MGR comprada y vacía.
6. El abono y las herramientas MGR solo afectan árboles/parcela MGR.
7. La cosecha añade frutos a `mgr_farm_inventory`; nunca añade MGR automáticamente.
8. Las diez parcelas son el límite absoluto por jugador. No hay alquiler ni vencimiento de propiedad.

## Fuera de alcance de esta migración

No define precios, tiempos de maduración, rendimiento, frecuencia de cosecha, cargas/durabilidad de herramientas ni porcentajes económicos de la tienda. Tampoco activa rutas, UI, compras, watcher, ni modifica la tienda común. Es solo la base aislada de persistencia; la lógica de aplicación se implementará y probará después.

## Entorno y despliegue

Este trabajo vive en la rama de características `feature/granja-mgr-isolated-foundation-20261215`. No desplegar en el servicio PostgreSQL de producción ni fusionar a la rama conectada a Railway hasta completar implementación, pruebas y revisión de migraciones.


## Dominio y persistencia implementados en la rama

- `domains/mgr-farm/catalog.js`: catálogo independiente de las nueve especies, sus códigos de semillas/frutos y formas de crecimiento; sin mango ni importación del catálogo común.
- `domains/mgr-farm/rules.js`: validación de parcelas, plantación, inventario y compras con `BigInt` para nano-MGR.
- `domains/mgr-farm/persistence.js`: compra definitiva de parcela con bloqueo `FOR UPDATE`, descuento de saldo, asiento en `mgr_ledger`, propiedad en `mgr_farm_parcels` y auditoría en `mgr_farm_ledger`, todo dentro de una transacción y con referencia idempotente.
- Pruebas en `test/mgr-farm-domain.test.js` y `test/mgr-farm-persistence.test.js` cubren catálogo, límites, plantación, inventario, precisión y compra/idempotencia/rollback.

La plantación y cosecha todavía necesitan servicios transaccionales de persistencia. No se han fijado precios, maduración ni rendimientos; deben aprobarse antes de conectar la mecánica. La migración 014 no se ha ejecutado y no se ha desplegado.


## Plantación y cosecha: primera capa transaccional

En `domains/mgr-farm/persistence.js` se añadieron `plantMgrFarmTree` y `harvestMgrFarmTree`.

- Plantar bloquea la parcela MGR comprada, verifica que esté vacía, valida y consume únicamente el plantín MGR correspondiente, crea el frutal en `mgr_farm_trees` y registra la operación en `mgr_farm_ledger`.
- Cosechar bloquea el frutal, comprueba madurez y disponibilidad de la siguiente cosecha, incrementa la versión y el contador, y acredita los frutos únicamente en `mgr_farm_inventory`.
- Ambas operaciones usan referencia idempotente en el ledger MGR y transacción PostgreSQL; una repetición válida no debe consumir otra semilla ni duplicar frutos.
- Los tiempos de maduración, intervalos y rendimientos son parámetros obligatorios del servicio: aún no se asignaron valores comerciales.

Se añadieron pruebas simuladas de persistencia para plantación, restricciones y cosecha. Son pruebas unitarias con pool simulado, no equivalen a validar las consultas contra una instancia PostgreSQL real. La migración 014 sigue sin ejecutarse.
