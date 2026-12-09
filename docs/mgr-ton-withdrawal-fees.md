# Comisión TON de retiros MGR (Testnet)

Este flujo es exclusivo de TON Testnet. No firma ni transmite transacciones desde el servidor y no habilita MGR por sí mismo.

## Política acordada

- Destino configurado para depósitos nativos TON Testnet: `0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ`, que normaliza a `0:923dbcd80e265df9e458f4f1c16c92413696cb662f1e8695a4c881c29fd9a87b`. Coincide con el owner que usa actualmente el verificador de transferencias MGR Testnet; no es la Jetton Wallet.
- El jugador aporta TON para cubrir el costo de red del retiro, sin comisión adicional del juego.
- La solicitud muestra una estimación nanoTON, dirección de Tesorería, referencia única y vencimiento.
- El servidor verifica el depósito directamente en TON Center Testnet: transacción confirmada, destino exacto, referencia exacta, importe y ventana on-chain.
- Antes de confirmar el depósito, los MGR quedan reservados pero no se descuentan del saldo ni del ledger.
- Confirmar el depósito y debitar MGR es una única transacción SQLite.
- El crédito TON previo se reserva al crear el retiro y se consume solo al confirmar el depósito. Los excesos se registran en un libro separado del ledger MGR.
- Si el retiro se rechaza antes de enviar MGR, se devuelve al jugador el depósito y el crédito utilizado.
- Después de observar el envío Jetton, el sistema concilia las comisiones reales de las tres operaciones del recorrido: wallet propietaria emisora, Jetton Wallet de Tesorería y Jetton Wallet receptora. Se leen los campos on-chain `total_fees`; si falta cualquiera, no se inventa un costo ni se cierra la solicitud.
- Si el costo real es menor que el presupuesto aportado, la diferencia se acredita automáticamente al jugador como TON para próximos retiros.
- Si el costo real supera el presupuesto aportado, el sistema bloquea el cierre contable y no carga la diferencia a Tesorería. Hace falta resolver el faltante con un depósito adicional antes de cerrar el retiro; ese flujo de recarga todavía no está automatizado.

## Tablas

- `mgr_ton_fee_requests`: presupuesto total, importe pendiente, crédito usado, referencia, red, dirección y vencimiento.
- `mgr_ton_fee_deposits`: depósito entrante verificado, hash único y evidencia del proveedor.
- `mgr_ton_fee_credit_ledger`: movimientos de crédito TON, reservas, excedentes, devoluciones por rechazo y ajustes por costo real.
- `mgr_ton_fee_settlements`: conciliación única por retiro, hash de salida, presupuesto, costo real, crédito devuelto y desglose de comisiones.
- `mgr_ton_fee_adjustments`: depósitos adicionales verificados cuando el costo real supera el presupuesto inicial.

## Configuración de Testnet

- `MGR_WITHDRAWAL_TON_FEE_NANO`: estimación en nanoTON. No tiene valor predeterminado inventado; se debe fijar después de medir una transferencia Jetton real.
- `MGR_WITHDRAWALS_ENABLED=1`: interruptor explícito del flujo. Por defecto permanece apagado.
- `ton/fee/verify` solo acepta depósitos consultados desde el servidor; nunca recibe pruebas construidas por el navegador.
- El retiro se presenta al administrador como pendiente. Al marcarlo pagado, el hash se vuelve a verificar on-chain y se calcula el costo real antes de cerrar ledger y retiro en la misma transacción.
- El registro administrativo conserva el costo real y el crédito devuelto.
- La Mini App muestra el costo estimado, la dirección, la referencia, el vencimiento y el saldo de crédito TON.

## Pendiente antes de habilitar

1. Ejecutar una transferencia Jetton real de prueba y confirmar que TON Center Testnet expone `total_fees` en las tres transacciones necesarias.
2. Medir el costo real y fijar una estimación con margen suficiente. Si se supera el presupuesto, el cierre queda bloqueado; falta automatizar el depósito adicional para cubrir la diferencia.
3. Probar de punta a punta en Testnet: solicitud, depósito, verificación, retiro Jetton, conciliación y reembolso por rechazo.
4. Auditar la base y confirmar que no hubo cambios inesperados.

No se ha configurado la estimación ni se ha habilitado el interruptor. No se modificó Producción. MGR continúa deshabilitado.
