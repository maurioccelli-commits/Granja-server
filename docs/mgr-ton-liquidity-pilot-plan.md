# MGR/TON liquidity pilot — preparation plan

Status: preparation only. The owner reports sending 2.7 TON to the LIQUIDEZ wallet; the owner visually confirmed receipt in the wallet; the supplied hash is recorded below as the incoming transfer reference. No pool has been created and no pool-deposit transaction has been approved for signing.

## Scope and fixed boundaries

- Network: TON Mainnet (-239).
- Jetton: Mini Token (MGR), 9 decimals.
- MGR master: `EQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V`.
- Candidate DEX: STON.fi, subject to final verification of the official pool interface, supported pool type, current fee configuration and master address.
- Liquidity wallet allocation: 170,000,000 MGR, exclusively reserved for liquidity.
- Treasury, Prizes, Creator and Development wallets are out of scope and must not be used.
- Mainnet MGR app conversion/withdrawal remains disabled. This plan does not change `MGR.activo=false` or `CFG.mgrTransactionsEnabled=false`.

## Proposed pilot amounts

- Personal TON contribution: 2.7 TON sent by the owner to the LIQUIDEZ wallet, as reported by the owner.
- Supplied incoming-transfer hash: `49dbbb9bf31110f00c4627961d36f7b2e955ae823f55bfc0a9d7bcce65f63a9f` (owner visually confirmed receipt; not independently audited by this assistant).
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

## Custody, accounting and ownership

- The LIQUIDEZ wallet is the sole agreed holder and administrator of the entire LP position (LP tokens/NFT, as applicable) for this pilot. No other wallet or party is to receive a portion of the LP position unless separately authorized in writing.
- The owner reports a personal contribution of 2.7 TON sent to the LIQUIDEZ wallet. The supplied hash is recorded above and remains visually confirmed by the owner in the wallet. The assistant has not independently audited the transaction on-chain.
- Planned accounting: reserve 0.3 TON outside the pool for network fees and transaction margin; up to 2.4 TON is the intended TON-side pool deposit. This is a plan, not an instruction to spend or transfer funds.
- The project contribution remains up to 8,500,000 MGR from the LIQUIDEZ allocation. Keep it separate from the owner's TON contribution in accounting.
- The LIQUIDEZ wallet controls signing for the LP position. Never put seed phrases or private keys in the repository or application.
- Preserve transaction hashes, pool address, token master, amounts, LP token/NFT identifiers (if applicable), timestamps, and fee details.
- Reconcile pool reserves and LP position independently against TON Mainnet after creation and after each later liquidity change.

## Public pool discovery

- A public web-index search for the exact MGR Jetton master and an MGR/TON STON.fi pair did not return a verifiable pool address or pair record. This is not proof that no pool exists: the final existence check must be performed in the live STON.fi Pools interface using the exact master address before selecting Create.

## Pre-launch checklist

- [ ] Confirm the official STON.fi interface and supported pool type for this exact MGR Jetton master.
- [ ] In the live STON.fi Pools interface, search the exact MGR master and confirm whether an MGR/TON pool already exists; do not create a duplicate.
- [ ] Verify the MGR master, 9 decimals, TON Mainnet network and destination wallet.
- [ ] Confirm the pool fee tier and exact fee distribution from the live configuration.
- [x] Record LIQUIDEZ wallet as sole holder/administrator of the LP position; no other LP owner without separate written authorization.
- [x] Owner visually confirmed the 2.7 TON receipt in the LIQUIDEZ wallet; independent on-chain audit remains a separate optional verification.
- [ ] Preview the initial deposit of no more than 2.4 TON and 8,500,000 MGR.
- [ ] Keep at least 0.3 TON outside the pool for network fees unless actual fee review supports a different amount.
- [ ] Obtain separate explicit approval immediately before signing any TON or Jetton transfer.
- [ ] Verify the resulting pool and LP position on-chain; only then update the operational registry.

## Explicit non-actions

This plan does not create a pool, send additional TON or MGR, approve a pool-deposit transaction, change Railway variables, modify player balances, enable Mainnet conversions/withdrawals, or reassign any of the five MGR allocations.
