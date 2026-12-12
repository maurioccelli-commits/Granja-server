# MGR Mainnet cutover checklist

Status: preparation only. This document does not authorize Mainnet deployment, transfers, wallet connection, or liquidity operations.

## Non-negotiable boundaries

- Work and validation in this repository branch do not authorize changes to Production.
- Testnet and Mainnet must use separate contracts, wallet addresses, configuration, ledgers, and transaction verifiers.
- All five wallets are owner-controlled self-custody wallets. Never request, store, log, or transmit seed phrases, private keys, recovery codes, or signing credentials.
- The Mini App is not a custodian and must not sign transactions on the owner's behalf.
- No Mainnet operation is enabled until the owner explicitly approves that specific stage.
- Never borrow from, silently reassign, or automatically replenish one allocation using another allocation.

## 1. Verify the five owner wallets

Before sending any asset:

1. Open each wallet in Gram Wallet with the network explicitly set to TON Mainnet.
2. Compare the full public address shown by the wallet with `docs/mgr-mainnet-wallet-registry.md`, character by character.
3. Confirm the wallet label and intended role in the wallet app.
4. Independently recheck each address using a trusted TON Mainnet explorer or TON API immediately before any asset transfer; the previously reported `active` states are historical observations, not a live guarantee.
5. Record the verification date, network, full owner address, and explorer result. Do not record secrets.
6. Stop if any address, label, or network does not match. Do not infer a match from a shortened address.

The owner supplied a TON Center API v2 Mainnet read-only observation dated 2026-12-08 18:11 reporting all five accounts as `active`, each with 0.000049 TON. This is recorded in `docs/mgr-mainnet-wallet-registry.md`. It confirms reported account state at that observation time, but does not independently prove that each address matches its Gram Wallet label. Before sending assets, still compare each full address and label inside Gram Wallet and independently recheck the live Mainnet account.

## 2. Deploy and verify the Mainnet token

This stage requires a separate explicit owner approval.

- Deploy only the agreed MGR token configuration: fixed supply 1,000,000,000 MGR, 9 decimals, non-mintable, approved metadata.
- Verify the deployed master address and token metadata on TON Mainnet.
- Verify the initial supply and the actual recipient of the initial mint/distribution.
- Confirm that the Testnet master and balances remain separate and unchanged.
- Do not proceed if the deployed parameters differ from the approved configuration.

## 3. Allocate and reconcile the fixed supply

The allocation ceilings are:

| Wallet role | MGR allocation |
| --- | ---: |
| Treasury — rewards and conversions | 595,000,000 |
| Liquidity | 170,000,000 |
| Prizes and promotions | 100,000,000 |
| Creator reserve | 50,000,000 |
| Development and growth | 85,000,000 |
| **Total** | **1,000,000,000** |

Before any distribution, calculate and review the exact transaction plan. After distribution:

- Verify each destination is the intended token wallet for the correct owner wallet and the correct MGR master.
- Verify each transaction on TON Mainnet.
- Reconcile the five actual balances against the table and the fixed total supply.
- Record transaction hashes and confirmed amounts in an auditable ledger.
- Treat the figures above as allocation ceilings, not as proof of current balances.

Wallet responsibilities are strictly separated:

- Treasury administers only the 595,000,000 MGR rewards/conversions allocation, including player conversion and withdrawal obligations.
- Liquidity administers only the 170,000,000 MGR liquidity allocation.
- Prizes administers only the 100,000,000 MGR promotions, prizes, and events allocation.
- Creator is the owner's 50,000,000 MGR personal reserve and remains under the owner's free disposition.
- Development administers only the 85,000,000 MGR development/growth allocation.

## 4. Connect the application in read-only mode first

Only after wallet and token verification, and with explicit approval:

- Add the verified public Mainnet addresses as replaceable configuration, not signing authority.
- Display the active network and wallet role clearly in the admin console.
- Keep Mainnet player payouts, withdrawals, and any automated transfer actions disabled initially.
- Keep Testnet routes, proof verification, transaction verifiers, and accounting isolated from Mainnet.
- Do not expose treasury or reserve addresses in player-facing screens unless there is a clear product need.
- Never accept a Testnet transaction hash as evidence of a Mainnet transfer, or vice versa.

The first connection should be observational: display configured addresses and verified on-chain balances without moving funds.

## 5. Liquidity is a separate operation

- The 170,000,000 MGR liquidity allocation is reserved in the Liquidity wallet and must not be used for player conversions, prizes, creator withdrawals, or development.
- A pool does not exist merely because this allocation is reserved.
- The TON side of the pool must be funded separately and recorded only when TON is actually available.
- The ecosystem may finance TON liquidity progressively, as previously agreed, but each contribution must be explicitly accounted for and must not be represented as TON already deposited.
- Do not create a pool, approve token spending, or deposit either asset without a separate explicit owner approval and a reviewed transaction plan.

## 6. Final go-live gate

Mainnet operations remain disabled until every item below is true:

- [ ] All five wallet addresses are verified on TON Mainnet against their labels.
- [ ] MGR Mainnet master contract and metadata are verified.
- [ ] Fixed supply, decimals, and non-mintable status are verified.
- [ ] All five allocations are reconciled to actual on-chain balances and total 1,000,000,000 MGR.
- [ ] Mainnet and Testnet configuration and ledgers are demonstrably isolated.
- [ ] Admin display is read-only and correctly labels network, role, and verification status.
- [ ] Backup, audit, and recovery procedures are ready for the Mainnet ledger.
- [ ] The owner explicitly approves the specific Mainnet operation to be enabled.

A checked checklist is evidence of preparation, not automatic authorization to move funds. Each transfer, contract deployment, pool creation, and activation remains a separate owner decision.
