# MGR Mainnet deployment preparation

Status: offline preparation only. No transaction has been signed or broadcast. No Mainnet contract has been deployed.

## Reviewed contract behavior

The current master and wallet FunC sources are the same implementation exercised by the Testnet sandbox suite. The master:

- Starts with zero total supply and a one-time genesis flag unset.
- Accepts genesis only from the configured Treasury address.
- Requires the genesis recipient to be that same Treasury address.
- Requires the exact fixed initial amount of 1,000,000,000 MGR at 9 decimals.
- Exposes no continuing administrator and reports `mintable=false`.
- Rejects legacy mint, admin-change, upgrade, and metadata-change operations.
- Supports standard Jetton transfers and burns. Therefore 1,000,000,000 MGR is the maximum initial issuance; total supply can later decrease if holders burn tokens.

The genesis operation sends the full initial supply to the Treasury Jetton wallet. It does not distribute the other four allocations automatically. Distribution to Liquidity, Prizes, Creator, and Development is a separate later set of owner-signed transfers that must be individually verified and reconciled.

## Reproducible offline build result (2026-12-08)

GitHub Actions workflow `MGR Mainnet offline preparation`, run #3, completed successfully against reviewed branch commit `0d9068f02f7f6b7fc8fd7b31d09d7a51d0411c5f`.

- Master source blob: `ec66512b54e33d0c2982d1cea23f20048f497d13`.
- Jetton Wallet source blob: `99422764d4da2b871e5c9137d7dd2f1c88dfab3f`.
- Compiled master code hash: `28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879`.
- Compiled wallet code hash: `ba2918c8947e9b25af9ac1b883357754173e5812f807a3d6e642a14709595395`.
- Offline-derived candidate master address: `UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ`.

The Mainnet test decoded the prepared StateInit, independently re-derived its address, checked the Treasury authority, absent continuing admin, exact metadata cell, one-time genesis opcode and exact 1,000,000,000 MGR internal transfer. This address is a deterministic offline candidate for these exact source/artifact inputs, **not a deployed or on-chain verified contract address**. Any source, compiler, wrapper, metadata or StateInit change requires recalculation and a fresh review.

## Mainnet preparation script

`scripts/prepare-mgr-mainnet.js` builds a deterministic StateInit and two TonConnect request payloads from the compiled master and wallet artifacts:

1. Deploy the master from the registered Treasury wallet.
2. Only after independent verification of the deployed master address and state, send the one-time genesis message from Treasury.

The script is offline. It does not sign, transmit, query the chain, access a wallet, or require secrets. It uses TON Mainnet global_id `-239` and the Treasury address from the owner-supplied Mainnet registry.

Before running, compile the exact reviewed sources:

```sh
npm run build:jetton
node scripts/prepare-mgr-mainnet.js
```

Run the offline structural checks:

```sh
node test-prepare-mgr-mainnet.mjs
```

The generated attached native amounts (0.05 for deploy; 0.35 for genesis, including 0.25 reserved for the Treasury Jetton wallet deployment) are copied from the Testnet preparation flow. They are message values, not guaranteed network fees. Re-estimate on Mainnet immediately before any future signature.

## Mainnet deployment gates

Do not sign or broadcast either request until all of the following are independently checked:

- The connected wallet is TON Mainnet and the full sender address equals the Treasury registry address.
- The locally compiled master and wallet artifacts come from the reviewed source commit.
- The generated master address is independently recomputed from StateInit and matches the prepared request.
- The metadata URI resolves to the approved permanent JSON and its image points to the approved Arweave image.
- The deployment request is reviewed separately from genesis; do not batch them into one approval.
- After deployment, query the master on Mainnet and verify code/hash, active state, zero supply before genesis, expected metadata and expected wallet code.
- Only then separately review and approve the one-time genesis request. After genesis, verify supply exactly 1,000,000,000 MGR, decimals 9, `mintable=false`, no admin, and Treasury Jetton wallet balance equal to the full supply.
- Keep the five later allocation transfers separate, individually signed, verified and reconciled.

## Explicit boundaries

- This document and script do not authorize deployment, genesis, distribution, liquidity provision, or Production changes.
- No seed phrase, private key, signing credential, or API secret belongs in this repository or application.
- Testnet master and balances remain separate and unchanged.
- No Mainnet contract address is claimed until the deployment is actually confirmed on-chain.
