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
const master = Address.parse(output.masterAddress);
const treasuryAddress = Address.parse(output.treasury);

assert.equal(output.stage, "deploy_master_only");
assert.equal(output.network, "mainnet");
assert.equal(output.networkGlobalId, "-239");
assert.equal(output.treasury, treasury);
assert.equal(treasuryAddress.toRawString(), Address.parse(treasury).toRawString());
assert.equal(output.totalSupply, "1000000000");
assert.equal(output.decimals, 9);
assert.equal(output.mintable, false);
assert.equal(output.metadataUri, approvedMetadataUri, "Mainnet must retain the exact metadata URI already used by Testnet");
assert.ok(output.masterAddress.startsWith("UQ"), "non-bounceable TON Mainnet address must use the UQ friendly prefix");

const deploy = output.transaction;
const request = deploy.tonConnectRequest;
assert.equal(Address.parse(deploy.to).toRawString(), master.toRawString());
assert.ok(deploy.stateInit, "deploy request must include StateInit");
assert.equal(request.network, "-239", "request must explicitly target TON Mainnet");
assert.equal(Address.parse(request.from).toRawString(), treasuryAddress.toRawString());
assert.ok(Number.isInteger(request.validUntil) && request.validUntil > Math.floor(Date.now() / 1000));
assert.equal(request.messages.length, 1);
assert.equal(Address.parse(request.messages[0].address).toRawString(), master.toRawString());
assert.equal(request.messages[0].amount, deploy.amountNano);
assert.equal(request.messages[0].payload, deploy.payload);
assert.equal(request.messages[0].stateInit, deploy.stateInit);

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
assert.equal(deployPayload.loadUintBig(64), 0n);
assert.equal(deployPayload.remainingBits, 0);
assert.equal(deployPayload.remainingRefs, 0);
assert.equal(deploy.amountNano, "50000000", "deploy attached amount must match the reviewed Testnet preparation flow");

// Safety boundary: this stage must not even produce a Genesis request or payload.
assert.equal("genesis" in output, false);
assert.equal("genesis" in output.transaction, false);
assert.equal("transactions" in output, false);

console.log(`MGR Mainnet deploy-only preparation tests passed; master address: ${output.masterAddress}`);
