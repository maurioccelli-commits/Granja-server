import assert from "node:assert/strict";
import pg from "pg";
import { readFile } from "node:fs/promises";
import { createPostgresDatabase } from "../src/db/postgres.js";
import { createPostgresIdempotencyStore } from "../src/db/postgres-idempotency-store.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para esta prueba.");

const database = createPostgresDatabase({ connectionString, max: 8, applicationName: "mini-granja-idempotency-ci" });
const pool = new pg.Pool({ connectionString, max: 2 });

try {
  const migration = await readFile(new URL("../src/db/migrations/002-operation-idempotency.sql", import.meta.url), "utf8");
  await pool.query(migration);
  await pool.query(`
    CREATE TABLE economic_test_accounts (player_id TEXT PRIMARY KEY, seed_balance BIGINT NOT NULL, mgr_balance BIGINT NOT NULL);
    CREATE TABLE economic_test_ledger (entry_key TEXT PRIMARY KEY, player_id TEXT NOT NULL, amount BIGINT NOT NULL);
    INSERT INTO economic_test_accounts VALUES ('player-1', 1000000000, 0);
  `);

  const store = createPostgresIdempotencyStore(database);
  let workCalls = 0;
  const convert = () => store.run({
    scope: "mgr.convert",
    key: "conversion-attempt-001",
    fingerprint: "player-1:1000000",
    work: async client => {
      workCalls++;
      const updated = await client.query(
        `UPDATE economic_test_accounts
         SET seed_balance = seed_balance - 1000000, mgr_balance = mgr_balance + 1000000
         WHERE player_id = 'player-1' AND seed_balance >= 1000000
         RETURNING seed_balance, mgr_balance`,
      );
      assert.equal(updated.rowCount, 1);
      await client.query(
        "INSERT INTO economic_test_ledger (entry_key, player_id, amount) VALUES ('conversion-attempt-001','player-1',1000000)"
      );
      return { playerId: "player-1", converted: "1000000", balance: updated.rows[0].mgr_balance.toString() };
    },
  });

  const [first, duplicate] = await Promise.all([convert(), convert()]);
  assert.equal(workCalls, 1, "Una clave concurrente debe ejecutar el efecto económico una sola vez");
  assert.equal(first.result.converted, "1000000");
  assert.equal([first, duplicate].filter(x => x.replayed).length, 1, "Exactamente una solicitud concurrente debe reutilizar el resultado guardado");
  assert.deepEqual(duplicate.result, first.result);
  const afterConvert = await pool.query("SELECT seed_balance::text, mgr_balance::text FROM economic_test_accounts WHERE player_id='player-1'");
  assert.deepEqual(afterConvert.rows[0], { seed_balance: "999000000", mgr_balance: "1000000" });
  const ledger = await pool.query("SELECT COUNT(*)::int AS n FROM economic_test_ledger");
  assert.equal(ledger.rows[0].n, 1);

  await assert.rejects(
    store.run({ scope: "mgr.convert", key: "conversion-attempt-001", fingerprint: "player-1:2000000", work: async () => ({}) }),
    error => error.code === "IDEMPOTENCY_KEY_REUSED",
  );
  assert.equal(workCalls, 1, "Una clave reutilizada con otro importe no debe ejecutar cambios");

  let rolledBackCalls = 0;
  await assert.rejects(store.run({
    scope: "mgr.withdraw",
    key: "withdraw-attempt-rollback",
    fingerprint: "player-1:250000",
    work: async client => {
      rolledBackCalls++;
      await client.query("UPDATE economic_test_accounts SET mgr_balance=mgr_balance-250000 WHERE player_id='player-1'");
      throw new Error("simulated withdrawal failure");
    },
  }), /simulated withdrawal failure/);
  const retry = await store.run({
    scope: "mgr.withdraw",
    key: "withdraw-attempt-rollback",
    fingerprint: "player-1:250000",
    work: async client => {
      rolledBackCalls++;
      await client.query("UPDATE economic_test_accounts SET mgr_balance=mgr_balance-250000 WHERE player_id='player-1'");
      return { withdrawalId: "withdrawal-1", reserved: "250000" };
    },
  });
  assert.equal(retry.replayed, false, "Una operación revertida debe poder reintentarse con la misma clave");
  assert.equal(rolledBackCalls, 2);

  let withdrawalEffects = 0;
  const withdraw = () => store.run({
    scope: "mgr.withdraw",
    key: "withdraw-attempt-concurrent",
    fingerprint: "player-1:125000",
    work: async client => {
      withdrawalEffects++;
      const result = await client.query(
        `UPDATE economic_test_accounts
         SET mgr_balance = mgr_balance - 125000
         WHERE player_id = 'player-1' AND mgr_balance >= 125000
         RETURNING mgr_balance::text`,
      );
      assert.equal(result.rowCount, 1);
      return { withdrawalId: "withdrawal-concurrent-1", reserved: "125000", balance: result.rows[0].mgr_balance };
    },
  });
  const [withdrawalA, withdrawalB] = await Promise.all([withdraw(), withdraw()]);
  assert.equal(withdrawalEffects, 1, "Dos solicitudes concurrentes de un mismo retiro deben producir una sola reserva");
  assert.equal(withdrawalA.result.withdrawalId, withdrawalB.result.withdrawalId);
  assert.equal([withdrawalA, withdrawalB].filter(x => x.replayed).length, 1);
  const afterWithdraw = await pool.query("SELECT mgr_balance::text FROM economic_test_accounts WHERE player_id='player-1'");
  assert.equal(afterWithdraw.rows[0].mgr_balance, "625000");


  // Different keys must still compete safely for the same available balance.
  const spend = key => store.run({
    scope: "mgr.withdraw",
    key,
    fingerprint: "player-1:400000",
    work: async client => {
      const result = await client.query(
        `UPDATE economic_test_accounts
         SET mgr_balance = mgr_balance - 400000
         WHERE player_id = 'player-1' AND mgr_balance >= 400000
         RETURNING mgr_balance::text`,
      );
      if (result.rowCount !== 1) {
        const error = new Error("INSUFFICIENT_BALANCE");
        error.code = "INSUFFICIENT_BALANCE";
        throw error;
      }
      return { reserved: "400000", balance: result.rows[0].mgr_balance };
    },
  });
  const competing = await Promise.allSettled([
    spend("withdraw-distinct-attempt-A"),
    spend("withdraw-distinct-attempt-B"),
  ]);
  assert.equal(competing.filter(x => x.status === "fulfilled").length, 1,
    "Dos intentos distintos no pueden gastar dos veces un saldo insuficiente para ambos");
  assert.equal(competing.filter(x => x.status === "rejected").length, 1);
  const afterCompetition = await pool.query(
    "SELECT mgr_balance::text FROM economic_test_accounts WHERE player_id='player-1'",
  );
  assert.equal(afterCompetition.rows[0].mgr_balance, "225000",
    "Solo debe reservarse una de las dos solicitudes con claves distintas");

  console.log("POSTGRESQL_IDEMPOTENCY_OK");
  console.log("Doble solicitud concurrente, replay, clave reutilizada con datos distintos y rollback: OK");
} finally {
  await pool.query("DROP TABLE IF EXISTS economic_test_ledger, economic_test_accounts, operation_idempotency").catch(() => {});
  await pool.end();
  await database.close();
}
