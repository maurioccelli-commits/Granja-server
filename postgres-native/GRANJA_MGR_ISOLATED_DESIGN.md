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


## Dominio de ciclo de vida añadido

El módulo puro `domains/mgr-farm.js` define el catálogo exclusivo y prepara operaciones de plantación/cosecha sin fijar precios ni parámetros comerciales. Recibe tiempos y rendimientos como configuración explícita; no introduce valores económicos por defecto.

- Plantación: exige parcela propia (1–10), parcela vacía y al menos un plantín; devuelve fechas y códigos de inventario que la capa transaccional deberá persistir.
- Cosecha: exige árbol productor, madurez y fecha de próxima cosecha cumplida; prepara incremento de frutos y contador/versionado.
- Reintentos: las referencias únicas deben imponerse también en PostgreSQL; la validación pura no sustituye la idempotencia de base de datos.
- Precisión: conversión decimal a nano-MGR mediante `BigInt`, sin redondeo de decimales superiores a nueve.

Pruebas unitarias añadidas en `test/mgr-farm.test.js`. La suite está preparada para el comando existente `npm run test:postgres-native`; aún debe ejecutarse en un entorno Node con las dependencias del repositorio. No se ha ejecutado SQL ni se ha desplegado.
