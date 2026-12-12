import assert from "node:assert/strict";
import { getMGRExchangePool, simulateMGRExchangeQuote } from "./mgr-exchange.js";

const poolAddress = "EQCH-F-kqpy59cDG_3fwc8VQOhHXWLTRSmbVqYYm70wqOM0S";
const rawPoolResponse = await fetch("https://api.ston.fi/v1/pools/" + poolAddress);
const rawPool = (await rawPoolResponse.json()).pool;
const assetResponses = await Promise.all([rawPool.token0_address, rawPool.token1_address].map(async address => {
  const response = await fetch("https://api.ston.fi/v1/assets/" + address);
  const json = await response.json();
  return json.asset || json;
}));
console.log("Live pool asset metadata:", assetResponses.map(asset => ({
  symbol: asset.symbol, kind: asset.kind, contract_address: asset.contract_address, decimals: asset.decimals
})));
const pool = await getMGRExchangePool();
assert.equal(pool.ok, true);
assert.equal(pool.network, "mainnet");
assert.equal(pool.pair, "MGR / GRAM");
assert.equal(pool.mgrMasterVerified, true);
assert.ok(pool.reserveMGR > 0 && pool.reserveGRAM > 0);
assert.ok(pool.routerInfo.address && pool.routerInfo.routerType);
assert.ok([1, 2].includes(pool.routerVersion));
console.log("STON.fi live pool:", pool.poolAddress, "Router", pool.routerVersion + "." + pool.routerMinorVersion);
console.log("Reserves:", pool.reserveMGR, "MGR /", pool.reserveGRAM, "GRAM · fee", pool.totalFeePercent + "%");

const buy = await simulateMGRExchangeQuote({ direction: "buy", amount: "0.01" });
assert.equal(buy.poolAddress, pool.poolAddress);
assert.equal(buy.offerAddress, pool.tokenGRAMAddress);
assert.equal(buy.askAddress, pool.tokenMGRAddress);
assert.ok(Number(buy.outputAmount) > 0);
assert.ok(Number(buy.minOutputAmount) > 0);
assert.ok(Number.isFinite(buy.priceImpactPercent));
console.log("STON.fi live buy simulation:", buy.inputAmount, "GRAM →", buy.outputAmount, "MGR · minimum", buy.minOutputAmount);

const sell = await simulateMGRExchangeQuote({ direction: "sell", amount: "1000" });
assert.equal(sell.poolAddress, pool.poolAddress);
assert.equal(sell.offerAddress, pool.tokenMGRAddress);
assert.equal(sell.askAddress, pool.tokenGRAMAddress);
assert.ok(Number(sell.outputAmount) > 0);
console.log("STON.fi live sell simulation:", sell.inputAmount, "MGR →", sell.outputAmount, "GRAM · minimum", sell.minOutputAmount);
