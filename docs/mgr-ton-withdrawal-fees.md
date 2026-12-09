# Comisión TON de retiros MGR (Testnet)

Este flujo es exclusivo de TON Testnet. El servidor no firma ni transmite transacciones y este flujo no habilita MGR por sí mismo.

## Política y destino

- Destino de depósitos nativos TON Testnet: `0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ`, equivalente a `0:923dbcd80e265df9e458f4f1c16c92413696cb662f1e8695a4c881c29fd9a87b`.
- Es la dirección propietaria de Tesorería, no la Jetton Wallet.
- El jugador aporta TON para cubrir el costo de red, sin comisión adicional del juego.
- La Mini App muestra estimación nanoTON, dirección, referencia única y vencimiento.
- El servidor verifica en TON Center Testnet el destinatario, memo, importe, ventana temporal y ejecución confirmada.
- Antes de confirmar el depósito, los MGR quedan reservados; no se debitan del saldo ni del ledger.
- Confirmar el depósito, consumir el crédito reservado y debitar MGR se realizan dentro de una única transacción SQLite.
- El crédito TON se mantiene en un ledger separado del ledger MGR.
- Si el retiro se rechaza antes de enviar MGR, se devuelve como crédito TON el depósito aplicado y el crédito utilizado.
- Si el costo real es menor que el presupuesto, la diferencia se acredita al jugador.
- Si el costo real supera el presupuesto, se genera un ajuste de pago adicional con referencia única. El servidor verifica ese depósito; mientras esté pendiente no se cierra la conciliación ni se habilitan nuevos retiros o rechazos que devuelvan MGR ya enviados.
- Los hashes de depósitos iniciales y adicionales no se pueden reutilizar.

## Conciliación del árbol completo de mensajes Jetton

El verificador reconstruye el recorrido de la transferencia y sigue los mensajes derivados hasta las transacciones de las cuentas que los reciben:

1. Wallet propietaria emisora de Tesorería: `jetton_transfer`.
2. Jetton Wallet de Tesorería: `jetton_internal_transfer`.
3. Jetton Wallet receptora: acredita el MGR y emite los mensajes derivados.
4. Wallet propietaria receptora: procesa `jetton_notify`, si el envío incluye TON de forwarding.
5. Wallet propietaria de Tesorería: procesa `excess`, si el mensaje interno incluye un `response_destination`.

Cada mensaje derivado se enlaza por su hash de mensaje, cuenta de destino y dirección de origen; después se recupera el Total Fee de la transacción de cuenta correspondiente. Los hashes de transacción se devuelven junto al desglose para mantener trazabilidad. Las comisiones de las cinco transacciones observadas se suman una sola vez; `jetton_notify` puede tener ejecución omitida y aun así cobrar almacenamiento, por lo que no se descarta su fee.

La API v2 `getTransactions` devuelve la comisión total en `fee`; la API v3 `transactions` la devuelve en `total_fees`. El verificador acepta ambos nombres sin sumar componentes de gas, storage, forwarding o action por separado. Si un mensaje esperado no puede enlazarse a su transacción o falta su comisión, el resultado queda incompleto y no se inventa un costo ni se cierra la conciliación.

Los mensajes `forward_fee` y el TON adjunto al mensaje Jetton no se suman de nuevo: sus efectos ya están reflejados en los Total Fee de las transacciones de cuenta.

Los campos `forward_fee` de los mensajes y el TON adjunto al mensaje Jetton (`0.05` en la muestra recibida) no se agregan por separado al total de `total_fees`: son datos de mensaje y hacerlo podría duplicar cargos.

## Lectura de la transferencia de prueba compartida

Hash informado: `34f21e47344f8c02b01538be09c47df48e026f7654b2c9b94864ff381fa351d1`.

Datos compartidos por el usuario para la transferencia de `0.002 MGR`:
- Un detalle muestra `Total Fee = 0.000537406 GRAM`.
- Otro detalle muestra `Total Fee = 0.002145361 GRAM`, con filas de cuenta `0.000589274`, `0.000826107`, `0.000729753` y un cargo de `0.000000227 GRAM`.
- El mensaje Jetton OUT muestra `Value = 0.05 GRAM` y `Forward fee = 0.000078757 GRAM`.

Estos valores no permiten por sí solos asignar cada `Total Fee` a las tres transacciones de cuenta ni demostrar si los dos totales se superponen. Por eso no se deben sumar entre sí ni utilizar todavía como tarifa definitiva. El hash y los movimientos deben ser consultados por el verificador en TON Center Testnet para obtener el desglose por cuenta.

## Tablas y configuración

- `mgr_ton_fee_requests`: presupuesto, crédito usado, referencia, red, destino y vencimiento.
- `mgr_ton_fee_deposits`: depósitos verificados, hash único y evidencia.
- `mgr_ton_fee_credit_ledger`: crédito TON, reservas, excedentes, devoluciones y ajustes.
- `mgr_ton_fee_settlements`: conciliación única, presupuesto, costo real, crédito devuelto y desglose.
- `mgr_ton_fee_adjustments`: depósitos adicionales para cubrir diferencias.

Variables:
- `MGR_WITHDRAWAL_TON_FEE_NANO`: estimación en nanoTON. No tiene valor predeterminado inventado; no debe fijarse hasta completar la medición.
- `MGR_WITHDRAWALS_ENABLED`: interruptor explícito, apagado por defecto.

## Pendiente antes de habilitar

1. Consultar el hash de prueba en TON Center Testnet y confirmar que el verificador obtiene las tres transacciones y sus `total_fees`.
2. Comparar el desglose on-chain con los valores compartidos, sin sumar importes duplicados.
3. Medir el costo completo y definir una estimación con margen suficiente.
4. Probar de punta a punta en Testnet: depósito inicial, retiro Jetton, conciliación, ajuste adicional, crédito sobrante y rechazo previo al envío.
5. Auditar la base y confirmar que no hubo cambios inesperados.

La CI aprobada corresponde al commit anterior; cualquier cambio de código debe volver a probarse. La PR sigue en borrador, no está fusionada ni desplegada. No se modificó Producción. MGR y los retiros continúan deshabilitados.
