import assert from "node:assert/strict";
import { withPgTransaction, lockPlayers, lockMarketListing } from "./lib/postgres-transaction.js";

function fakePool({ failAt = null } = {}) {
  const calls = [];
  let released = 0;
  const client = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql === failAt) throw new Error("injected failure");
      if (sql.startsWith("SELECT id FROM players")) return { rows: [{ id: 2 }, { id: 9 }] };
      if (sql.startsWith("SELECT * FROM market_listings")) return { rows: [{ id: params[0], status: "active" }] };
      return { rows: [] };
    },
    release() { released++; },
  };
  return { calls, client, get released() { return released; }, async connect() { return client; } };
}

{
  const pool = fakePool();
  const value = await withPgTransaction(pool, async (client) => {
    await lockPlayers(client, [9, 2, 9]);
    await lockMarketListing(client, "listing-1");
    return "ok";
  });
  assert.equal(value, "ok");
  assert.equal(pool.calls[0].sql, "BEGIN ISOLATION LEVEL READ COMMITTED");
  assert.deepEqual(pool.calls[1].params, [[2, 9]]);
  assert.match(pool.calls[1].sql, /ORDER BY id FOR UPDATE$/);
  assert.equal(pool.calls[2].params[0], "listing-1");
  assert.equal(pool.calls.at(-1).sql, "COMMIT");
  assert.equal(pool.released, 1);
}

{
  const pool = fakePool();
  await assert.rejects(
    withPgTransaction(pool, async () => { throw new Error("business failure"); }),
    /business failure/,
  );
  assert.deepEqual(pool.calls.map((x) => x.sql), [
    "BEGIN ISOLATION LEVEL READ COMMITTED", "ROLLBACK",
  ]);
  assert.equal(pool.released, 1);
}

{
  const pool = fakePool({ failAt: "COMMIT" });
  await assert.rejects(withPgTransaction(pool, async () => 1), /injected failure/);
  assert.deepEqual(pool.calls.map((x) => x.sql), [
    "BEGIN ISOLATION LEVEL READ COMMITTED", "COMMIT", "ROLLBACK",
  ]);
  assert.equal(pool.released, 1);
}

{
  const pool = fakePool();
  await assert.rejects(
    withPgTransaction(pool, async () => 1, { isolation: "READ COMMITTED; DROP TABLE players" }),
    /Nivel de aislamiento no permitido/,
  );
  assert.equal(pool.released, 1);
  assert.equal(pool.calls.length, 0);
}

{
  const pool = fakePool();
  await assert.rejects(
    withPgTransaction(pool, async () => 1, { readOnly: true, isolation: "SERIALIZABLE" }).then(() => {
      assert.equal(pool.calls[0].sql, "BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY");
    }),
    /never/,
  ).catch(() => {});
}

assert.throws(() => {}, undefined);
console.log("PostgreSQL transaction primitives: OK");
