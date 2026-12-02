import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Blockchain } from '@ton/sandbox';
import { Cell, beginCell, contractAddress, toNano } from '@ton/core';
import { internal } from '@ton/sandbox';

const OP_TOP_UP = 0xd372158c;
const OP_GENESIS = 0x4d475247;
const OP_TRANSFER = 0xf8a7ea5;
const OP_BURN = 0x595f07bc;
const OP_INTERNAL_TRANSFER = 0x178d4519;
const SUPPLY = 1_000_000_000n * 1_000_000_000n;

const masterArtifact = JSON.parse(readFileSync('build/MgrJetton.compiled.json', 'utf8'));
const walletArtifact = JSON.parse(readFileSync('build/MgrJettonWallet.compiled.json', 'utf8'));
const masterCode = Cell.fromBoc(Buffer.from(masterArtifact.hex, 'hex'))[0];
const walletCode = Cell.fromBoc(Buffer.from(walletArtifact.hex, 'hex'))[0];
const blockchain = await Blockchain.create();
const treasury = await blockchain.treasury('mgr-treasury');

const metadata = beginCell().storeStringRefTail('https://example.invalid/mgr/metadata.json').endCell();
const data = beginCell()
  .storeCoins(0n)
  .storeBit(0)
  .storeAddress(treasury.address)
  .storeAddress(null)
  .storeRef(walletCode)
  .storeRef(metadata)
  .endCell();
const init = { code: masterCode, data };
const address = contractAddress(0, init);

const master = blockchain.openContract({
  address,
  init,
  async sendDeploy(provider, via, value = toNano('0.05')) {
    await provider.internal(via, {
      value,
      body: beginCell().storeUint(OP_TOP_UP, 32).storeUint(0, 64).endCell(),
    });
  },
  async sendGenesis(provider, via, amount = SUPPLY) {
    const internalTransfer = beginCell()
      .storeUint(OP_INTERNAL_TRANSFER, 32)
      .storeUint(0, 64)
      .storeCoins(amount)
      .storeAddress(null)
      .storeAddress(null)
      .storeCoins(0n)
      .storeBit(0)
      .endCell();
    const body = beginCell()
      .storeUint(OP_GENESIS, 32)
      .storeUint(0, 64)
      .storeAddress(treasury.address)
      .storeCoins(toNano('0.25'))
      .storeRef(internalTransfer)
      .endCell();
    await provider.internal(via, { value: toNano('0.4'), body });
  },
  async sendRaw(provider, from, body) {
    return await blockchain.sendMessage(internal({
      from: from.toString(),
      to: address.toString(),
      value: toNano('0.4'),
      body,
    }));
  },
  async getJettonData(provider) {
    const result = await provider.get('get_jetton_data', []);
    return {
      totalSupply: result.stack.readBigNumber(),
      mintable: result.stack.readBoolean(),
      adminAddress: result.stack.readAddressOpt(),
    };
  },
  async getWalletAddress(provider, owner) {
    const result = await provider.get('get_wallet_address', [{
      type: 'slice',
      cell: beginCell().storeAddress(owner).endCell(),
    }]);
    return result.stack.readAddress();
  },
});

await master.sendDeploy(treasury.getSender());
let state = await master.getJettonData();
assert.equal(state.totalSupply, 0n, 'supply starts at zero before genesis');
assert.equal(state.mintable, false, 'master must report mintable=false before genesis');
assert.equal(state.adminAddress, null, 'no continuing admin is exposed');

const attacker = await blockchain.treasury('mgr-attacker');
const masterProvider = blockchain.provider(address);
async function assertRejectedWithoutSupplyChange(sender, body, label) {
  const trace = await master.sendRaw(masterProvider, sender.address, body);
  const masterTx = trace.transactions.find((tx) => tx.address.toString() === address.toString());
  assert.ok(masterTx, label + ': master transaction must be present in trace');
  assert.equal(masterTx.description.type, 'generic', label + ': master transaction must be a generic transaction');
  assert.equal(masterTx.description.aborted, true, label + ': master must abort the invalid message');
  const after = await master.getJettonData();
  assert.equal(after.totalSupply, 0n, label + ': rejected message must not alter total supply');
}

// Genesis must be rejected unless it comes from the exact treasury.
const validGenesisBody = (destination, amount = SUPPLY) => {
  const internalTransfer = beginCell()
    .storeUint(OP_INTERNAL_TRANSFER, 32).storeUint(0, 64)
    .storeCoins(amount).storeAddress(null).storeAddress(null)
    .storeCoins(0n).storeBit(0).endCell();
  return beginCell().storeUint(OP_GENESIS, 32).storeUint(0, 64)
    .storeAddress(destination).storeCoins(toNano('0.25'))
    .storeRef(internalTransfer).endCell();
};
await assertRejectedWithoutSupplyChange(
  attacker,
  validGenesisBody(treasury.address),
  'unauthorized genesis sender'
);
await assertRejectedWithoutSupplyChange(
  treasury,
  validGenesisBody(treasury.address, SUPPLY - 1n),
  'wrong genesis amount'
);
await assertRejectedWithoutSupplyChange(
  treasury,
  validGenesisBody(attacker.address),
  'genesis destination other than treasury'
);
await assertRejectedWithoutSupplyChange(
  treasury,
  beginCell().storeUint(OP_GENESIS, 32).storeUint(0, 64).endCell(),
  'malformed genesis body'
);

