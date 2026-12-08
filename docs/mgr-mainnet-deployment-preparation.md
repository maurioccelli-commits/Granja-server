# MGR Mainnet deployment preparation

Status: deploy-only offline preparation. No transaction has been signed or broadcast. No Mainnet contract has been deployed.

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

The Mainnet test decoded the prepared StateInit, independently re-derived its address, checked the Treasury authority, absent continuing admin, exact metadata cell and deployment opcode. This address is a deterministic offline candidate for these exact source/artifact inputs, **not a deployed or on-chain verified contract address**. Any source, compiler, wrapper, metadata or StateInit change requires recalculation and a fresh review.

## Current stage: deploy the master only

`scripts/prepare-mgr-mainnet.js` now generates exactly one TonConnect request: the master deployment. It does not generate or include a Genesis payload or request.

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

The generated deployment request attaches 0.05 native TON/GRAM as a message value copied from the Testnet preparation flow. It is **not a guaranteed network fee or a promise that this amount is sufficient**. Review the exact fee/total shown by Gram Wallet immediately before any future signature. Do not send a manual transfer to the candidate address: deployment requires the StateInit included in the TonConnect request.

## After deployment: mandatory read-only verification

Only after the owner separately approves and signs the deployment request:

- Query the candidate master on Mainnet.
- Verify active state, exact master code hash, parsed storage, zero supply, genesis flag false, Treasury authority, empty admin, Jetton Wallet code hash and approved metadata URI.
- Independently cross-check account state/getters with another trusted Mainnet source or a locally verified lite-client query.
- Confirm the Treasury Jetton Wallet address derived by the getter matches the independently derived address.

An active master with all checks passing and zero supply is a successful deployment, **not authorization for Genesis**. Genesis preparation will be a separate later stage, created only after that live verification and a separate explicit owner decision. No Genesis request is currently produced by the repository script.

## Mainnet deployment gates

Do not sign or broadcast the deployment request until all of the following are independently checked:

- The connected wallet is TON Mainnet and the full sender address equals the Treasury registry address.
- The locally compiled master and wallet artifacts come from the reviewed source commit.
- The generated master address is independently recomputed from StateInit and matches the prepared request.
- The metadata URI resolves to the approved permanent JSON and its image points to the approved Arweave image.
- The wallet displays the intended destination, StateInit, attached amount and fee before signing.

## Explicit boundaries

- This document and script do not authorize deployment, genesis, distribution, liquidity provision, or Production changes.
- No seed phrase, private key, signing credential, or API secret belongs in this repository or application.
- Testnet master and balances remain separate and unchanged.
- No Mainnet contract address is claimed until the deployment is actually confirmed on-chain.

## Treasury funding snapshot (owner-reported, 2026-12-08 18:59)

