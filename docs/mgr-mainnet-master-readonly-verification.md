# MGR Mainnet master read-only verification

Status: implemented on the test branch only. The reader does not deploy, sign, send transactions, or access wallet keys.

## Scope

`mgr-mainnet-master-reader.js` queries TON Center Mainnet v2 and checks:

- Master account is active and the on-chain master code hash matches the reviewed compiled master.
- Master storage parses correctly; the one-time genesis authority equals the registered Treasury address and the next-admin field is empty.
- Stored Jetton Wallet code hash matches the reviewed compiled wallet code; the getter reports the same wallet code.
- Stored metadata URI equals the pinned Arweave JSON URI. The getter returns a content cell. The reviewed master code itself defines the on-chain name, symbol and decimals (`Mini Token`, `MGR`, `9`).
- `get_jetton_data` reports mintable=false and supply/state are consistent: either zero before genesis or exactly 1,000,000,000 MGR after genesis.
- `get_wallet_address(Treasury)` equals an independently derived Jetton Wallet address using the wallet StateInit formula.
- After genesis, the Treasury Jetton Wallet is active and `get_wallet_data` confirms the owner, master, wallet code and full 1,000,000,000 MGR balance.

## Candidate constants

- Master candidate: `UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ` (offline-derived; not deployed/confirmed).
- Treasury: `UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1`.
- Metadata JSON URI: `https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU`.
- Master code hash: `28622ebb220d0d98e974f88f51b0b53c82cc88375ce09c892ad8bc235a566879`.
- Jetton Wallet code hash: `ba2918c8947e9b25af9ac1b883357754173e5812f807a3d6e642a14709595395`.

## Interpretation

- `uninitialized`: no active master at the candidate address; stop. Do not send genesis.
- Active + matching code/storage/metadata/wallet checks + supply 0 + genesis flag false: deployment appears consistent and is waiting for genesis. This is not permission to send genesis.
- Active + matching checks + supply exactly 1,000,000,000 MGR + genesis flag true + Treasury Jetton Wallet holds the full supply: genesis appears complete.
- Any mismatch, unexpected supply, mintable=true, inactive Treasury Jetton Wallet after genesis, or balance mismatch is a hard stop.

## Limitations

TON Center is an indexer/API source, not independent cryptographic proof. The returned metadata content cell is confirmed present, while the stored URI is checked exactly; this reader does not yet decode every on-chain metadata dictionary entry. Before an irreversible transaction, cross-check account state/getters with another trusted Mainnet source or a locally verified lite-client query.

The reader validates that the configured authority address matches the Treasury registry entry; it cannot prove that a Gram Wallet label belongs to that address. That label-to-address mapping remains a user-side wallet verification.

## Run

```sh
npm run test:mainnet:reader
```

The test suite uses mocked responses only and makes no network requests.

The Testnet admin panel exposes this reader through a secret-protected GET endpoint (`/admin/mgr/mainnet-master/read-only`). The endpoint is hard-gated to Railway service `Granja-MGR-Testnet`; it is not available from Production. The admin panel button only displays the read-only result and cannot sign or send transactions.

## Boundaries

- Test branch only; no Production deployment.
- No Mainnet deploy, genesis, token transfer, pool creation, or wallet connection.
- Passing these checks is technical verification only, not authorization to sign or broadcast a transaction.