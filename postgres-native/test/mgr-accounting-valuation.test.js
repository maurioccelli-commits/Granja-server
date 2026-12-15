import test from "node:test";
import assert from "node:assert/strict";
import { calculateSeedConversionNano, cropConfig, exchangeMgrForSeeds } from "../application/mgr-accounting-operations.js";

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
    qty: 1, seedPrice: 2, valuePerToken: 3000000000,
  }), 1n);
});

test("MGR seed valuation rejects missing or invalid shop prices", () => {
  assert.throws(() => cropConfig([{ name: "Papa", reward: 240 }], 0), /precio/);
  assert.throws(() => calculateSeedConversionNano({
    qty: 0, seedPrice: 181, valuePerToken: 120000,
  }), /Parámetros/);
});


test("MGR spent on seeds is reserved in the prize fund in the same PostgreSQL transaction", async () => {
  const calls = [];
  const client = {
    async query(sql, args = []) {
      calls.push({ sql, args });
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rowCount: 0, rows: [] };
      if (sql.includes("SELECT state,mgr_balance_nano FROM players")) {
        return { rowCount: 1, rows: [{ state: { seeds: [0], seedLots: [{ eligible: 0, excluded: 0 }] }, mgr_balance_nano: "1000000" }] };
      }
      if (sql.includes("SELECT value FROM mgr_meta_nano")) {
        return { rowCount: 1, rows: [{ value: "1000000" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };
  const pool = { connect: async () => client };
  const result = await exchangeMgrForSeeds({
    pool, playerId: "77", crop: 0, qty: 1,
    crops: [{ name: "Zanahoria", price: 120 }],
    env: { MGR_VALUE_PER_TOKEN: "120000", MGR_MIN_CONVERT: "0.001" },
    now: 123456, reference: "prize-ref",
  });
  assert.equal(result.spentMGR, "0.001");
  const reserve = calls.find(call => call.sql.includes("INSERT INTO mgr_prize_fund_ledger"));
  assert.ok(reserve, "the prize reserve must be written");
  assert.deepEqual(reserve.args, [
    "1000000", "mgr_to_seed_77_prize-ref", "system:player_exchange", 123456,
    "Canje MGR por 1 × Zanahoria",
  ]);
  assert.ok(calls.findIndex(call => call.sql === "BEGIN") < calls.indexOf(reserve));
  assert.ok(calls.findIndex(call => call.sql === "COMMIT") > calls.indexOf(reserve));
});
