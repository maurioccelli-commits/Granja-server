import assert from "node:assert/strict";
import { getMGRExchangePool, simulateMGRExchangeQuote } from "./mgr-exchange.js";

const pool = await getMGRExchangePool();
assert.equal(pool.ok, true);
assert.equal(pool.network, "mainnet");
assert.equal(pool.pair, "MGR / GRAM");
assert.equal(String(pool.gramAssetKind).toLowerCase(), "ton");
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
assert.ok(Number(buy.forwardGasTON) > 0, "STON.fi debe informar forward_gas para evitar el default de 0,3 TON del SDK");
assert.ok(Number(buy.estimatedGasConsumptionTON) > 0, "STON.fi debe informar el consumo de gas estimado");
console.log("STON.fi live buy simulation:", buy.inputAmount, "GRAM →", buy.outputAmount, "MGR · minimum", buy.minOutputAmount);
console.log("STON.fi live gas:", { estimatedGasConsumptionTON: buy.estimatedGasConsumptionTON, forwardGasTON: buy.forwardGasTON, gasBudgetTON: buy.gasBudgetTON });

const sell = await simulateMGRExchangeQuote({ direction: "sell", amount: "1000" });
assert.equal(sell.poolAddress, pool.poolAddress);
assert.equal(sell.offerAddress, pool.tokenMGRAddress);
assert.equal(sell.askAddress, pool.tokenGRAMAddress);
assert.ok(Number(sell.outputAmount) > 0);
console.log("STON.fi live sell simulation:", sell.inputAmount, "MGR →", sell.outputAmount, "GRAM · minimum", sell.minOutputAmount);