// Legacy administration/mint opcodes are not supported by this fixed-supply master.
for (const [opcode, label] of [
  [0x642b7d07, 'legacy mint'],
  [0x6501f354, 'legacy change_admin'],
  [0xfb88e119, 'legacy claim_admin'],
  [0x7431f221, 'legacy drop_admin'],
  [0x2508d66a, 'legacy upgrade'],
  [0xcb862902, 'legacy change_metadata_uri'],
]) {
  const body = beginCell().storeUint(opcode, 32).storeUint(0, 64).endCell();
  await assertRejectedWithoutSupplyChange(treasury, body, label);
}

await master.sendGenesis(treasury.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY, 'genesis issues exactly 1,000,000,000 MGR at 9 decimals');
assert.equal(state.mintable, false, 'master must remain non-mintable after genesis');
assert.equal(state.adminAddress, null, 'master must expose no administrator after genesis');

// A forged bounced internal_transfer must not reset the one-time genesis flag or supply.
const forgedBounceBody = beginCell()
  .storeUint(0xffffffff, 32) // bounced-message prefix
  .storeUint(OP_INTERNAL_TRANSFER, 32)
  .storeUint(0, 64)
  .storeCoins(SUPPLY)
  .storeAddress(null)
  .storeAddress(null)
  .storeCoins(0n)
  .storeBit(0)
  .endCell();
const forgedBounce = await blockchain.sendMessage(internal({
  from: attacker.address.toString(),
  to: address.toString(),
  value: toNano('0.1'),
  bounced: true,
  body: forgedBounceBody,
}));
const forgedBounceTx = forgedBounce.transactions.find((tx) => tx.address.toString() === address.toString());
assert.ok(forgedBounceTx, 'forged bounce must reach master');
assert.equal(forgedBounceTx.description.type, 'generic');
assert.equal(forgedBounceTx.description.aborted, true, 'master must reject a bounce not sent by the treasury Jetton wallet');
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY, 'forged bounce must not reduce the fixed supply');

const jettonWalletAddress = await master.getWalletAddress(treasury.address);
const walletProvider = blockchain.provider(jettonWalletAddress);
const walletData = await walletProvider.get('get_wallet_data', []);
assert.equal(walletData.stack.readBigNumber(), SUPPLY, 'the treasury Jetton wallet must actually receive the full initial supply');

// Standard TEP-74 wallet transfer: 100 MGR from treasury to a second owner.
const recipient = await blockchain.treasury('mgr-recipient');
const transferAmount = 100n * 1_000_000_000n;
const transferBody = beginCell()
  .storeUint(OP_TRANSFER, 32)
  .storeUint(1, 64)
  .storeCoins(transferAmount)
  .storeAddress(recipient.address)
  .storeAddress(treasury.address)
  .storeBit(0) // no custom payload
  .storeCoins(0n) // no forward TON notification
  .storeBit(0) // empty forward payload
  .endCell();
const treasuryJettonWallet = blockchain.openContract({
  address: jettonWalletAddress,
  async sendTransfer(provider, via, body) {
    await provider.internal(via, { value: toNano('0.2'), body });
  },
  async sendBurn(provider, via, body) {
    await provider.internal(via, { value: toNano('0.1'), body });
  },
});
const transferResult = await treasuryJettonWallet.sendTransfer(treasury.getSender(), transferBody);
console.log('transfer trace', transferResult.transactions.map((tx) => ({ address: tx.address.toString(), aborted: tx.description.type === 'generic' ? tx.description.aborted : null, exitCode: tx.description.type === 'generic' ? tx.description.computePhase.exitCode : null, actionCode: tx.description.type === 'generic' ? tx.description.actionPhase?.resultCode : null })));

const recipientWalletAddress = await master.getWalletAddress(recipient.address);
const recipientWalletProvider = blockchain.provider(recipientWalletAddress);
const recipientWalletData = await recipientWalletProvider.get('get_wallet_data', []);
assert.equal(recipientWalletData.stack.readBigNumber(), transferAmount, 'recipient wallet must receive the transferred Jettons');
const treasuryAfterTransfer = await walletProvider.get('get_wallet_data', []);
assert.equal(treasuryAfterTransfer.stack.readBigNumber(), SUPPLY - transferAmount, 'sender wallet balance must decrease by the transfer amount');

// Standard TEP-74 burn: burn 25 MGR from the treasury wallet.
const burnAmount = 25n * 1_000_000_000n;
const burnBody = beginCell()
  .storeUint(OP_BURN, 32)
  .storeUint(2, 64)
  .storeCoins(burnAmount)
  .storeAddress(treasury.address)
  .storeBit(0) // no custom payload
  .endCell();
await treasuryJettonWallet.sendBurn(treasury.getSender(), burnBody);

state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY - burnAmount, 'master supply must decrease after a verified burn');
const treasuryAfterBurn = await walletProvider.get('get_wallet_data', []);
assert.equal(treasuryAfterBurn.stack.readBigNumber(), SUPPLY - transferAmount - burnAmount, 'treasury wallet balance must decrease after burn');

await master.sendGenesis(treasury.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY - burnAmount, 'a repeated genesis call must not inflate supply after the burn');

console.log('MGR Jetton sandbox tests passed');
