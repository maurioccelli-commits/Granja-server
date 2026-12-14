import assert from "node:assert/strict";
import { Address } from "@ton/ton";
import { MGR_MAINNET_DISTRIBUTION, MGR_MAINNET_MASTER, verifyMGRMainnetDistribution } from "./mgr-mainnet-distribution-audit.js";

process.env.TONCENTER_MAINNET_API_KEY = "test-key";
const master = Address.parse(MGR_MAINNET_MASTER);
const makeStack = (values) => {
  let index = 0;
  return {
    readAddress: () => values[index++],
    readBigNumber: () => values[index++],
  };
};
const clientFor = (balanceOverrides = {}) => ({
  async runMethod(_address, method) {
    if (method === "get_wallet_address") {
      const owner = Address.parse(MGR_MAINNET_DISTRIBUTION[ownerIndex++].owner);
      return { stack: makeStack([owner]) };
    }
    const item = MGR_MAINNET_DISTRIBUTION[dataIndex++];
    const owner = Address.parse(item.owner);
    const balance = BigInt(balanceOverrides[item.id] ?? item.expectedNano);
    return { stack: makeStack([balance, owner, master]) };
  },
});
let ownerIndex = 0, dataIndex = 0;
const ok = await verifyMGRMainnetDistribution({ clientFactory: () => clientFor() });
assert.equal(ok.ok, true);
assert.equal(ok.readOnly, true);
assert.equal(ok.results.length, 5);
assert.equal(ok.expectedTotalMGR, "1000000000");
assert.equal(ok.observedTotalMGR, "991500000");
assert.equal(ok.poolContributionMGR, "8500000");
assert.equal(ok.reconciledTotalMGR, "1000000000");
assert.equal(ok.supplyMatches, true);
assert.equal(ok.results.every((item) => item.ownerMatches && item.masterMatches && item.balanceMatchesAllocation), true);

ownerIndex = 0; dataIndex = 0;
const mismatch = await verifyMGRMainnetDistribution({
  clientFactory: () => clientFor({ prizes: "99000000000000000" }),
});
assert.equal(mismatch.ok, false);
assert.equal(mismatch.results.find((item) => item.id === "prizes").status, "balance_differs");
assert.equal(mismatch.balancesChanged, false);
assert.equal(mismatch.ledgerChanged, false);
assert.equal(mismatch.transactionsEnabled, false);

console.log("MGR Mainnet distribution audit tests passed: five matching balances and mismatch detection.");
