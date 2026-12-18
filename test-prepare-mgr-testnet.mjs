import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Cell, Address, beginCell, contractAddress } from '@ton/core';

const output = JSON.parse(execFileSync(
  process.execPath,
  ['scripts/prepare-mgr-testnet.js'],
  { encoding: 'utf8' },
));

const treasury = '0QCigPbBdC6DKWyun2v_29Zrh1ye5WdbuAXkTgqsyJXgbx_u';
const network = '-3';
const supply = 1_000_000_000n * 1_000_000_000n;
const master = Address.parse(output.masterAddress);
const treasuryAddress = Address.parse(output.treasury);

assert.equal(output.network, 'testnet');
assert.equal(output.treasury, treasury);
assert.equal(treasuryAddress.toRawString(), Address.parse(treasury).toRawString());
assert.equal(output.totalSupply, '1000000000');
assert.equal(output.decimals, 9);
assert.equal(BigInt(output.totalSupplyNanoUnits), supply);
assert.equal(output.mintable, false);

const deploy = output.transactions.deploy;
const genesis = output.transactions.genesis;
assert.equal(Address.parse(deploy.to).toRawString(), master.toRawString());
assert.equal(Address.parse(genesis.to).toRawString(), master.toRawString());
assert.ok(deploy.stateInit, 'deploy request must include StateInit');
assert.ok(!genesis.stateInit, 'genesis request must not redeploy StateInit');

for (const [name, tx] of [['deploy', deploy], ['genesis', genesis]]) {
  const request = tx.tonConnectRequest;
  assert.equal(request.network, network, `${name} request must explicitly target TON Testnet`);
  assert.equal(Address.parse(request.from).toRawString(), treasuryAddress.toRawString());
  assert.ok(Number.isInteger(request.validUntil) && request.validUntil > Math.floor(Date.now() / 1000));
  assert.equal(request.messages.length, 1);
  assert.equal(Address.parse(request.messages[0].address).toRawString(), master.toRawString());
  assert.equal(request.messages[0].amount, tx.amountNano);
  assert.equal(request.messages[0].payload, tx.payload);
  if (name === 'deploy') assert.equal(request.messages[0].stateInit, deploy.stateInit);
  else assert.equal(request.messages[0].stateInit, undefined);
}

const stateInitCells = Cell.fromBoc(Buffer.from(deploy.stateInit, 'base64'));
assert.equal(stateInitCells.length, 1, 'deploy StateInit must be one valid BOC cell');
const stateInitSlice = stateInitCells[0].beginParse();
assert.equal(stateInitSlice.loadBit(), false, 'StateInit must not set split_depth');
assert.equal(stateInitSlice.loadBit(), false, 'StateInit must not set special');
const stateInitCode = stateInitSlice.loadMaybeRef();
const stateInitData = stateInitSlice.loadMaybeRef();
assert.equal(stateInitSlice.loadBit(), false, 'StateInit must not contain libraries');
assert.ok(stateInitCode && stateInitData, 'StateInit must include both contract code and data');
const derivedMaster = contractAddress(0, { code: stateInitCode, data: stateInitData });
assert.equal(derivedMaster.toRawString(), master.toRawString(), 'master address must match the prepared StateInit');
const dataSlice = stateInitData.beginParse();
assert.equal(dataSlice.loadCoins(), 0n, 'initial total supply must be zero before genesis');
assert.equal(dataSlice.loadBit(), false, 'genesis_done must start false');
assert.equal(dataSlice.loadAddress().toRawString(), treasuryAddress.toRawString(), 'genesis authority must be the treasury');
assert.equal(dataSlice.loadMaybeAddress(), null, 'no continuing administrator may be configured');
const walletCode = dataSlice.loadRef();
const metadataCell = dataSlice.loadRef();
assert.equal(dataSlice.remainingBits, 0);
assert.equal(dataSlice.remainingRefs, 0);
const expectedMetadata = beginCell().storeStringRefTail(output.metadataUri).endCell();
assert.equal(metadataCell.hash().toString('hex'), expectedMetadata.hash().toString('hex'), 'StateInit metadata URI cell must match the uploaded metadata JSON');
const expectedData = beginCell()
  .storeCoins(0n)
  .storeBit(0)
  .storeAddress(treasuryAddress)
  .storeAddress(null)
  .storeRef(walletCode)
  .storeRef(expectedMetadata)
  .endCell();
assert.equal(stateInitData.hash().toString('hex'), expectedData.hash().toString('hex'), 'StateInit data layout must match the contract wrapper configuration');
const deployPayload = Cell.fromBoc(Buffer.from(deploy.payload, 'base64'))[0].beginParse();
assert.equal(deployPayload.loadUint(32), 0xd372158c, 'deploy payload must use the contract top_up opcode');

const genesisPayload = Cell.fromBoc(Buffer.from(genesis.payload, 'base64'))[0].beginParse();
assert.equal(genesisPayload.loadUint(32), 0x4d475247, 'genesis payload must use the one-time genesis opcode');
genesisPayload.loadUintBig(64);
genesisPayload.loadAddress();
genesisPayload.loadCoins();
const internalTransfer = genesisPayload.loadRef().beginParse();
assert.equal(internalTransfer.loadUint(32), 0x178d4519, 'genesis must wrap a TEP-74 internal_transfer');
internalTransfer.loadUintBig(64);
assert.equal(internalTransfer.loadCoins(), supply, 'genesis must issue exactly the fixed initial supply');

console.log('MGR Testnet deployment preparation tests passed');
