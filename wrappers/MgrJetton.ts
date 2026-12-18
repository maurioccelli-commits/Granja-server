import {
    Address,
    beginCell,
    Cell,
    Contract,
    contractAddress,
    ContractProvider,
    Sender,
    SendMode,
    toNano,
} from '@ton/core';

const OP_TOP_UP = 0xd372158c;
const OP_GENESIS = 0x4d475247;
const OP_INTERNAL_TRANSFER = 0x178d4519;
export const MGR_TOTAL_SUPPLY = 1_000_000_000n * 1_000_000_000n;

export type MgrJettonConfig = {
    treasury: Address;
    walletCode: Cell;
    metadataUri: string;
};

export function mgrJettonConfigToCell(config: MgrJettonConfig): Cell {
    const metadata = beginCell().storeStringRefTail(config.metadataUri).endCell();
    return beginCell()
        .storeCoins(0n)
        .storeBit(0) // genesis_done
        .storeAddress(config.treasury) // initial, one-time genesis authority
        .storeAddress(null) // no pending administrator
        .storeRef(config.walletCode)
        .storeRef(metadata)
        .endCell();
}

export class MgrJetton implements Contract {
    constructor(readonly address: Address, readonly init?: { code: Cell; data: Cell }) {}

    static createFromConfig(config: MgrJettonConfig, code: Cell, workchain = 0) {
        const data = mgrJettonConfigToCell(config);
        const init = { code, data };
        return new MgrJetton(contractAddress(workchain, init), init);
    }

    async sendDeploy(provider: ContractProvider, via: Sender, value = toNano('0.05')) {
        await provider.internal(via, {
            value,
            sendMode: SendMode.PAY_GAS_SEPARATELY,
            body: beginCell().storeUint(OP_TOP_UP, 32).storeUint(0, 64).endCell(),
        });
    }

    static genesisMessage(treasury: Address, amount = MGR_TOTAL_SUPPLY, walletTonAmount = toNano('0.25')) {
        const internalTransfer = beginCell()
            .storeUint(OP_INTERNAL_TRANSFER, 32)
            .storeUint(0, 64)
            .storeCoins(amount)
            .storeAddress(null)
            .storeAddress(null)
            .storeCoins(0n)
            .storeBit(0) // empty forward_payload
            .endCell();

        return beginCell()
            .storeUint(OP_GENESIS, 32)
            .storeUint(0, 64)
            .storeAddress(treasury)
            .storeCoins(walletTonAmount)
            .storeRef(internalTransfer)
            .endCell();
    }

    async sendGenesis(
        provider: ContractProvider,
        via: Sender,
        treasury: Address,
        amount = MGR_TOTAL_SUPPLY,
        walletTonAmount = toNano('0.25'),
    ) {
        await provider.internal(via, {
            value: walletTonAmount + toNano('0.1'),
            sendMode: SendMode.PAY_GAS_SEPARATELY,
            body: MgrJetton.genesisMessage(treasury, amount, walletTonAmount),
        });
    }

    async getJettonData(provider: ContractProvider) {
        const result = await provider.get('get_jetton_data', []);
        return {
            totalSupply: result.stack.readBigNumber(),
            mintable: result.stack.readBoolean(),
            adminAddress: result.stack.readAddressOpt(),
            content: result.stack.readCell(),
            walletCode: result.stack.readCell(),
        };
    }

    async getWalletAddress(provider: ContractProvider, owner: Address) {
        const result = await provider.get('get_wallet_address', [{
            type: 'slice',
            cell: beginCell().storeAddress(owner).endCell(),
        }]);
        return result.stack.readAddress();
    }
}
