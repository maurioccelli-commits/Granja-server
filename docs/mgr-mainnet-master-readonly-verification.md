# MGR Mainnet master read-only verification

Status: prepared on the test branch only. This tool does not deploy, sign, send transactions, or access wallet keys.

## Purpose

The reader `mgr-mainnet-master-reader.js` queries the fixed TON Center Mainnet v2 API for the offline-derived candidate master address:

`UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ`

It performs two read-only calls:

1. `getAddressInformation` to inspect account state and retrieve the deployed code BOC.
2. `runGetMethod(get_jetton_data)` to read total supply and mintable flag.

It hashes the returned code cell and compares it with the reviewed compiled master code hash:

`28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879`

## Interpretation

- `uninitialized`: no active master at the candidate address; stop. Do not send genesis.
- `active` + matching code hash + supply 0 + mintable false: master deployment appears consistent and is waiting for genesis. This is not permission to send genesis.
- `active` + matching code hash + supply exactly 1,000,000,000 MGR (nano-units 1e18) + mintable false: genesis appears present; continue with separate Jetton-wallet and balance reconciliation.
- Any code hash mismatch, unexpected supply, or mintable=true is a hard stop.

## Important limitations

This first reader does not yet decode and validate the on-chain metadata cell, Jetton wallet code cell, admin address stack item, or Treasury Jetton-wallet balance. It also cannot prove that a Gram Wallet label corresponds to the registry role. Those checks remain required before considering distribution or enabling Mainnet conversion/withdrawals.

TON Center is an indexer/API source, not independent cryptographic proof. For high-assurance confirmation, cross-check the master account and getter results with another trusted Mainnet source or a locally verified lite-client query.

## Run locally

After installing the project dependencies:

```sh
npm run test:mainnet:reader
```

The test suite uses mocked responses and makes no network requests. The live function accepts an optional API key through its caller; no API key is embedded in the repository.

## Boundaries

- Test branch only; no Production deployment.
- No Mainnet deploy, genesis, token transfer, pool creation, or wallet connection.
- The candidate address remains unconfirmed until an actual deployment is independently observed on-chain.
- Passing this reader is a technical check only, not authorization to sign or broadcast a transaction.