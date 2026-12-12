# MGR Mainnet wallet address pre-check

Status: local format validation completed; independent on-chain identity and balance verification still pending.

## Scope

This check validates only the five public friendly addresses recorded in `mgr-mainnet-wallet-registry.md`. It does not connect wallets to the application, sign transactions, query balances, or move funds.

## Results

All five supplied addresses passed these local checks:

- Friendly address decodes to exactly 36 bytes.
- URL-safe Base64 decoding succeeds.
- CRC16-XMODEM checksum matches the final two bytes.
- First byte is `0x51`, the bounceable friendly-address tag with the test-only flag clear.
- Workchain byte is `0x00` (workchain 0).

| Wallet label | Address | Format/checksum |
| --- | --- | --- |
| MGR - TESORERÍA - MAINNET | `UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1` | PASS |
| MGR - LIQUIDEZ - MAINNET | `UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy` | PASS |
| MGR - PREMIOS - MAINNET | `UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct-` | PASS |
| MGR - CREADOR - MAINNET | `UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a` | PASS |
| MGR - DESARROLLO - MAINNET | `UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg` | PASS |

## What this does not establish

- It does not prove that any address belongs to the wallet label shown.
- It does not prove that an account is deployed, active, or funded on TON Mainnet.
- It does not verify any MGR jetton-wallet address or token balance.
- It does not verify the MGR Mainnet master contract, which has not been deployed.
- It does not authorize transfers, contract deployment, liquidity provision, or enabling Mainnet operations.

## Required next verification

Before any transfer, open each wallet in Gram Wallet on TON Mainnet and compare the full public address character by character with the registry. Then independently query a trusted TON Mainnet explorer/API for each raw account address and record account status, native TON balance, and last transaction (if any). Once the MGR Mainnet master exists, separately verify each wallet's jetton-wallet address and MGR balance against the master contract.

The owner must confirm the wallet-to-label mapping. Keep the status as **format validated / on-chain pending** until those checks are completed.

No secrets are required or permitted for these checks. Never request or store seed phrases or private keys.
