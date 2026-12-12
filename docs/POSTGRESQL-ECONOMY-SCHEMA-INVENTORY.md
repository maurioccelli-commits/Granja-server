# Ampliación del inventario: contabilidad MGR y TON

Fecha: 2026-12-12
Rama: work/postgresql-scalability

Se revisaron además los módulos auxiliares que inicializan esquemas económicos.

## Tablas adicionales identificadas

- Reservas MGR: `mgr_reserve_accounts`, `mgr_reserve_ledger`.
- Presupuestos del ecosistema MGR: `mgr_ecosystem_budgets`, `mgr_ecosystem_budget_ledger`.
- Cargos y depósitos TON: `mgr_ton_fee_requests`, `mgr_ton_fee_deposits`.
- Libro de créditos y liquidaciones de comisiones TON: `mgr_ton_fee_credit_ledger`, `mgr_ton_fee_settlements`.
- Ajustes de comisiones TON: `mgr_ton_fee_adjustments`.

Esto agrega 9 tablas al inventario inicial. Se identificaron además 5 índices nombrados en esos módulos. El recuento parcial asciende a 36 tablas y 18 índices nombrados entre `server.js` y los dos módulos económicos revisados. No debe considerarse definitivo hasta revisar todos los módulos y el esquema final real de una copia de Testnet.

## Importancia

La migración MGR no consiste solamente en trasladar el saldo que ve cada jugador. Hay reservas por destino, movimientos, presupuestos, depósitos, créditos, liquidaciones y ajustes. Todos deben trasladarse como un conjunto conciliable. Si un asiento falta o se duplica, el saldo visible podría parecer correcto mientras los fondos reservados o disponibles quedan mal contabilizados.

## Próxima revisión

- Inspeccionar el resto de módulos que inicializan o consultan SQLite.
- Obtener el esquema completo resultante de una base de prueba aislada, incluyendo columnas agregadas por migraciones antiguas.
- Diseñar comprobaciones automáticas de integridad y conciliación para cada tabla económica.
