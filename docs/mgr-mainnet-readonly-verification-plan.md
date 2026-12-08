# MGR Mainnet read-only wallet verification plan

Status: revised in the `mgr-testnet-integrated` branch to use individual TON Center API v2 account-state lookups instead of relying only on the v3 indexer. The live Mainnet addresses have not yet been queried successfully from this environment, so no live balance or account status is being asserted.

## Approved data source

Use TON Center API v2 Mainnet read-only endpoint:

- Base URL: `https://toncenter.com/api/v2`
- Account state: `POST /getAddressInformation` with JSON body `{ "address": "<friendly-or-raw-address>" }`. This is a read-only RPC call; POST is the documented transport method and does not send a blockchain transaction.
- Query each allowlisted address individually. Anonymous API calls are rate-limited, so the reader spaces requests by 1.1 seconds when no API key is configured.
- Jetton wallet lookup is a future step, only after the official MGR Mainnet jetton master address exists.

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

## Current implementation in the Testnet branch

- Module: `mgr-mainnet-wallet-reader.js`; it holds the five-address allowlist and performs five sequential read-only POST RPC requests to the fixed Mainnet `/getAddressInformation` endpoint. This avoids treating an omitted row in the v3 indexer response as if it were a wallet state.
- Admin route: `GET /admin/mgr/mainnet-wallets/read-only`; it is behind the existing admin-secret check and additionally refuses requests unless the runtime is the `Granja-MGR-Testnet` service with the application's configured network still set to Testnet.
- The endpoint does not accept caller-supplied addresses or URLs. It sends no POST requests and exposes no signing or transfer capability.
- The optional `TONCENTER_API_KEY` is read only from the Testnet service environment; it is not committed. Anonymous calls may be rate-limited.
- The admin panel requires a deliberate button press to query. A provider error aborts the read and is shown as unavailable; valid zero balances are shown as zero, not inferred from a missing indexer row.
- The displayed TON balance is native TON only. The displayed account state (`active`, `uninitialized`, or `frozen`) comes from the API v2 account-state response. `uninitialized` means there is no deployed contract; it does not by itself distinguish a never-funded `nonexist` account from an account that has received funds but has not been deployed. MGR Jetton balances are not queried because the MGR Mainnet master has not been deployed.
- The UI explicitly identifies TON Center as an indexer without cryptographic proof and reminds the owner to verify the wallet labels in Gram Wallet.
- A focused automated test, `test-mgr-mainnet-wallet-reader.mjs`, is included in the npm test sequence. It covers the fixed Mainnet host, individual read-only POST RPC requests, five-address allowlist, exact nanotons conversion, anonymous rate-limit spacing, and provider/malformed-response failures. The updated test has not yet been executed in this session.
- The change is committed to the Testnet branch only. No Railway deployment was triggered, and Production was not changed.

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

- TON API v2 `getAddressInformation`: https://docs.ton.org/api/v2/rpc/get-address-information
- TON account lifecycle (`nonexist`, `uninit`, `active`, `frozen`): https://docs.ton.org/v3/guidelines/dapps/transactions/foundations-of-blockchain
- TON Center API v2 reference: https://toncenter.com/api/v2
