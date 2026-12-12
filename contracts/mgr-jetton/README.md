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
- Treasury / initial recipient: `0QCSPbzYDiZd-eRY9PHBbJJBNpbLZi8ehpWkyIHCn9moe0wJ`.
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
- Official immutable TEP-64 metadata JSON: `https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU`.
- Official immutable “Granja espacial” icon: `https://arweave.net/q1PrB6-3uby8S3KfeIR8sylmj3U137X7LorLewuacNQ`. The JSON references this icon. A GitHub copy remains in `public/mgr-token-metadata.json` and `public/mgr-icon-official.jpg` as a development backup.
- At deployment configuration time, pass the metadata URL above as `metadataUri` to `MgrJetton.createFromConfig`. The wrapper stores that URI in the Jetton master content cell; the contract does not fetch or validate the off-chain JSON itself.
- `wrappers/MgrJetton.ts` constructs the initial state and genesis message. It does not contain or request private keys.

## Tests and verification status

The successful GitHub Actions run `46932285266` (commit `7b2b82c`) verified server tests, contract compilation, initial supply, treasury wallet allocation, TEP-74 transfer, burn, replay protection, rollback after a genuine bounced genesis transfer, rejection of unauthorized genesis, a non-fixed amount, a recipient other than the treasury, a truncated genesis payload, and all six legacy mint/admin/upgrade/metadata opcodes. On the current `mgr-testnet-integrated` branch, `package.json` overrides Zod to `^4.6.7`. GitHub Actions run `496` on commit `7177bce` completed `npm install` and `npm audit --audit-level=high`; the log reports `found 0 vulnerabilities`. This confirms that the current CI installation did not report the earlier Zod advisory, but it does not by itself prove compatibility of every TON SDK code path with the overridden Zod major version.

The current sandbox suite also includes a forged-bounce negative test: it injects a bounced `internal_transfer` from an attacker, asserts that the master rejects the message, and verifies that total supply remains unchanged. This test and the full server/contract suite passed in GitHub Actions run `46932720460` (commit `d080e452316b0dec4ed3172bbda7c4e2ba01e194`). The suite also exercises a genuine bounced genesis transfer: deliberately incompatible executable wallet code causes the calculated treasury Jetton wallet to abort its incoming transfer; the authenticated bounce rolls the initial supply back to zero. Additional negative tests reject unauthorized genesis, a non-fixed amount, a destination other than the treasury, a truncated TL-B genesis payload, and legacy mint/admin/upgrade/metadata opcodes. These tests passed in the same run.

CI workflow: install dependencies, report high-severity npm audit findings, run server tests, compile master/wallet with TON Blueprint / FunC 0.4.6, then run TON Sandbox tests.

### Dependency and Zod compatibility review

The current branch overrides Zod to `^4.6.7`. GitHub Actions run `47561262284` (run number 496, commit `7177bce`) completed dependency installation and `npm audit --audit-level=high`; the log reports `found 0 vulnerabilities`. This means the current CI installation did not report the earlier Zod advisory.

A separate compatibility check remains necessary: upstream `@ton/ton` has historically declared Zod 3 and used Zod 3 APIs such as the single-argument `z.record()` form. A clean audit is not proof that every SDK code path works with Zod 4. Before release, record the exact resolved Zod version in CI (for example with `npm ls zod`), run an explicit smoke test of the TON client paths used by this application, and add a reproducible lockfile or otherwise pin the dependency tree. Do not treat the override as fully validated until those checks pass.

Latest CI run, including forged-bounce rejection, server tests, FunC compilation, and TON Sandbox: https://github.com/maurioccelli-commits/Granja-server/actions/runs/46932720460

## Remaining release gates

- Complete an independent review of bounce handling and wallet/master message validation before deployment.
- Confirm the exact resolved Zod version, test the TON SDK runtime paths against the Zod 4 override, and make dependency resolution reproducible with a lockfile.
- Review the generated master/wallet code and initialization data before signing.
- Confirm that the Arweave metadata JSON and icon URLs are publicly retrievable before Testnet deployment.
- Deploy only to TON Testnet after separate explicit approval.
- Verify the deployed master, wallet address, supply, decimals, and a small test transfer on Testnet.
- Do not merge into `main`, deploy Railway production, or deploy TON Mainnet without separate explicit approval.

Never request or commit the treasury seed phrase, private key, or wallet export. The selected treasury address is public; signing remains manual in the user's wallet.
