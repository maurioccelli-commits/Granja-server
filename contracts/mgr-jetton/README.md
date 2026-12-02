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
- Metadata exposes `name=Mini Token`, `symbol=MGR`, and `decimals=9`. The metadata URI is supplied in initial data; a permanent public JSON asset URL must be selected before deployment.
- `wrappers/MgrJetton.ts` constructs the initial state and genesis message. It does not contain or request private keys.

## Tests and verification status

The last successful GitHub Actions run (`46928148073`) verified the positive flow: server tests, contract compilation, initial supply, treasury wallet allocation, TEP-74 transfer, burn, and replay protection. That run predates the newest negative-test additions, so it does not certify the current branch head.

Negative tests for unauthorized/malformed messages and forged bounced messages were attempted but temporarily removed from the active test file because the TON Sandbox message-injection path was not behaving as expected. The master contract still contains the strengthened bounce-authentication checks, but that specific branch is not yet covered by a passing sandbox test.

CI workflow: server tests, master/wallet compilation with TON Blueprint / FunC 0.4.6, then TON Sandbox tests.

Last successful positive-flow CI run: https://github.com/maurioccelli-commits/Granja-server/actions/runs/46928148073

## Remaining release gates

- Obtain a successful CI run for the current branch head, including the new negative tests and forged-bounce test.
- Review the generated master/wallet code and initialization data before signing.
- Confirm the final metadata JSON and permanent icon URL.
- Deploy only to TON Testnet after separate explicit approval.
- Verify the deployed master, wallet address, supply, decimals, and a small test transfer on Testnet.
- Do not merge into `main`, deploy Railway production, or deploy TON Mainnet without separate explicit approval.

Never request or commit the treasury seed phrase, private key, or wallet export. The selected treasury address is public; signing remains manual in the user's wallet.
