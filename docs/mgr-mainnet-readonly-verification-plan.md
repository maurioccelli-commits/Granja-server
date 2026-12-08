# MGR Mainnet read-only wallet verification plan

Status: design only. No Mainnet wallet has been queried successfully in this work session; no runtime integration is enabled.

## Approved data source

Use TON Center API v3 Mainnet read-only endpoints:

- Base URL: `https://toncenter.com/api/v3`
- Account state: `GET /accountStates?address=<friendly-or-raw-address>&include_boc=false`
- Recent actions/transactions can be queried separately through the documented actions or transactions endpoints.
- Jetton wallet lookup: `GET /jetton/wallets` after the official MGR Mainnet jetton master address exists.

The corresponding Testnet base URL is `https://testnet.toncenter.com/api/v3`; it must never be used to label a result as Mainnet.

TON Center documents API v3 as an indexed data layer for account state, transactions, actions, and Jetton data. Its hosted API may rate-limit unauthenticated calls. An indexer response is useful operational evidence but is not a cryptographic proof; where stronger assurance is required, verify against an independent node/liteserver or explorer as well.

## Read-only verification workflow

For each of the five registry entries:

1. Read the exact friendly address from the registry.
2. Query Mainnet account state.
3. Record the canonical raw address, account status, native TON balance, and query timestamp/block reference when available.
4. Compare the canonical raw address with the address decoded locally from the friendly address.
5. Independently confirm the wallet label-to-address mapping in Gram Wallet. Chain data cannot reveal the user's private wallet label.
6. Keep the result as **on-chain pending** if the provider fails, returns no account, or data cannot be reconciled. Do not interpret provider errors as zero balance.
7. Store no API keys, wallet secrets, seed phrases, or private keys in the repository or application.

## MGR token verification (future)

The MGR Mainnet master contract does not yet exist. Therefore no MGR balance can currently be verified for these five wallets.

After the master contract is deployed and independently confirmed:

1. Query the Jetton master metadata and total supply.
2. Query the Jetton wallet corresponding to each owner address and the exact master address.
3. Verify that every returned Jetton wallet belongs to the expected owner and master.
4. Reconcile actual MGR balances against the allocation ceilings in the registry. The allocation ceilings are not proof of current balances.
5. Record discrepancies; never auto-transfer, rebalance, or borrow between wallets to make the ledger appear balanced.

## Operational restrictions

- This plan is read-only.
- No message-sending, transaction-signing, transfer, deployment, or DEX endpoints are permitted.
- Do not add a Mainnet API key to the application merely to perform this pre-check.
- Do not expose Mainnet balances as verified until a successful query and independent wallet-label confirmation both exist.
- Mainnet and Testnet configuration, ledgers, contracts, and balances must remain separate.
- No automatic enablement of Mainnet conversion or withdrawals follows from a successful read-only check.

## References

- TON API overview: https://docs.ton.org/api/overview
- TON Center API v3 overview: https://docs.ton.org/ecosystem/api/toncenter/v3/overview
- TON Center API v3 Mainnet reference: https://toncenter.com/v3/
