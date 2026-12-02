import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Blockchain, internal } from '@ton/sandbox';
import { Cell, beginCell, contractAddress, toNano, Dictionary } from '@ton/core';
import { createHash } from 'node:crypto';

const OP_TOP_UP = 0xd372158c;
const OP_GENESIS = 0x4d475247;
const OP_TRANSFER = 0xf8a7ea5;
const OP_BURN = 0x595f07bc;
const OP_INTERNAL_TRANSFER = 0x178d4519;
const SUPPLY = 1_000_000_000n * 1_000_000_000n;
const METADATA_URI = 'https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU';

const masterArtifact = JSON.parse(readFileSync('build/MgrJetton.compiled.json', 'utf8'));
const walletArtifact = JSON.parse(readFileSync('build/MgrJettonWallet.compiled.json', 'utf8'));
const masterCode = Cell.fromBoc(Buffer.from(masterArtifact.hex, 'hex'))[0];
const walletCode = Cell.fromBoc(Buffer.from(walletArtifact.hex, 'hex'))[0];
const blockchain = await Blockchain.create();
const treasury = await blockchain.treasury('mgr-treasury');

const metadata = beginCell().storeStringRefTail(METADATA_URI).endCell();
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
  async sendGenesis(provider, via, amount = SUPPLY, recipientAddress = treasury.address) {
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
      .storeAddress(recipientAddress)
      .storeCoins(toNano('0.25'))
      .storeRef(internalTransfer)
      .endCell();
    await provider.internal(via, { value: toNano('0.4'), body });
  },
  async sendMalformedGenesis(provider, via) {
    const body = beginCell()
      .storeUint(OP_GENESIS, 32)
      .storeUint(0, 64)
      .storeAddress(treasury.address) // deliberately truncated: missing amount and ref
      .endCell();
    await provider.internal(via, { value: toNano('0.4'), body });
  },
  async sendLegacyOpcode(provider, via, opcode) {
    const body = beginCell().storeUint(opcode, 32).storeUint(0, 64).endCell();
    await provider.internal(via, { value: toNano('0.05'), body });
  },
  async getJettonData(provider) {
    const result = await provider.get('get_jetton_data', []);
    return {
      totalSupply: result.stack.readBigNumber(),
      mintable: result.stack.readBoolean(),
      adminAddress: result.stack.readAddressOpt(),
      content: result.stack.readCell(),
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

// The master getter must expose TEP-64 on-chain content pointing to the
// permanent Arweave JSON, rather than a placeholder or mutable hosting URL.
const contentSlice = state.content.beginParse();
assert.equal(contentSlice.loadUint(8), 0, 'TEP-64 on-chain content must use the 0x00 prefix');
const metadataDictionary = contentSlice.loadDictDirect(
  Dictionary.Keys.Buffer(32),
  Dictionary.Values.Cell(),
);
const uriKey = createHash('sha256').update('uri').digest();
const uriValueCell = metadataDictionary.get(uriKey);
assert.ok(uriValueCell, 'TEP-64 metadata must contain a uri entry');
function readSnake(cell) {
  const slice = cell.beginParse();
  const bytes = slice.loadBuffer(Math.floor(slice.remainingBits / 8));
  const next = slice.remainingRefs > 0 ? slice.loadRef() : null;
  return next ? Buffer.concat([bytes, readSnake(next)]) : bytes;
}
const uriValueSlice = uriValueCell.beginParse();
assert.equal(uriValueSlice.loadUint(8), 0, 'TEP-64 uri value must use snake-data prefix');
const storedMetadataUri = readSnake(beginCell().storeSlice(uriValueSlice).endCell());
assert.equal(storedMetadataUri.toString('utf8'), METADATA_URI, 'master metadata URI must equal the permanent Arweave JSON URL');

// Unauthorized genesis must leave supply untouched.
const attacker = await blockchain.treasury('mgr-attacker');
await master.sendGenesis(attacker.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, 0n, 'a non-treasury sender must not issue MGR');

// A genesis payload with any amount other than the fixed 1e18 units is rejected.
await master.sendGenesis(treasury.getSender(), 1n);
state = await master.getJettonData();
assert.equal(state.totalSupply, 0n, 'genesis must reject a non-fixed supply amount');

// Even the treasury cannot direct the initial allocation to a different wallet.
await master.sendGenesis(treasury.getSender(), SUPPLY, attacker.address);
state = await master.getJettonData();
assert.equal(state.totalSupply, 0n, 'genesis must reject a recipient other than the treasury');

// Truncated TL-B payloads must abort without changing supply.
await master.sendMalformedGenesis(treasury.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, 0n, 'a truncated genesis payload must not issue MGR');

// Legacy mint/admin/upgrade/metadata mutation opcodes are no longer supported.
for (const opcode of [0x642b7d07, 0x6501f354, 0xfb88e119, 0x7431f221, 0x2508d66a, 0xcb862902]) {
  await master.sendLegacyOpcode(treasury.getSender(), opcode);
  state = await master.getJettonData();
  assert.equal(state.totalSupply, 0n, `legacy opcode 0x${opcode.toString(16)} must not issue tokens`);
}

await master.sendGenesis(treasury.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY, 'genesis issues exactly 1,000,000,000 MGR at 9 decimals');
assert.equal(state.mintable, false, 'master must remain non-mintable after genesis');
assert.equal(state.adminAddress, null, 'master must expose no administrator after genesis');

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

// A forged bounced message from an attacker must not roll back the genesis supply.
const forgedBounceBody = beginCell()
  .storeUint(0xffffffff, 32) // bounced-message prefix
  .storeUint(OP_INTERNAL_TRANSFER, 32)
  .storeUint(77, 64)
  .storeCoins(SUPPLY)
  .storeAddress(null)
  .storeAddress(null)
  .storeCoins(0n)
  .storeBit(0)
  .endCell();
const forgedBounceResult = await blockchain.sendMessage(internal({
  from: attacker.address,
  to: master.address,
  value: toNano('0.05'),
  body: forgedBounceBody,
  bounced: true,
}));
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY - burnAmount, 'a forged bounce from an attacker must not alter master supply');
assert.ok(
  forgedBounceResult.transactions.some((tx) => tx.description.type === 'generic' && tx.description.computePhase.type === 'vm' && tx.description.computePhase.exitCode !== 0),
  'the master must reject a bounced message from a sender other than the treasury Jetton wallet',
);

await master.sendGenesis(treasury.getSender());
state = await master.getJettonData();
assert.equal(state.totalSupply, SUPPLY - burnAmount, 'a repeated genesis call must not inflate supply after the burn');

// Exercise the real bounce path: use executable but incompatible code as the
// treasury Jetton wallet implementation so its first internal_transfer aborts.
// The bounced message must come from the calculated treasury Jetton wallet
// address and roll back the one-time genesis issuance.
const bounceBlockchain = await Blockchain.create();
const bounceTreasury = await bounceBlockchain.treasury('mgr-bounce-treasury');
const bounceData = beginCell()
  .storeCoins(0n)
  .storeBit(0)
  .storeAddress(bounceTreasury.address)
  .storeAddress(null)
  .storeRef(masterCode) // deliberately incompatible wallet code
  .storeRef(metadata)
  .endCell();
const bounceInit = { code: masterCode, data: bounceData };
const bounceAddress = contractAddress(0, bounceInit);
const bounceMaster = bounceBlockchain.openContract({
  address: bounceAddress,
  init: bounceInit,
  async sendDeploy(provider, via) {
    await provider.internal(via, {
      value: toNano('0.05'),
      body: beginCell().storeUint(OP_TOP_UP, 32).storeUint(0, 64).endCell(),
    });
  },
  async sendGenesis(provider, via) {
    const internalTransfer = beginCell()
      .storeUint(OP_INTERNAL_TRANSFER, 32)
      .storeUint(0, 64)
      .storeCoins(SUPPLY)
      .storeAddress(null)
      .storeAddress(null)
      .storeCoins(0n)
      .storeBit(0)
      .endCell();
    const body = beginCell()
      .storeUint(OP_GENESIS, 32)
      .storeUint(0, 64)
      .storeAddress(bounceTreasury.address)
      .storeCoins(toNano('0.25'))
      .storeRef(internalTransfer)
      .endCell();
    return await provider.internal(via, { value: toNano('0.4'), body });
  },
  async getJettonData(provider) {
    const result = await provider.get('get_jetton_data', []);
    return { totalSupply: result.stack.readBigNumber() };
  },
});
await bounceMaster.sendDeploy(bounceTreasury.getSender());
await bounceMaster.sendGenesis(bounceTreasury.getSender());
const afterWalletBounce = await bounceMaster.getJettonData();
assert.equal(afterWalletBounce.totalSupply, 0n, 'a genuine bounce from the treasury Jetton wallet must roll back genesis supply');

console.log('MGR Jetton sandbox tests passed');
