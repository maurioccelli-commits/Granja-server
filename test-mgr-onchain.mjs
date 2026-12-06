import assert from "node:assert/strict";
import { formatMGR } from "./mgr-onchain.js";

assert.equal(formatMGR(0n), "0");
assert.equal(formatMGR(1n), "0.000000001");
assert.equal(formatMGR(100_000_000n), "0.1");
assert.equal(formatMGR(1_000_000_000n), "1");
assert.equal(formatMGR(1_234_567_890_123n), "1234.567890123");

console.log("MGR on-chain balance formatting: OK");
