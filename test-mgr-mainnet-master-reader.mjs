import assert from "node:assert/strict";
import { beginCell, Cell } from "@ton/core";
import {
  MGR_MAINNET_MASTER_CANDIDATE,
  MGR_MAINNET_MASTER_CODE_HASH,
  MGR_MAINNET_SUPPLY_NANO,
  readMGRMainnetMaster,
} from "./mgr-mainnet-master-reader.js";

const code = beginCell().storeUint(0xabc, 12).endCell();
const codeBoc = code.toBoc().toString("base64");
const hash = code.hash().toString("hex");
const stack = [
  { type: "num", value: "0x0" },
  { type: "num", value: "0x0" },
  { type: "slice", value: "te6ccgEBAQEAAgAAAA==" },
  { type: "cell", value: "te6ccgEBAQEAAgAAAA==" },
  { type: "cell", value: "te6ccgEBAQEAAgAAAA==" },
];
function fakeFetchFor({ state = "active", supply = "0x0", mintable = "0x0", codeHash = hash } = {}) {
  const boc = codeHash === hash ? codeBoc : beginCell().storeUint(0xdef, 12).endCell().toBoc().toString("base64");
  return async (url, options) => {
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    if (url.endsWith("/getAddressInformation")) {
      assert.equal(body.address, MGR_MAINNET_MASTER_CANDIDATE);
      return { ok: true, json: async () => ({ ok: true, result: { state, code: boc } }) };
    }
    assert.ok(url.endsWith("/runGetMethod"));
    assert.equal(body.method, "get_jetton_data");
    const resultStack = stack.map((item, index) => index === 0
      ? { type: "num", value: supply }
      : index === 1 ? { type: "num", value: mintable } : item);
    return { ok: true, json: async () => ({ ok: true, result: { stack: resultStack } }) };
  };
}

const notDeployed = await readMGRMainnetMaster({ fetchImpl: fakeFetchFor({ state: "uninitialized" }) });
assert.equal(notDeployed.deployed, false);
assert.equal(notDeployed.state, "uninitialized");

const beforeGenesis = await readMGRMainnetMaster({ fetchImpl: fakeFetchFor() });
assert.equal(beforeGenesis.deployed, true);
assert.equal(beforeGenesis.codeHash, hash);
assert.equal(beforeGenesis.phase, "deployed_waiting_for_genesis");
assert.equal(beforeGenesis.verificationPassed, false); // mock hash is not the reviewed build hash

const goodCodeFetch = fakeFetchFor({ codeHash: MGR_MAINNET_MASTER_CODE_HASH });
const matching = await readMGRMainnetMaster({ fetchImpl: goodCodeFetch });
assert.equal(matching.codeMatches, true);
assert.equal(matching.verificationPassed, true);

const afterGenesis = await readMGRMainnetMaster({
  fetchImpl: fakeFetchFor({ codeHash: MGR_MAINNET_MASTER_CODE_HASH, supply: "0x" + MGR_MAINNET_SUPPLY_NANO.toString(16) }),
});
assert.equal(afterGenesis.phase, "genesis_detected");
assert.equal(afterGenesis.verificationPassed, true);

const wrongSupply = await readMGRMainnetMaster({
  fetchImpl: fakeFetchFor({ codeHash: MGR_MAINNET_MASTER_CODE_HASH, supply: "0x1" }),
});
assert.equal(wrongSupply.phase, "unexpected_supply");
assert.equal(wrongSupply.verificationPassed, false);

const mintable = await readMGRMainnetMaster({
  fetchImpl: fakeFetchFor({ codeHash: MGR_MAINNET_MASTER_CODE_HASH, mintable: "0x1" }),
});
assert.equal(mintable.mintabilityValid, false);
assert.equal(mintable.verificationPassed, false);

await assert.rejects(
  () => readMGRMainnetMaster({ fetchImpl: async () => ({ ok: false }) }),
  /TON Center Mainnet respondió con un error/,
);

console.log("MGR Mainnet read-only master reader: OK");
