import assert from "node:assert/strict";
import pg from "pg";
import { drawPlayerRandom } from "../src/game/player-random.js";

const { Pool } = pg;
const url = process.env.PG_TEST_URL || process.env.DATABASE_URL;
if (!url) throw new Error("Falta PG_TEST_URL para la prueba PostgreSQL aislada.");

const pool = new Pool({ connectionString: url, max: 8 });
const seedA = "0123456789abcdef".repeat(4);
const seedB = "fedcba9876543210".repeat(4);

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_rng_transaction_test (
      player_id TEXT PRIMARY KEY,
      seed TEXT NOT NULL,
      counter BIGINT NOT NULL DEFAULT 0 CHECK (counter >= 0)
    )
  `);
  await pool.query("TRUNCATE player_rng_transaction_test");
  await pool.query(
    "INSERT INTO player_rng_transaction_test(player_id, seed) VALUES ($1,$2),($3,$4)",
    ["player-A", seedA, "player-B", seedB]
  );
}

async function transaction(playerId, { fail = false, pauseMs = 0 } = {}) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const selected = await client.query(
      "SELECT seed, counter::text AS counter FROM player_rng_transaction_test WHERE player_id=$1 FOR UPDATE",
      [playerId]
    );
    assert.equal(selected.rowCount, 1);
    let state = selected.rows[0];
    const draw = drawPlayerRandom(state, "animal:sick-threshold");
    if (pauseMs) await new Promise(resolve => setTimeout(resolve, pauseMs));
    await client.query(
      "UPDATE player_rng_transaction_test SET counter=$2 WHERE player_id=$1",
      [playerId, draw.nextState.counter]
    );
    if (fail) throw new Error("rollback simulado");
    await client.query("COMMIT");
    return draw.value;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  await migrate();

  let failedValue;
  await assert.rejects(async () => {
    // Reproduce the value that the transaction calculated before rolling back.
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const row = await client.query(
        "SELECT seed, counter::text AS counter FROM player_rng_transaction_test WHERE player_id=$1 FOR UPDATE",
        ["player-A"]
      );
      const draw = drawPlayerRandom(row.rows[0], "animal:sick-threshold");
      failedValue = draw.value;
      await client.query(
        "UPDATE player_rng_transaction_test SET counter=$2 WHERE player_id=$1",
        ["player-A", draw.nextState.counter]
      );
      throw new Error("rollback simulado");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }, /rollback simulado/);

  const afterRollback = await pool.query(
    "SELECT counter::text AS counter FROM player_rng_transaction_test WHERE player_id=$1",
    ["player-A"]
  );
  assert.equal(afterRollback.rows[0].counter, "0", "PostgreSQL rollback must restore the random counter");

  const retriedValue = await transaction("player-A");
  assert.equal(retriedValue, failedValue, "Retry must reproduce the exact random value after a real PostgreSQL rollback");

  const beforeConcurrent = await pool.query(
    "SELECT counter::text AS counter FROM player_rng_transaction_test WHERE player_id=$1",
    ["player-A"]
  );
  assert.equal(beforeConcurrent.rows[0].counter, "1");

  const concurrent = await Promise.all([
    transaction("player-A", { pauseMs: 30 }),
    transaction("player-A")
  ]);
  assert.notEqual(concurrent[0], concurrent[1], "Concurrent same-player transactions must consume distinct sequential draws");
  const afterConcurrent = await pool.query(
    "SELECT counter::text AS counter FROM player_rng_transaction_test WHERE player_id=$1",
    ["player-A"]
  );
  assert.equal(afterConcurrent.rows[0].counter, "3", "Both serialized operations must advance the counter once");

  const [a, b] = await Promise.all([
    transaction("player-A"),
    transaction("player-B")
  ]);
  assert.notEqual(a, b, "Different players must use independent random seeds");

  const counters = await pool.query(
    "SELECT player_id, counter::text AS counter FROM player_rng_transaction_test ORDER BY player_id"
  );
  assert.deepEqual(counters.rows, [
    { player_id: "player-A", counter: "4" },
    { player_id: "player-B", counter: "1" }
  ]);

  console.log("PLAYER_RANDOM_POSTGRES_TRANSACTION_OK");
  console.log("Rollback real, reintento idéntico, bloqueo por jugador y aislamiento entre jugadores: OK");
} finally {
  await pool.end();
}
