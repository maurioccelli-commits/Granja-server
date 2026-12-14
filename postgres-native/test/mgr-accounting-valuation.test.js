import test from "node:test";
import assert from "node:assert/strict";
import { calculateSeedConversionNano, cropConfig } from "../application/mgr-accounting-operations.js";

test("MGR seed valuation uses shop price, never harvest reward", () => {
  const crops = [
    { id: 0, name: "Zanahoria", price: 120, reward: 120 },
    { id: 1, name: "Papa", price: 181, reward: 240 },
  ];
  const potato = cropConfig(crops, 1);
  assert.deepEqual(potato, { name: "Papa", price: 181 });
  assert.equal(calculateSeedConversionNano({
    qty: 1, seedPrice: potato.price, valuePerToken: 120000,
  }), 1508333n);
  assert.notEqual(
    calculateSeedConversionNano({ qty: 1, seedPrice: potato.price, valuePerToken: 120000 }),
    calculateSeedConversionNano({ qty: 1, seedPrice: 240, valuePerToken: 120000 }),
  );
});

test("MGR seed valuation scales by quantity and rounds half up to nano-MGR", () => {
  assert.equal(calculateSeedConversionNano({
    qty: 2, seedPrice: 120, valuePerToken: 120000,
  }), 2000000n);
  assert.equal(calculateSeedConversionNano({
    qty: 1, seedPrice: 1, valuePerToken: 3000000000,
  }), 1n);
});

test("MGR seed valuation rejects missing or invalid shop prices", () => {
  assert.throws(() => cropConfig([{ name: "Papa", reward: 240 }], 0), /precio/);
  assert.throws(() => calculateSeedConversionNano({
    qty: 0, seedPrice: 181, valuePerToken: 120000,
  }), /Parámetros/);
});
