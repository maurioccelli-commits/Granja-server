# MGR/TON liquidity pilot — preparation plan

Status: planning only. No pool has been created and no funds have been transferred or approved for signing.

## Scope and fixed boundaries

- Network: TON Mainnet (-239).
- Jetton: Mini Token (MGR), 9 decimals.
- MGR master: `EQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V`.
- Candidate DEX: STON.fi, subject to final verification of the official pool interface, supported pool type, current fee configuration and master address.
- Liquidity wallet allocation: 170,000,000 MGR, exclusively reserved for liquidity.
- Treasury, Prizes, Creator and Development wallets are out of scope and must not be used.
- Mainnet MGR app conversion/withdrawal remains disabled. This plan does not change `MGR.activo=false` or `CFG.mgrTransactionsEnabled=false`.

## Proposed pilot amounts

- Personal TON contribution offered by the owner: up to 2.7 TON.
- Proposed reserve for network fees and transaction margin: 0.3 TON, not deposited into the pool.
- Proposed TON side of the initial pool: up to 2.4 TON.
- Proposed project MGR side: up to 8,500,000 MGR (5% of the 170,000,000 MGR liquidity allocation).
- Remaining MGR liquidity allocation outside the pool: 161,500,000 MGR.

These are planning ceilings, not transaction instructions. Actual fees must be checked in the wallet before signing. Do not spend the 0.3 TON reserve automatically; preserve a margin for the actual wallet and DEX transaction costs.

## Initial ratio and price formation

If the full proposed amounts are deposited together, the opening reserve ratio is:

- 8,500,000 MGR : 2.4 TON
- Implied spot ratio: approximately 3,541,666.6667 MGR per TON, or 0.000000282352941 TON per MGR.

This is only the initial pool ratio, not a price guarantee, valuation endorsement, or promise of future market price. The first liquidity deposit establishes the initial exchange ratio. Verify the exact amounts, decimals, pool address and transaction preview before any signature.

## Trading policy

1. A MGR buy sends TON into the pool and removes MGR from the pool (less any applicable fee mechanics).
2. A MGR sell sends MGR into the pool and removes TON.
3. Do not automatically replenish MGR after buys. This would change the pool ratio and could push the price down; it is not required for normal AMM operation.
4. Do not promise or defend a fixed MGR price. Price is formed by pool reserves and market trades.
5. Any future liquidity expansion is a separate, manually approved action. It must contribute both assets at the then-current pool ratio, after review of price impact, slippage, fees and the project's available TON.
6. Pool TON remains pool liquidity. It is not Treasury cash and must not be counted as spendable operating funds unless liquidity is deliberately withdrawn under an approved process.
7. Trading fees, protocol fees and LP fee entitlement must be confirmed from the actual STON.fi pool configuration and current documentation; do not hardcode an assumed fee percentage.

## Custody, accounting and ownership — required before deposit

- Record the exact wallet that will hold/control the LP position and who controls its signing keys. Never put seed phrases or private keys in the repository or application.
- Record the owner's 2.4 TON contribution separately from the project's 8,500,000 MGR contribution.
- Before creating the pool, explicitly agree and document beneficial ownership of the resulting LP position, fee entitlement, withdrawal authority, and how proceeds are split if liquidity is removed. Do not assume the LP tokens are automatically split 50/50 or that the wallet holding them alone determines the parties' economic agreement.
- Preserve transaction hashes, pool address, token master, amounts, LP token/NFT identifiers (if applicable), timestamps, and fee details.
- Reconcile pool reserves and LP position independently against TON Mainnet after creation and after each later liquidity change.

## Pre-launch checklist

- [ ] Confirm the official STON.fi interface and supported pool type for this exact MGR Jetton master.
- [ ] Confirm whether a pool for this pair already exists; do not create a duplicate.
- [ ] Verify the MGR master, 9 decimals, TON Mainnet network and destination wallet.
- [ ] Confirm the pool fee tier and exact fee distribution from the live configuration.
- [ ] Agree LP custody, beneficial ownership, fees and withdrawal authority in writing.
- [ ] Preview the initial deposit of no more than 2.4 TON and 8,500,000 MGR.
- [ ] Keep at least 0.3 TON outside the pool for network fees unless actual fee review supports a different amount.
- [ ] Obtain separate explicit approval immediately before signing any TON or Jetton transfer.
- [ ] Verify the resulting pool and LP position on-chain; only then update the operational registry.

## Explicit non-actions

This plan does not create a pool, send TON or MGR, approve a wallet transaction, change Railway variables, modify player balances, enable Mainnet conversions/withdrawals, or reassign any of the five MGR allocations.
