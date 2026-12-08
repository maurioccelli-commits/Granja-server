# MGR Mainnet wallet registry

Status: addresses supplied by the owner for planned Mainnet use. Registry only; not yet verified on-chain or connected to application runtime.

**Network:** TON Mainnet  
**Custody model:** self-custody; the owner retains all seed phrases/private keys. Never store secrets in this repository, Railway variables, or the Mini App.

| Function | Wallet label | Public address | Intended accounting allocation |
| --- | --- | --- | --- |
| Treasury, rewards and conversions | MGR - TESORERÍA - MAINNET | UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1 | Manages the 595,000,000 MGR ecosystem rewards/conversions allocation, including funding player conversion and withdrawal obligations. |
| Liquidity | MGR - LIQUIDEZ - MAINNET | UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy | Exclusively manages up to 170,000,000 MGR assigned to liquidity and related actual TON/pool operations. |
| Prizes | MGR - PREMIOS - MAINNET | UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct- | Exclusively manages up to 100,000,000 MGR for promotions, prizes, events and rewards. |
| Creator | MGR - CREADOR - MAINNET | UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a | Exclusively manages the creator's 50,000,000 MGR reserve, under the creator's own disposition. |
| Development | MGR - DESARROLLO - MAINNET | UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg | Exclusively manages up to 85,000,000 MGR for ecosystem development and growth. |

## Accounting and wallet boundaries

The 595,000,000 MGR rewards/conversions sub-budget is administered by the Treasury wallet. The other four wallets have the separate functions shown above; their balances must not be silently borrowed, pooled, or reassigned to rewards/conversions.

The overall fixed-supply accounting remains:
- Ecosystem: 850,000,000 MGR, internally divided into rewards/conversions 595,000,000; liquidity 170,000,000; development/growth 85,000,000.
- Promotions/prizes: 100,000,000 MGR.
- Creator reserve: 50,000,000 MGR.
- Total: 1,000,000,000 MGR.

These are allocation ceilings, not proof that the balances have already been transferred to these wallets. The wallet registry must reconcile to the on-chain token supply and actual balances before Mainnet operations begin.

The five addresses above are public addresses provided by the owner. Before any funds are sent, independently verify in the wallet app that each address is on TON Mainnet and corresponds to the intended wallet label. Compare the full address character by character.

## Safety and rollout

- This file contains public addresses only. Never add seed phrases, private keys, recovery codes, or signing credentials.
- No TON or MGR has been transferred by this registry.
- No token contract has been deployed or changed.
- No DEX pool has been created and no liquidity has been deposited.
- Do not enable Mainnet operations based only on this document. Mainnet token deployment, wallet verification, allocation reconciliation, and explicit owner approval are separate prerequisites.
- Testnet and Mainnet addresses and ledgers must remain strictly separate.
- The application must treat wallet addresses as replaceable configuration, not hard-coded signing authority. The app must never custody keys or sign transactions on the owner's behalf.
