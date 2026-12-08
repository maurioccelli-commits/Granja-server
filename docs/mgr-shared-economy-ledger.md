# MGR shared-economy accounting design (Testnet)

Status: design only. This document does not change runtime behavior, issue tokens, move TON assets, or authorize a Production deployment.

## Fixed supply and distribution limits

The MGR jetton remains one fixed-supply token: 1,000,000,000 MGR with 9 decimals (1,000,000,000,000,000,000 nano-MGR). The distribution policy is an internal accounting partition of that existing supply:

| Bucket | Cap | Nano-MGR |
| --- | ---: | ---: |
| Ecosystem economy (85%) | 850,000,000 MGR | 850000000000000000 |
| Promotions, prizes, events and compensation (10%) | 100,000,000 MGR | 100000000000000000 |
| Creator reserve (5%) | 50,000,000 MGR | 50000000000000000 |
| **Total** | **1,000,000,000 MGR** | **1000000000000000000** |

These are ceilings, not balances to mint. The existing on-chain supply and treasury remain unchanged.

## Source rules

- Crop conversions and earned rewards from any integrated Mini App debit the **ecosystem** bucket.
- Promotional campaigns, prizes, events and compensation debit the **promotions** bucket.
- A creator allocation to the project owner debits the **creator** bucket.
- A withdrawal moves a player's existing internal balance through the existing withdrawal workflow; it does not debit a reserve bucket a second time.
- Admin-granted seeds remain ineligible for crop conversion. A promotional MGR credit is a separate, explicitly categorized operation and must never change seed provenance.

## Required accounting model

1. Keep each Mini App's gameplay database and player progression independent.
2. Establish one stable ecosystem identity for a person, linked to each app-specific player ID. Do not assume Telegram IDs from different apps are interchangeable.
3. Use a shared MGR accounting core/ledger as the authoritative internal balance and source-of-funds record. Every entry records app_id, ecosystem_user_id, source_bucket, kind, positive/negative nano-MGR delta, unique idempotency reference, actor/admin identity where applicable, reason, and timestamp.
4. A grant/conversion is one SQLite transaction (or one atomic transaction in the shared ledger): validate bucket capacity, debit bucket availability, credit the ecosystem user's balance, append immutable audit entries, and commit. Any failure rolls everything back.
5. Enforce a unique idempotency reference across grants and app integrations. Replays must return the original result, not credit twice.
6. Never use floating-point arithmetic; all amounts are integer nano-MGR (BigInt in application code).
7. Do not let any Mini App independently mint, create, or duplicate MGR balances. Apps request a credit from the shared core and display the returned authoritative balance.
8. Cross-app transfers, if later required, must be a separate paired debit/credit operation with one unique reference and no change to total allocated supply.

## Audit invariants

- The three bucket caps sum exactly to the fixed supply.
- For each bucket: spent + available = cap; neither value can be negative and spent cannot exceed cap.
- Sum of player balances plus amounts withdrawn/settled externally and any explicitly tracked pending liabilities must reconcile to the shared ledger, with pending/rejected withdrawals treated according to their actual state.
- Every player credit has exactly one matching source-bucket debit and the same app/user/reference/amount.
- Every operation reference is unique and every bucket movement is attributable to an app, actor, and reason.
- Existing allocated_total and conversion-only audit semantics must not be silently repurposed. A migration must preserve historical conversions and introduce explicit opening balances/opening bucket accounting; it must fail closed if history cannot be reconciled.

## Rollout boundary

Implement and test this in mgr-testnet-integrated only. First add schema and pure accounting tests, then integrate crop conversion and admin grant workflows, then add a read-only audit/report. Do not deploy to Production, change the TON contract, transfer tokens, or expose live admin credit controls until Testnet tests and reconciliation are verified and the user explicitly approves promotion.

## Distribución interna del presupuesto Ecosystem

La reserva Ecosystem conserva un límite total fijo de 850.000.000 MGR. Dentro de ese mismo límite se registran tres subpresupuestos:

- Recompensas y conversiones: 595.000.000 MGR (70%).
- Liquidez: 170.000.000 MGR (20%).
- Desarrollo y crecimiento: 85.000.000 MGR (10%).

Estos importes no se suman nuevamente al suministro ni a las reservas 85/10/5. Las conversiones históricas y futuras se imputan al subpresupuesto de recompensas. El saldo de los tres subpresupuestos debe conciliar exactamente con el saldo disponible y gastado de Ecosystem. La reserva Creator y la reserva Promociones permanecen separadas.

La asignación de 170 millones MGR para liquidez es una previsión contable, no un pool creado ni liquidez depositada. Para abrir un pool MGR/TON también se necesita TON real; no se presupone ni se contabiliza hasta que exista. No se realizan transferencias, swaps, depósitos ni bloqueos on-chain mediante este módulo.

## Registro de TON real para futura liquidez (diseño; sin movimientos)

El subpresupuesto de 170.000.000 MGR es exclusivamente una asignación interna de MGR. No representa TON disponible, no se convierte automáticamente a TON y no demuestra que exista un pool.

Cuando se habilite el registro de financiación, TON se llevará en un libro separado del ledger MGR:

- **Entradas TON:** registrar únicamente TON que ya haya llegado a una wallet designada para la liquidez. Cada asiento debe incluir importe entero en nanoTON (9 decimales), wallet receptora, hash de transacción único, fecha, origen declarado y estado de verificación.
- **Verificación:** un asiento solo aumenta el TON confirmado cuando la transacción esté confirmada en TON y coincidan red, destino e importe. Un registro manual o una transferencia pendiente no aumenta el saldo confirmado.
- **Salidas TON:** cuando el titular decida aportar TON a un pool, registrar por separado la salida real, hash, destino/contrato del pool e importe. La app no firma ni transmite la operación.
- **Saldo:** TON confirmado disponible = entradas confirmadas menos salidas confirmadas. Los intentos fallidos, pendientes o rechazados se conservan como eventos de auditoría, pero no afectan el saldo disponible.
- **MGR para liquidez:** cualquier movimiento futuro desde el subpresupuesto MGR de liquidez se registra en nano-MGR y por separado de TON. No debitarlo al crear este libro ni al recibir TON.
- **Pool y LP:** solo marcar un pool como creado cuando exista evidencia on-chain de su contrato/par y de la liquidez efectivamente depositada. Registrar por separado los tokens LP recibidos si corresponde. No estimar precio, profundidad ni valor de mercado a partir de los presupuestos internos.

La wallet receptora aún debe ser elegida y confirmada por el titular antes de activar el registro operativo. No se fija ninguna dirección en el código ni se presupone una wallet por defecto. Hasta entonces, esta sección es únicamente una especificación: no crea tablas, no cambia saldos, no consulta ni mueve fondos, y no modifica el contrato ni Producción.
