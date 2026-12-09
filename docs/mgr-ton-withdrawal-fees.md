# Comisión TON de retiros MGR (Testnet)

Este módulo introduce únicamente el libro contable local de comisiones. No firma, envía ni consulta transacciones TON y no autoriza retiros MGR.

## Política acordada
- Tesorería propietaria TON Testnet: `0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ` (dirección pública friendly, workchain 0). Está fijada en el código como dirección propietaria de Testnet; no se heredan variables de Mainnet ni se usa la Jetton Wallet como destino del depósito nativo TON.
- El jugador aporta TON para cubrir el costo de red del retiro.
- La solicitud guarda una estimación expresada en nanoTON y una referencia única.
- Solo un verificador externo de TON Testnet puede proporcionar la evidencia estructurada requerida por `confirmMgrTonFeeDeposit`.
- El depósito debe estar confirmado, llegar a la dirección exacta de Tesorería, incluir la referencia exacta y cubrir el importe presupuestado.
- Un hash de transacción solo puede registrarse una vez. Una solicitud solo admite un depósito.
- El excedente se registra como crédito nanoTON del mismo jugador. Si el retiro se rechaza antes de enviar MGR, el depósito aplicado y el crédito reservado se devuelven al jugador como crédito TON; no se pierde el pago. El crédito existente se reserva al crear el retiro y solo se consume cuando el depósito TON queda confirmado; si el pago no se completa, el crédito no se pierde.
- El crédito se puede aplicar a retiros futuros; se consume en una transacción SQLite del llamador.
- TON y MGR usan libros separados.

## Tablas
- `mgr_ton_fee_requests`: presupuesto, referencia, jugador, dirección, red y vencimiento.
- `mgr_ton_fee_deposits`: depósito confirmado, hash único y evidencia JSON.
- `mgr_ton_fee_credit_ledger`: movimientos de crédito (excedente y uso), con referencias únicas.

## Configuración de prueba (Testnet)
- `MGR_WITHDRAWAL_TON_FEE_NANO`: estimación de red en nanoTON. Debe definirse después de medir una transferencia Jetton real de prueba; no hay un valor predeterminado inventado.
- `MGR_WITHDRAWALS_ENABLED=1`: interruptor explícito de habilitación del flujo en Testnet. Por defecto permanece apagado.
- Si falta la estimación o el interruptor está apagado, la solicitud se rechaza antes de crear el retiro y sin descontar MGR.
- El retiro queda en `awaiting_fee`; el importe MGR se reserva para evitar solicitudes duplicadas, pero no se descuenta del saldo ni del ledger. Solo después de verificar en cadena el depósito TON, el servidor debita MGR y pasa el retiro a revisión manual.

## Integración pendiente antes de habilitar
1. Conectar creación de la solicitud de comisión al retiro MGR pendiente sin descontar dos veces el saldo.
2. Lector de depósitos entrantes TON Testnet implementado en `mgr-ton-fee-deposit-verifier.js` y conectado al endpoint autenticado `ton/fee/verify`: busca en el historial de Tesorería y valida transacción, destinatario, comentario exacto, importe, vigencia y fases exitosas. La confirmación del depósito y el débito MGR ocurren en una única transacción SQLite.
3. Hacer la conciliación idempotente y reintentar errores temporales del proveedor sin marcar depósitos como pagados.
4. Mini App muestra estimación, referencia, dirección, vencimiento y botón de verificación; falta completar el panel admin y conciliación del costo real para convertir el sobrante en crédito.
5. Ejecutar pruebas end-to-end en Testnet y auditoría antes de cualquier promoción.

El lector devuelve evidencia estructurada únicamente después de consultar TON Center Testnet. El servidor debe invocarlo usando la referencia, importe, dirección y vencimiento guardados en SQLite; nunca debe aceptar una evidencia construida por el navegador. En esta etapa no se conecta un endpoint público para confirmar depósitos.

## Seguridad / alcance
- El esquema se crea de forma aditiva al abrir SQLite.
- No se altera el saldo MGR, el ledger MGR, los retiros existentes, las direcciones de Tesorería ni la configuración de activación.
- No se usa TON Mainnet.
- MGR permanece deshabilitado.
