import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Address, beginCell, Cell, contractAddress } from "@ton/core";

const output = JSON.parse(execFileSync(
  process.execPath,
  ["scripts/prepare-mgr-mainnet.js"],
  { encoding: "utf8" },
));

const treasury = "UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1";
const approvedMetadataUri = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
const supply = 1_000_000_000n * 1_000_000_000n;
const master = Address.parse(output.masterAddress);
const treasuryAddress = Address.parse(output.treasury);

assert.equal(output.network, "mainnet");
assert.equal(output.networkGlobalId, "-239");
assert.equal(output.treasury, treasury);
assert.equal(treasuryAddress.toRawString(), Address.parse(treasury).toRawString());
assert.equal(output.totalSupply, "1000000000");
assert.equal(output.decimals, 9);
assert.equal(BigInt(output.totalSupplyNanoUnits), supply);
assert.equal(output.mintable, false);
assert.equal(output.metadataUri, approvedMetadataUri, "Mainnet must retain the exact metadata URI already used by Testnet");
assert.ok(output.masterAddress.startsWith("UQ"), "non-bounceable TON Mainnet address must use the UQ friendly prefix");

const deploy = output.transactions.deploy;
const genesis = output.transactions.genesis;
assert.equal(Address.parse(deploy.to).toRawString(), master.toRawString());
assert.equal(Address.parse(genesis.to).toRawString(), master.toRawString());
assert.ok(deploy.stateInit, "deploy request must include StateInit");
assert.ok(!genesis.stateInit, "genesis request must not redeploy StateInit");

for (const [name, tx] of [["deploy", deploy], ["genesis", genesis]]) {
  const request = tx.tonConnectRequest;
  assert.equal(request.network, "-239", `${name} request must explicitly target TON Mainnet`);
  assert.equal(Address.parse(request.from).toRawString(), treasuryAddress.toRawString());
  assert.ok(Number.isInteger(request.validUntil) && request.validUntil > Math.floor(Date.now() / 1000));
  assert.equal(request.messages.length, 1);
  assert.equal(Address.parse(request.messages[0].address).toRawString(), master.toRawString());
  assert.equal(request.messages[0].amount, tx.amountNano);
  assert.equal(request.messages[0].payload, tx.payload);
  if (name === "deploy") assert.equal(request.messages[0].stateInit, deploy.stateInit);
  else assert.equal(request.messages[0].stateInit, undefined);
}

const stateInitCells = Cell.fromBoc(Buffer.from(deploy.stateInit, "base64"));
assert.equal(stateInitCells.length, 1);
const stateInitSlice = stateInitCells[0].beginParse();
assert.equal(stateInitSlice.loadBit(), false);
assert.equal(stateInitSlice.loadBit(), false);
const stateInitCode = stateInitSlice.loadMaybeRef();
const stateInitData = stateInitSlice.loadMaybeRef();
assert.equal(stateInitSlice.loadBit(), false);
assert.ok(stateInitCode && stateInitData);
assert.equal(contractAddress(0, { code: stateInitCode, data: stateInitData }).toRawString(), master.toRawString());

const dataSlice = stateInitData.beginParse();
assert.equal(dataSlice.loadCoins(), 0n);
assert.equal(dataSlice.loadBit(), false);
assert.equal(dataSlice.loadAddress().toRawString(), treasuryAddress.toRawString());
assert.equal(dataSlice.loadMaybeAddress(), null);
dataSlice.loadRef();
const metadataCell = dataSlice.loadRef();
const expectedMetadata = beginCell().storeStringRefTail(output.metadataUri).endCell();
assert.equal(metadataCell.hash().toString("hex"), expectedMetadata.hash().toString("hex"));

const deployPayload = Cell.fromBoc(Buffer.from(deploy.payload, "base64"))[0].beginParse();
assert.equal(deployPayload.loadUint(32), 0xd372158c);
const genesisPayload = Cell.fromBoc(Buffer.from(genesis.payload, "base64"))[0].beginParse();
assert.equal(genesisPayload.loadUint(32), 0x4d475247);
genesisPayload.loadUintBig(64);
assert.equal(genesisPayload.loadAddress().toRawString(), treasuryAddress.toRawString());
genesisPayload.loadCoins();
const internalTransfer = genesisPayload.loadRef().beginParse();
assert.equal(internalTransfer.loadUint(32), 0x178d4519, "genesis must use TEP-74 internal_transfer");
internalTransfer.loadUintBig(64);
assert.equal(internalTransfer.loadCoins(), supply, "genesis must transfer the exact fixed supply");
assert.equal(internalTransfer.loadMaybeAddress(), null, "genesis from_address must be addr_none");
assert.equal(internalTransfer.loadMaybeAddress(), null, "genesis response_address must be addr_none");
assert.equal(internalTransfer.loadCoins(), 0n, "genesis must not forward native TON to the owner");
assert.equal(internalTransfer.loadBit(), false, "genesis forward_payload must be empty");
assert.equal(internalTransfer.remainingBits, 0, "genesis internal_transfer must have no trailing bits");
assert.equal(internalTransfer.remainingRefs, 0, "genesis internal_transfer must have no trailing refs");
assert.equal(genesisPayload.remainingBits, 0, "genesis payload must have no trailing bits");
assert.equal(genesisPayload.remainingRefs, 0, "genesis payload must have no trailing refs");
assert.equal(deploy.amountNano, "50000000", "deploy attached amount must match the reviewed Testnet preparation flow");
assert.equal(genesis.amountNano, "350000000", "genesis attached amount must match the reviewed Testnet preparation flow");
assert.equal(output.attachedNativeAmounts.treasuryJettonWallet, "250000000", "treasury Jetton Wallet funding must match the reviewed Testnet preparation flow");

console.log(`MGR Mainnet deployment preparation tests passed; master address: ${output.masterAddress}`);
