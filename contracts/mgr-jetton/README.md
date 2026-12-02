# MGR Jetton — fixed-supply contract specification

Status: implementation specification; no contract has been compiled or deployed yet.

## Approved token parameters

- Project: Mini Granja (not Seed Farm / Seed Farm Worldchain).
- Token name: Mini Token.
- Symbol: MGR.
- Network for development: TON Testnet only.
- Maximum initial supply: 1,000,000,000 MGR.
- Decimals: 9.
- Smallest unit: 0.000000001 MGR.
- Initial treasury / recipient: `0QCigPbBdC6DKWyun2v_29Zrh1ye5WdbuAXkTgqsyJXgbx_u`.
- Initial issuance in smallest units: `1000000000000000000` (1e18).
- Distribution: one initial mint to the treasury; future transfers/distributions are manual.
- No scheduled minting, automatic airdrops, or reward issuance from the contract.

## Required contract properties

1. Implement TON Jetton interoperability (TEP-74) and metadata format (TEP-64).
2. Wallet transfer, internal transfer, burn notification, excesses, and wallet-address discovery must follow the standard message formats.
3. The initial supply is issued once to the configured treasury during deployment/initialization.
4. After initialization, minting is permanently disabled in contract logic. It must not depend only on an administrator promising not to mint.
5. The deployed master must report `mintable = 0` through `get_jetton_data()`.
6. No admin-only upgrade path may permit replacing the contract with mintable code.
7. Metadata must report `name=Mini Token`, `symbol=MGR`, and `decimals=9`. Do not invent an image URL; add it only after a permanent asset URL is chosen.
8. Backend conversion and withdrawal accounting must use 9-decimal integer units and verify the canonical master address after deployment.

## Reference implementation review

The TON Core `ton-blockchain/jetton-contract` repository is a useful TEP-74 reference, but its current minter implementation is NOT safe to deploy unchanged for this project: it supports admin minting, admin upgrades, and metadata changes. A production candidate must remove those capabilities or prove they are permanently unreachable, and its getter must return non-mintable.

TON's documentation confirms that `get_jetton_data()` exposes total supply, mintable status, admin address, metadata, and wallet code. The MGR release gate is `mintable = 0`, correct total supply, and successful standard wallet transfer tests.

## Release gates (all required)

- Build the master and wallet contracts reproducibly.
- Run local emulator tests for initial supply, exact 9-decimal precision, transfers, burns, wallet derivation, and rejection of any mint/upgrade/admin mutation attempt.
- Verify `get_jetton_data()`: initial total supply equals 1e18, `mintable = 0`, metadata correct.
- Deploy only to TON Testnet after a separate explicit user approval.
- Verify the deployed master and treasury Jetton wallet on Testnet; send a small test transfer and verify both sides.
- Do not merge into `main`, change Railway production, or deploy to TON Mainnet without separate explicit approval.

## Current state

This document records the approved design only. The Testnet wallet address is the public destination address; never request or commit its seed phrase, private key, or wallet export. No signing secret belongs in GitHub, CI logs, or Railway environment variables unless a later reviewed deployment architecture explicitly requires a server signer (the current plan is manual treasury signing).
