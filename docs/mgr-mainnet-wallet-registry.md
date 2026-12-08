# MGR Mainnet wallet registry

Status: addresses supplied by the owner for planned Mainnet use. Registry only; not yet verified on-chain or connected to application runtime.

**Network:** TON Mainnet  
**Custody model:** self-custody; the owner retains all seed phrases/private keys. Never store secrets in this repository, Railway variables, or the Mini App.

| Function | Wallet label | Public address | Intended accounting allocation |
| --- | --- | --- | --- |
| Central treasury | MGR - TESORERÍA - MAINNET | UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1 | Central treasury / operational coordination; no additional MGR allocation |
| Liquidity | MGR - LIQUIDEZ - MAINNET | UQAISuyxSZU8sTWoy1Rjc9CtgiamivxmUL1TCu7Hyj3KklIy | Ecosystem liquidity sub-budget: up to 170,000,000 MGR |
| Prizes | MGR - PREMIOS - MAINNET | UQDz8y0hFoA1ONzgzjdyBdjc9imgJI1yr7_NyUP5t_Gfrct- | Promotions and prizes: up to 100,000,000 MGR |
| Creator | MGR - CREADOR - MAINNET | UQDvqwtp4Z7Ok2aIRU5HdLUWLqQQN3NmezfR1CW7wl1oEp4a | Creator reserve: up to 50,000,000 MGR |
| Development | MGR - DESARROLLO - MAINNET | UQAbYvzuEf8eKjJmnepVgpG54vhIZD6MT07ARryPyAcpRSYg | Ecosystem development/growth sub-budget: up to 85,000,000 MGR |

## Important accounting distinction

The ecosystem's 595,000,000 MGR rewards/conversions sub-budget remains a separate internal allocation. This registry does not assign it to a new wallet yet; the receiving/operating wallet and any player-liability model must be decided before Mainnet distribution.

The five addresses above are public addresses provided by the owner. Before any funds are sent, independently verify in the wallet app that each address is on TON Mainnet and corresponds to the intended wallet label. Do not rely on labels alone; compare the full address character by character.

## Safety and rollout

- This file contains public addresses only. Never add seed phrases, private keys, recovery codes, or signing credentials.
- No TON or MGR has been transferred by this registry.
- No token contract has been deployed or changed.
- No DEX pool has been created and no liquidity has been deposited.
- Do not enable Mainnet operations based only on this document. Mainnet token deployment, wallet verification, allocation reconciliation, and explicit owner approval are separate prerequisites.
- Testnet and Mainnet addresses and ledgers must remain strictly separate.
- The application must treat wallet addresses as replaceable configuration, not hard-coded signing authority. The app must never custody keys or sign transactions on the owner's behalf.
