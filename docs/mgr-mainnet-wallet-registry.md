# MGR Mainnet wallet registry

Status: Mainnet fixed-supply genesis completed. The owner reports four successful MGR transfers in Gram Wallet and confirms that Treasury holds exactly 595,000,000 MGR after distribution. The five MGR allocations sum to the fixed supply of 1,000,000,000 MGR. This is an owner-reported wallet reconciliation, not an independent on-chain audit performed by this repository.

**Network:** TON Mainnet (-239)  
**Token:** Mini Token (MGR), 9 decimals  
**Master contract:** `EQCUXalqACftfEjn4SFxFIKTezeYHJN6o_iqxJQuKU3K8z_V`  
**Raw master:** `0:945da96a0027ed7c48e7e121711482937b37981c937aa3f8aac4942e294dcaf3`  
**Fixed supply:** 1,000,000,000 MGR; mintable: false  
**Metadata:** https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU  
**Custody model:** self-custody; the owner retains all seed phrases/private keys. Never store secrets in this repository, Railway variables, or the Mini App.

## Owner wallets and final allocation

| Function | Wallet label | Public owner address | MGR balance / allocation | Share |
| --- | --- | --- | ---: | ---: |
| Treasury, rewards and conversions | MGR - TESORERÍA - MAINNET | UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1 | 595,000,000 | 59.5% |
| Liquidity | MGR - LIQUIDEZ - MAINNET | UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy | 170,000,000 | 17% |
| Prizes | MGR - PREMIOS - MAINNET | UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct- | 100,000,000 | 10% |
| Creator | MGR - CREADOR - MAINNET | UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a | 50,000,000 | 5% |
| Development | MGR - DESARROLLO - MAINNET | UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg | 85,000,000 | 8.5% |
| **Total** | | | **1,000,000,000** | **100%** |

Balances above reflect the owner's Gram Wallet confirmations. The Treasury balance of exactly 595,000,000 MGR was explicitly confirmed by the owner after the four transfers.

## Distribution receipts reported by the owner

All four outgoing transfers were confirmed as "Successful transfer" in Gram Wallet on 2026-12-08:

| Destination | Amount | Date/time shown by wallet | Transaction hash |
| --- | ---: | --- | --- |
| Liquidity | 170,000,000 MGR | 2026-12-08 23:44:45 | `1afa7160fda444d948506136578027f850c078bb0e7cef2883f975c50ac10970` |
| Prizes | 100,000,000 MGR | 2026-12-08 23:49:34 | `6018b0bd3b13c7c9562723c6e34fb4a5fc168874cd7a088e4fbc0c1a8679e689` |
| Creator | 50,000,000 MGR | 2026-12-08 23:51:45 | `6f4728d4a3c87b7b91c69ae53c7e3047c3e544f8bc56c92c6760e5f3d4e09498` |
| Development | 85,000,000 MGR | 2026-12-08 23:53:07 | `8c60b38600d83da658a6449dfd7aec9a295f88b22cb04cc71c8735daaf1d9959` |

The owner subsequently confirmed the Treasury Jetton balance is exactly 595,000,000 MGR. The four receipts plus this Treasury balance account for the complete fixed supply. The three full hashes above were supplied by the owner and mapped explicitly to Prizes (100M), Creator (50M), and Development (85M); they have not been independently verified against an on-chain explorer in this repository.

## Accounting and wallet boundaries

- Treasury's 595,000,000 MGR allocation is reserved for ecosystem rewards/conversions and funding player conversion and withdrawal obligations.
- Liquidity's 170,000,000 MGR is exclusively for liquidity and related actual TON/pool operations.
- Prizes' 100,000,000 MGR is exclusively for promotions, prizes, events and rewards.
- Creator's 50,000,000 MGR is the creator reserve, under the creator's own disposition.
- Development's 85,000,000 MGR is exclusively for ecosystem development and growth.

The four non-Treasury wallets must not be silently borrowed, pooled, or reassigned to rewards/conversions. These wallet allocations are distinct from the Mini Granja application's internal player ledger. The internal ledger must be audited and reconciled separately before any Mainnet conversion or withdrawal is enabled. Only normally earned crop seeds may be convertible; seeds granted by an administrator are gifts and must remain non-convertible.

## Safety and rollout

- This file contains public addresses only. Never add seed phrases, private keys, recovery codes, or signing credentials.
- The application must never custody keys or sign transactions on the owner's behalf.
- Wallet addresses are public configuration, not signing authority.
- Testnet and Mainnet addresses, balances, and ledgers must remain strictly separate.
- Do not enable Mainnet conversions, withdrawals, or payouts based only on this registry. First reconcile the application ledger, verify payout destinations and amounts, and obtain explicit owner approval for activation.
- No additional MGR minting is authorized; the supply is fixed and mintable is false.
- This registry records owner-provided Gram Wallet confirmations; it is not a substitute for an independent blockchain audit.
