# MGR Jetton — fixed-supply contract

Status: master and wallet contracts compile; emulator tests for genesis, transfers, burns, and replay protection pass. No on-chain deployment has occurred.

## Approved token parameters

- Project: Mini Granja (not Seed Farm / Seed Farm Worldchain).
- Token name: Mini Token.
- Symbol: MGR.
- Development network: TON Testnet only.
- Initial supply: 1,000,000,000 MGR.
- Decimals: 9.
- Smallest unit: 0.000000001 MGR.
- Treasury / initial recipient: `0QCigPbBdC6DKWyun2v_29Zrh1ye5WdbuAXkTgqsyJXgbx_u`.
- Initial supply in smallest units: `1000000000000000000` (1e18).
- Distribution after genesis: manual transfers from treasury.
- No automatic minting, scheduled issuance, or airdrops.

## Implementation

- `master.fc`: TEP-74 master derived from the TON reference implementation.
- `jetton-wallet.fc`: standard Jetton wallet implementation and message handling.
- `genesis` is a project-specific one-time operation. It accepts exactly 1e18 units, only from the treasury recorded in initial contract data, and only sends the full supply to that same treasury.
- The master stores a `genesis_done` flag. A second genesis operation is rejected.
- The master getter returns `mintable = false` and no administrator.
- Administrator transfer, metadata mutation, and code-upgrade handlers were removed from the master.
- Metadata exposes `name=Mini Token`, `symbol=MGR`, and `decimals=9`. A TEP-64 off-chain JSON file now exists at `public/mgr-token-metadata.json`; its immutable commit-pinned URL is `https://raw.githubusercontent.com/maurioccelli-commits/Granja-server/bd2ed361a72ad7c3bc009eaa728c24e0f52e9752/public/mgr-token-metadata.json`. The JSON still points to the existing repository icon, not the newly selected official “Granja espacial” artwork; that artwork has not yet been committed to this branch. This is a public GitHub-hosted candidate, not IPFS/Arweave; confirm hosting choice before Testnet deployment.
- `wrappers/MgrJetton.ts` constructs the initial state and genesis message. It does not contain or request private keys.

## Tests and verification status

The successful GitHub Actions run `46932285266` (commit `7b2b82c`) verified server tests, contract compilation, initial supply, treasury wallet allocation, TEP-74 transfer, burn, replay protection, rollback after a genuine bounced genesis transfer, rejection of unauthorized genesis, a non-fixed amount, a recipient other than the treasury, a truncated genesis payload, and all six legacy mint/admin/upgrade/metadata opcodes. The workflow now also runs `npm audit`; it reports a Zod advisory through the TON dependency tree. The audit is non-blocking so functional tests still execute.

The current sandbox suite also includes a forged-bounce negative test: it injects a bounced `internal_transfer` from an attacker, asserts that the master rejects the message, and verifies that total supply remains unchanged. This test and the full server/contract suite passed in GitHub Actions run `46932720460` (commit `d080e452316b0dec4ed3172bbda7c4e2ba01e194`). The suite also exercises a genuine bounced genesis transfer: deliberately incompatible executable wallet code causes the calculated treasury Jetton wallet to abort its incoming transfer; the authenticated bounce rolls the initial supply back to zero. Additional negative tests reject unauthorized genesis, a non-fixed amount, a destination other than the treasury, a truncated TL-B genesis payload, and legacy mint/admin/upgrade/metadata opcodes. These tests passed in the same run.

CI workflow: install dependencies, report high-severity npm audit findings, run server tests, compile master/wallet with TON Blueprint / FunC 0.4.6, then run TON Sandbox tests.

### Dependency advisory review

GitHub's advisory database currently flags `GHSA-mrhx-c7xc-m3w5` for Zod versions below 4.6.6, and `npm audit` reports it through the TON dependency tree. However, the associated `CVE-2023-54404` record is now explicitly marked **Rejected** by the NVD/CVE process. The rejection states that the reported memory growth is proportional to data already allocated by `JSON.parse`, is reachable only without an application request-size limit, and reflects expected validator behavior rather than a Zod defect. Therefore this should be tracked as an unresolved package-audit/advisory discrepancy, not represented as a confirmed exploitable vulnerability in this application.

The upstream `@ton/ton` package declares Zod 3 (`^3.21.4`), and its `TonClient4` source uses the Zod 3 single-argument `z.record()` form. A blind override to Zod 4 is not safe. Do not force an incompatible major upgrade merely to silence the audit. Before release, review the actual runtime reachability and request-size limits, check whether TON has published a compatible dependency update, and document the accepted risk or use a separately tested patch. The audit remains non-blocking until this is resolved deliberately.

Latest CI run, including forged-bounce rejection, server tests, FunC compilation, and TON Sandbox: https://github.com/maurioccelli-commits/Granja-server/actions/runs/46932720460

## Remaining release gates

- Complete an independent review of bounce handling and wallet/master message validation before deployment.
- Resolve or formally assess the Zod advisory discrepancy and decide whether npm audit can become blocking again.
- Review the generated master/wallet code and initialization data before signing.
- Commit the selected official “Granja espacial” icon and update the metadata image URL; confirm whether commit-pinned GitHub hosting is acceptable or whether immutable decentralized hosting (IPFS/Arweave) is preferred.
- Deploy only to TON Testnet after separate explicit approval.
- Verify the deployed master, wallet address, supply, decimals, and a small test transfer on Testnet.
- Do not merge into `main`, deploy Railway production, or deploy TON Mainnet without separate explicit approval.

Never request or commit the treasury seed phrase, private key, or wallet export. The selected treasury address is public; signing remains manual in the user's wallet.
