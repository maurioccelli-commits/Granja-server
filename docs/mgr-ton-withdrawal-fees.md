# Comisión TON de retiros MGR (Testnet)

Este módulo introduce únicamente el libro contable local de comisiones. No firma, envía ni consulta transacciones TON y no autoriza retiros MGR.

## Política acordada
- Tesorería propietaria TON Testnet: `0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ` (dirección pública friendly, workchain 0). Se configura como `MGR_TREASURY_TON_ADDRESS`; no usar direcciones Mainnet ni la Jetton Wallet como destino del depósito nativo TON.
- El jugador aporta TON para cubrir el costo de red del retiro.
- La solicitud guarda una estimación expresada en nanoTON y una referencia única.
- Solo un verificador externo de TON Testnet puede proporcionar la evidencia estructurada requerida por `confirmMgrTonFeeDeposit`.
- El depósito debe estar confirmado, llegar a la dirección exacta de Tesorería, incluir la referencia exacta y cubrir el importe presupuestado.
- Un hash de transacción solo puede registrarse una vez. Una solicitud solo admite un depósito.
- El excedente se registra como crédito nanoTON del mismo jugador.
- El crédito se puede aplicar a retiros futuros; se consume en una transacción SQLite del llamador.
- TON y MGR usan libros separados.

## Tablas
- `mgr_ton_fee_requests`: presupuesto, referencia, jugador, dirección, red y vencimiento.
- `mgr_ton_fee_deposits`: depósito confirmado, hash único y evidencia JSON.
- `mgr_ton_fee_credit_ledger`: movimientos de crédito (excedente y uso), con referencias únicas.

## Integración pendiente antes de habilitar
1. Conectar creación de la solicitud de comisión al retiro MGR pendiente sin descontar dos veces el saldo.
2. Lector de depósitos entrantes TON Testnet implementado en `mgr-ton-fee-deposit-verifier.js`: busca en el historial de Tesorería y valida transacción, destinatario, comentario exacto, importe y fases exitosas. Aún falta conectarlo al flujo de solicitudes y a la conciliación.
3. Hacer la conciliación idempotente y reintentar errores temporales del proveedor sin marcar depósitos como pagados.
4. Mostrar estimación, referencia, dirección, estado y crédito en Mini App y panel admin.
5. Ejecutar pruebas end-to-end en Testnet y auditoría antes de cualquier promoción.

El lector devuelve evidencia estructurada únicamente después de consultar TON Center Testnet. El servidor debe invocarlo usando la referencia, importe, dirección y vencimiento guardados en SQLite; nunca debe aceptar una evidencia construida por el navegador. En esta etapa no se conecta un endpoint público para confirmar depósitos.

## Seguridad / alcance
- El esquema se crea de forma aditiva al abrir SQLite.
- No se altera el saldo MGR, el ledger MGR, los retiros existentes, las direcciones de Tesorería ni la configuración de activación.
- No se usa TON Mainnet.
- MGR permanece deshabilitado.
