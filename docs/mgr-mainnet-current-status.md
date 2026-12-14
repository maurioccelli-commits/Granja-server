# MGR Mainnet — current operational status

Last reconciled: 2026-12-10

## Confirmed project state

- MGR Mainnet fixed-supply token deployment and initial distribution are reported complete by the owner.
- Master contract: `EQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V`.
- Supply: 1,000,000,000 MGR; 9 decimals; non-mintable.
- The owner reports four outgoing allocations completed in Gram Wallet and confirms the Treasury balance is 595,000,000 MGR.
- The detailed owner-reported wallet registry contains all four full transaction hashes supplied by the owner and their explicit allocation mapping: Liquidity 170M, Prizes 100M, Creator 50M, Development 85M. See [mgr-mainnet-wallet-registry.md](mgr-mainnet-wallet-registry.md).

## STON.fi Mainnet liquidity pool

The owner confirmed the MGR/GRAM pool is active on STON.fi Mainnet. The latest recorded snapshot (2026-12-12) reported:

- Pair: MGR / GRAM; LP fee: 0.2%.
- Pool reserves: 3,460,412 MGR and 5.90459 GRAM.
- LP position: 4,516.63591; reported share: 100%.
- Reported TVL: USD 8.75.
- Five buys recorded, totaling 3.5046 GRAM.

These are historical reported values, not a live quote or independently refreshed balance. The application must query STON.fi for current pool values. The existence of this pool is distinct from enabling in-app swaps, player conversions, withdrawals, or payouts.

## Application integration status

The Production application has the MGR integration present but intentionally locked:

- `MGR.activo = false`.
- `CFG.mgrTransactionsEnabled = false`.
- Mainnet transaction routes remain blocked except the status endpoint.
- The minimum withdrawal is fixed at 500 MGR in the backend and UI.
- Network fees are paid by Treasury, not the player.
- No Mainnet conversion, withdrawal, or payout is authorized by this documentation.

Production commit: `25875e77f51924703df08386f50e0fa9b2e870b5`.

## Important distinction from older preparation documents

Older files such as `mgr-mainnet-cutover-checklist.md` and `mgr-mainnet-wallet-address-precheck.md` describe an earlier preparation phase. Their statements that deployment, transfers, or on-chain checks are pending are historical and are superseded by the later owner-reported deployment/distribution record in the wallet registry and this status note. Do not use those older pending statements as the current operational state.

The registry is an owner-reported reconciliation, not an independent on-chain audit. The full hashes were supplied by the owner and mapped explicitly to their respective amounts and destination wallet categories; they have not been independently verified against an on-chain explorer in this repository.

## Safety boundary

This is documentation-only. Do not enable Mainnet operations, change Railway variables, migrate or alter player data, move funds, or change wallet assignments as part of this documentation update. Any future activation requires a separate explicit owner approval.
