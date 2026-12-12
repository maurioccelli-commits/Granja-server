import assert from "node:assert/strict";
import { calculateMGRExchangeQuote } from "./mgr-exchange.js";

const pool = { reserveMGR: 3_460_412, reserveGRAM: 5.90459, totalFeePercent: 0.2 };
const buy = calculateMGRExchangeQuote({ direction: "buy", amount: 1, pool });
assert.equal(buy.inputSymbol, "GRAM");
assert.equal(buy.outputSymbol, "MGR");
assert.ok(buy.output > 0 && buy.output < pool.reserveMGR);
assert.ok(buy.minOutput < buy.output);
assert.ok(buy.impactPercent > 0);

const sell = calculateMGRExchangeQuote({ direction: "sell", amount: 1000, pool });
assert.equal(sell.inputSymbol, "MGR");
assert.equal(sell.outputSymbol, "GRAM");
assert.ok(sell.output > 0 && sell.output < pool.reserveGRAM);
assert.ok(sell.feeInput > 0);
assert.throws(() => calculateMGRExchangeQuote({ direction: "buy", amount: 0, pool }), /cantidad válida/i);
console.log("MGR Exchange: cotizaciones orientativas y validaciones OK.");
