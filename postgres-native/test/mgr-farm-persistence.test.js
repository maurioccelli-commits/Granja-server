import test from "node:test";
import assert from "node:assert/strict";
import { purchaseMgrFarmParcel } from "../domains/mgr-farm/persistence.js";

function fakePool({ balance = "1000000000", prior = [], owned = [] } = {}) {
  const state = { balance, prior, owned, statements: [], releases: 0 };
  const client = {
    async query(sql, values = []) {
      const normalized = sql.replace(/\\s+/g, " ").trim();
      state.statements.push(normalized);
      if (normalized.startsWith("BEGIN") || normalized === "COMMIT" || normalized === "ROLLBACK") return { rows: [] };
      if (normalized.startsWith("SELECT mgr_balance_nano")) return { rows: [{ balance_nano: state.balance }] };
      if (normalized.startsWith("SELECT player_id::text")) return { rows: state.prior };
      if (normalized.startsWith("SELECT 1 FROM mgr_farm_parcels")) return { rows: state.owned };
      if (normalized.startsWith("UPDATE players SET mgr_balance_nano")) {
        const cost = BigInt(values[1]);
        if (BigInt(state.balance) < cost) return { rows: [] };
        state.balance = (BigInt(state.balance) - cost).toString();
        return { rows: [{ balance_nano: state.balance }] };
      }
      if (normalized.startsWith("INSERT INTO mgr_ledger")) return { rows: [] };
      if (normalized.startsWith("INSERT INTO mgr_farm_parcels")) return { rows: [] };
      if (normalized.startsWith("INSERT INTO mgr_farm_ledger")) return { rows: [] };
      throw new Error("Unexpected SQL in test: " + normalized);
    },
    release() { state.releases += 1; },
  };
  return { state, connect: async () => client };
}

test("parcel purchase debits balance and writes both ledgers in one transaction", async () => {
  const pool = fakePool();
  const result = await purchaseMgrFarmParcel(pool, {
    playerId: 7, parcelNo: 1, priceNano: 250000000n, reference: "test-buy-0001", now: 123456,
  });
  assert.deepEqual(result, {
    purchased: true, duplicate: false, parcelNo: 1,
    priceNano: "250000000", balanceNano: "750000000",
  });
  assert.equal(pool.state.balance, "750000000");
  assert.equal(pool.state.statements.filter((sql) => sql.startsWith("INSERT INTO mgr_ledger")).length, 1);
  assert.equal(pool.state.statements.filter((sql) => sql.startsWith("INSERT INTO mgr_farm_parcels")).length, 1);
  assert.equal(pool.state.statements.filter((sql) => sql.startsWith("INSERT INTO mgr_farm_ledger")).length, 1);
  assert.equal(pool.state.statements.at(-1), "COMMIT");
  assert.equal(pool.state.releases, 1);
});

test("retry with the same reference is idempotent and does not debit twice", async () => {
  const pool = fakePool({
    balance: "750000000",
    prior: [{ player_id: "7", parcel_no: 1, price_nano: "250000000" }],
  });
  const result = await purchaseMgrFarmParcel(pool, {
    playerId: 7, parcelNo: 1, priceNano: 250000000n, reference: "test-buy-0001", now: 123457,
  });
  assert.equal(result.duplicate, true);
  assert.equal(pool.state.balance, "750000000");
  assert.equal(pool.state.statements.some((sql) => sql.startsWith("UPDATE players SET")), false);
  assert.equal(pool.state.statements.at(-1), "COMMIT");
});

test("insufficient balance rolls back without writing purchase records", async () => {
  const pool = fakePool({ balance: "100" });
  await assert.rejects(
    purchaseMgrFarmParcel(pool, {
      playerId: 7, parcelNo: 1, priceNano: 250n, reference: "test-buy-0002", now: 123458,
    }),
    /Saldo MGR insuficiente/,
  );
  assert.equal(pool.state.balance, "100");
  assert.equal(pool.state.statements.some((sql) => sql.startsWith("INSERT INTO mgr_ledger")), false);
  assert.equal(pool.state.statements.at(-1), "ROLLBACK");
  assert.equal(pool.state.releases, 1);
});
