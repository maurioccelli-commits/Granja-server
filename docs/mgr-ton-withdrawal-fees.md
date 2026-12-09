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

## Discrepancia pendiente en la transferencia de prueba

Para la transferencia de `0.02 MGR` del 9 de diciembre de 2026, el hash raíz compartido es:

```text
c2e9646d0d07a7a5dc6c10ec1ed293930be852b1017134596a19ad977cbcb12c
```

Se identificaron cinco transacciones de cuenta. Sin embargo, el desglose observado en la billetera/explorador y el último resultado del auditor no coinciden:

| Etapa | API v2 `fee` (nanoTON) | API v3 `total_fees` (nanoTON) |
|---|---:|---:|
| Wallet propietaria emisora | 631145 | 552032 |
| Jetton Wallet de Tesorería | 1317079 | 836185 |
| Jetton Wallet receptora | 851796 | 740682 |
| `jetton_notify` a la cuenta receptora | 12919 | 12919 |
| `excess` a Tesorería | 51868 | 51868 |
| **Total** | **2864807** | **2193686** |

La diferencia entre fuentes es `671121 nanoTON (0.000671121 TON)`. La discrepancia afecta tres transacciones, no solo dos: las dos cuentas de Tesorería y la Jetton Wallet receptora.

La nueva conciliación de doble fuente debe consultar cada hash de transacción y su cuenta exacta en API v2 (`fee`) y API v3 (`total_fees`). Solo si coinciden los cinco pares se devolverá un total. Una discrepancia devuelve `mismatch` y `networkFeeNanoTon: null`; si falta una fuente, devuelve `incomplete`.

El diagnóstico ampliado también devuelve, sin sumarlos de nuevo, los componentes disponibles: API v2 `storage_fee` y `other_fee`; API v3 `storage_ph.storage_fees_collected`, `storage_ph.storage_fees_due`, `compute_ph.gas_fees`, `action.total_action_fees`, `action.total_fwd_fees`, `credit_ph.due_fees_collected` y los campos de bounce. Devuelve además los valores `lt` de ambas fuentes y señala si coinciden. Un `lt` diferente para el mismo hash/cuenta se marca como `identity_mismatch` y bloquea el total.

Estos componentes son evidencia diagnóstica, no una segunda lista de importes cobrables: no se suman a `fee` ni a `total_fees`.

Este costo corresponde únicamente a la transferencia de prueba observada; no constituye una tarifa fija para futuros retiros.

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

1. Ejecutar la prueba automatizada del verificador y confirmar los casos `complete`, `mismatch` e `incomplete`.
2. Consultar los cinco hashes de la transferencia real en API v2 y API v3 y comparar cada par, con su cuenta exacta.
3. Si persiste alguna diferencia, investigar el origen antes de fijar un costo.
4. Solo después de obtener coincidencia independiente, medir el costo y definir una estimación con margen suficiente.
5. Probar de punta a punta en Testnet: depósito inicial, retiro Jetton, conciliación, ajuste adicional, crédito sobrante y rechazo previo al envío.
6. Auditar la base y confirmar que no hubo cambios inesperados.

La PR #155 está en borrador y su CI aprobó el commit de código `5b5e1ad287b0530103909f536b65a5fecb8b58f7` (pruebas, sintaxis, compilación y sandbox). Esto valida las pruebas automatizadas, no la comparación en vivo de los cinco hashes reales. La PR no está fusionada ni desplegada. No se modificó Producción. MGR y los retiros continúan deshabilitados.
