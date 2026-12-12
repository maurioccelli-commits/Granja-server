import assert from "node:assert/strict";
import { Address, beginCell, contractAddress } from "@ton/core";
import {
  MGR_MAINNET_MASTER_CANDIDATE, MGR_MAINNET_SUPPLY_NANO,
  readMGRMainnetMaster,
} from "./mgr-mainnet-master-reader.js";

const treasury = Address.parse("UQDRSQTh9OLy0luFaZUZ4YOWBXHvolZ2NVrSOyOG5kpIQxZ1");
const master = Address.parse(MGR_MAINNET_MASTER_CANDIDATE);
const masterCode = beginCell().storeUint(0xabc, 12).endCell();
const walletCode = beginCell().storeUint(0xdef, 12).endCell();
const masterHash = masterCode.hash().toString("hex");
const walletHash = walletCode.hash().toString("hex");
const uri = "https://arweave.net/ouHQJ3pceFla9-Stzoa-44uI3TbKbtrs0Gw9TUHSSCU";
const metadata = beginCell().storeStringRefTail(uri).endCell();
const masterData = (supply, genesisDone) => beginCell()
  .storeCoins(supply).storeBit(genesisDone ? 1 : 0).storeAddress(treasury)
  .storeAddress(null).storeRef(walletCode).storeRef(metadata).endCell();
const treasuryWalletData = beginCell().storeUint(0, 4).storeCoins(0n).storeAddress(treasury).storeAddress(master).endCell();
const treasuryWalletAddress = contractAddress(0, { code: walletCode, data: treasuryWalletData });
const sliceBoc = (address) => beginCell().storeAddress(address).endCell().toBoc().toString("base64");
const cellStack = (cell) => ["cell", cell.toBoc().toString("base64")];
const sliceStack = (address) => ["slice", sliceBoc(address)];
const numStack = (value) => ["num", value];

function fakeFetchFor({ supply = 0n, genesisDone = false, masterState = "active", walletState = "uninitialized", walletBalance = supply, wrongTreasury = false, wrongMetadata = false, wrongWalletCode = false, mintable = 0n } = {}) {
  const actualData = beginCell().storeCoins(supply).storeBit(genesisDone ? 1 : 0)
    .storeAddress(wrongTreasury ? Address.parse("0:" + "1".repeat(64)) : treasury)
    .storeAddress(null).storeRef(wrongWalletCode ? beginCell().storeUint(0x123, 12).endCell() : walletCode)
    .storeRef(wrongMetadata ? beginCell().storeStringRefTail("https://invalid.example/metadata.json").endCell() : metadata).endCell();
  return async (url, options) => {
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    if (url.endsWith("/getAddressInformation")) {
      if (body.address === MGR_MAINNET_MASTER_CANDIDATE) {
        return { ok: true, json: async () => ({ ok: true, result: { state: masterState, code: masterCode.toBoc().toString("base64"), data: actualData.toBoc().toString("base64") } }) };
      }
      return { ok: true, json: async () => ({ ok: true, result: { state: walletState, code: walletState === "active" ? walletCode.toBoc().toString("base64") : null } }) };
    }
    assert.ok(url.endsWith("/runGetMethod"));
    if (body.method === "get_jetton_data") {
      return { ok: true, json: async () => ({ ok: true, result: { stack: [
        numStack("0x" + supply.toString(16)), numStack("0x" + mintable.toString(16)),
        sliceStack(null), cellStack(beginCell().storeUint(0, 8).endCell()), cellStack(walletCode),
      ] } }) };
    }
    if (body.method === "get_wallet_address") {
      assert.equal(body.stack[0][0], "slice");
      return { ok: true, json: async () => ({ ok: true, result: { stack: [sliceStack(treasuryWalletAddress)] } }) };
    }
    if (body.method === "get_wallet_data") {
      return { ok: true, json: async () => ({ ok: true, result: { stack: [
        numStack("0x" + walletBalance.toString(16)), sliceStack(treasury), sliceStack(master), cellStack(walletCode),
      ] } }) };
    }
    throw new Error("Unexpected mocked method " + body.method);
  };
}

const notDeployed = await readMGRMainnetMaster({ fetchImpl: fakeFetchFor({ masterState: "uninitialized" }) });
assert.equal(notDeployed.deployed, false);
assert.equal(notDeployed.state, "uninitialized");

const beforeGenesis = await readMGRMainnetMaster({ fetchImpl: fakeFetchFor(), expectedMasterCodeHash: masterHash, expectedWalletCodeHash: walletHash });
assert.equal(beforeGenesis.phase, "deployed_waiting_for_genesis");
assert.equal(beforeGenesis.verificationPassed, true);
assert.equal(beforeGenesis.metadataUriMatches, true);
assert.equal(beforeGenesis.treasuryMatches, true);
assert.equal(beforeGenesis.walletCodeMatches, true);
assert.equal(beforeGenesis.treasuryWalletChecks, true);
assert.equal(beforeGenesis.treasuryJettonWalletAddressMatches, true);

const afterGenesis = await readMGRMainnetMaster({
  fetchImpl: fakeFetchFor({ supply: MGR_MAINNET_SUPPLY_NANO, genesisDone: true, walletState: "active", walletBalance: MGR_MAINNET_SUPPLY_NANO }),
  expectedMasterCodeHash: masterHash, expectedWalletCodeHash: walletHash,
});
assert.equal(afterGenesis.phase, "genesis_detected");
assert.equal(afterGenesis.verificationPassed, true, JSON.stringify(afterGenesis, (_, v) => typeof v === "bigint" ? v.toString() : v));
assert.equal(afterGenesis.treasuryJettonBalanceNano, MGR_MAINNET_SUPPLY_NANO.toString());

for (const overrides of [
  { wrongTreasury: true }, { wrongMetadata: true }, { wrongWalletCode: true },
  { supply: 1n, genesisDone: true }, { mintable: 1n },
]) {
  const result = await readMGRMainnetMaster({ fetchImpl: fakeFetchFor(overrides), expectedMasterCodeHash: masterHash, expectedWalletCodeHash: walletHash });
  assert.equal(result.verificationPassed, false);
}

await assert.rejects(() => readMGRMainnetMaster({ fetchImpl: async () => ({ ok: false }) }), /TON Center Mainnet respondió con un error/);
console.log("MGR Mainnet full read-only master/treasury verification: OK");