The owner supplied a successful TON Center API v2 read-only response reporting the registered Mainnet Treasury as active with 1.000012491 native TON (displayed as GRAM in the owner's wallet) and a non-zero last-transaction logical time. The four separately assigned wallets remained active at 0.000049 native TON each in that same response. This is an owner-provided observation, not an independent query performed by this repository or assistant. It confirms the reported funding snapshot only; it does not deploy the master or authorize signing.

## Wallet-connect integration boundary

The existing administrative TonConnect deployment flow is explicitly pinned to TON Testnet (network `-3`) and its Testnet Treasury. It must not be reused or relabeled for Mainnet. A separate Mainnet flow must independently validate network `-239`, the exact Mainnet Treasury sender, the candidate master destination, the single deploy message, and a fresh `validUntil` before enabling a signature. Until that separate flow is implemented and tested, the offline script output is preparation only and there is no in-app Mainnet signing path.


## Mainnet deploy-only artifact verified (2026-12-08)

GitHub Actions run [48172211622](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48172211622) completed successfully. It compiled the reviewed Jetton contracts, passed the offline Mainnet preparation and read-only master-reader checks, generated the unsigned deploy-only request, and uploaded artifact `mgr-mainnet-deploy-request` (artifact ID `16222882165`, SHA-256 `85c864141cb7afffb300b1bf38525d02090996e4ea28e184d1215a90adca0174`).

The generated artifact was inspected: stage `deploy_master_only`, network `-239`, Treasury `UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1`, candidate Master `UQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K82IQ`, one message only, amount `50000000` nanoTON, StateInit present, payload opcode `0xd372158c` (`top_up`). No Genesis request or mint operation is present. The request validity timestamp is generated during CI and is short-lived; it must be freshly generated by any future signing endpoint.

The separate Mainnet TonConnect signing UI/API is still not implemented. The existing admin TonConnect flow remains Testnet-only and must not be reused. No signature, broadcast, Mainnet deployment, Genesis, token distribution, or fund transfer occurred.

The general Tests workflow completed successfully in run [48172211542](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48172211542). The separate economy regression workflow failed on an existing crop-level test (`test-economia.js:459`, Ananá requires level 24); this is outside the Mainnet preparation path and is recorded as an unrelated failing check, not treated as a pass.


## Isolated Mainnet preview integration (2026-12-08)

Implemented on the Testnet branch only:

- `config/mgr-mainnet-deploy-template.json` stores the public StateInit and deploy payload generated by the reviewed CI build. It contains no signing key or wallet secret.
- `mgr-mainnet-deploy-request.js` validates a closed set of expected values (Mainnet global ID, Treasury friendly/raw address, candidate Master, exact 0.05 TON attachment, metadata, fixed supply, payload opcode and StateInit format) and produces a fresh 5-minute `validUntil` value.
- `GET /admin/mgr/mainnet-deploy-request` is protected by the existing admin secret and hard-gated to the `granja-mgr-testnet` Railway service with `CFG.tonNetwork === "testnet"`. It is read-only and returns one deploy message only.
- Admin UI has a separate Mainnet TonConnect instance, created only when the Mainnet connect button is pressed. It requires the exact Mainnet Treasury address and chain `-239`, then validates the server response and displays a preview.
- The Mainnet Deploy button requires a second explicit browser confirmation, fetches a fresh 5-minute request, revalidates every field and wallet/network binding, and only then calls `tonMainnetUI.sendTransaction`. The request is one deploy message only; it does not include Genesis. The owner must independently review and approve the operation in Gram Wallet, including the displayed network fee.
- After Gram Wallet returns a BOC, the UI does not claim success. It enables a separate read-only Mainnet master check that validates code hashes, Treasury, metadata, admin absence, zero supply and Jetton Wallet derivation. Testnet TonConnect flow remains separate and unchanged.

The Mainnet Treasury raw address was independently derived from the supplied friendly address and its CRC16-XMODEM checksum was verified: `0:d14904e1f4e2f2d25b85699519e183960571efa25676355ad23b2386e64a4843`.

Railway Testnet deployment `283aa861-ad91-44f6-8929-ee925d12732e` completed successfully. Production service was not deployed or modified. CI run [48173507591](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48173507591) for offline Mainnet preparation completed successfully. General Tests run [48173507605](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48173507605) passed the test suite and frontend syntax, with contract sandbox and later build checks still running at the time of this note.

A post-build CI check compares the committed template StateInit and payload byte-for-byte against a fresh generation from the compiled contract artifacts. It passed, along with the Mainnet admin preview boundary test, frontend JavaScript syntax check, full test suite, Jetton sandbox, Testnet preparation and offline Mainnet preparation in [Tests run 48173943867](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48173943867). The Mainnet offline workflow also passed in [run 48173943914](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48173943914).

The separate economy regression workflow remains failing on the pre-existing Ananá unlock-level test (the test attempts to plant before level 24); this does not alter the successful Mainnet preparation/preview checks. Railway Testnet latest deployment after the integration: `9d38191c-6d14-46d0-9f30-2b5d1ab5294d` SUCCESS. Production remains on `1ae9eb6d-9e7b-4eb5-a39c-7763b819dfe6` SUCCESS, untouched.


## Explicit-confirm Mainnet deployment UI (2026-12-08)

The Mainnet and Testnet controls share exactly one TonConnectUI instance. The instance is created lazily only after the user presses a connect button; the admin page no longer initializes a Testnet wallet session simply by opening the Payments tab. Before switching network, the UI disconnects an existing session only after a clear confirmation, then sets the requested chain before opening the wallet modal. This avoids competing TonConnect instances and stale network-bound sessions. The isolated Mainnet signing path is now available on the Testnet admin service only. It is not an automatic or server-side signer: no private key is held by the app. The only way to request the transaction is an administrator click followed by a browser confirmation and the user's approval inside Gram Wallet. Immediately before opening the wallet, the client fetches a fresh request and validates the exact Mainnet Treasury sender, network `-239`, candidate Master, one message, 0.05 TON attached value, StateInit, payload, metadata, fixed supply and absence of Genesis. If the wallet is changed/disconnected or the request expires, the action is blocked.

A wallet-returned BOC is treated only as a wallet response, not as proof of deployment. The separate read-only button queries TON Center and checks the on-chain master. Genesis remains a separate future operation and is not enabled by this UI.

- Tests run [48175573968](https://github.com/maurioccelli-commits/Granja-server/actions/runs/48175573968): SUCCESS, including full suite, frontend syntax, contract compilation, template StateInit byte comparison, TON Sandbox, offline Testnet/Mainnet request validation and read-only Mainnet reader tests.
- Railway Testnet deployment: `2f984da5-a595-4dcd-900e-3f1c2575ae7c` SUCCESS, branch `mgr-testnet-integrated`.
- No Mainnet transaction was signed or broadcast by this development work. No Genesis, MGR distribution, pool creation, or Production deployment occurred.


## Gram Wallet connection spinner investigation (2026-12-08)

The previous admin page created the Testnet TonConnectUI automatically when opening the Payments panel and then constructed a second Mainnet TonConnectUI when the Mainnet connect button was pressed. This meant two TonConnect UI instances for the same dApp origin/manifest and potentially competing persisted wallet sessions. The page now uses one lazy-created TonConnectUI instance, routes status callbacks according to the selected network, and switches the required chain only after disconnecting a different active session with explicit confirmation. The manifest display name is network-neutral (Mini Granja - MGR); the actual chain restriction remains set to `-3` or `-239` before the modal opens. No transaction or funds are involved in wallet connection.
