import assert from "node:assert/strict";
import pg from "pg";
import { createPostgresDatabase } from "../src/db/postgres.js";
import { createPostgresIdempotencyStore } from "../src/db/postgres-idempotency-store.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para esta prueba.");

const database = createPostgresDatabase({ connectionString, max: 8, applicationName: "mini-granja-idempotency-ci" });
const pool = new pg.Pool({ connectionString, max: 2 });

try {
  await pool.query(`
    CREATE TABLE operation_idempotency (
      id BIGSERIAL PRIMARY KEY,
      scope TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      request_fingerprint TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','completed')),
      response JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      completed_at TIMESTAMPTZ,
      CONSTRAINT operation_idempotency_scope_key UNIQUE (scope,idempotency_key),
      CONSTRAINT operation_idempotency_completion_check
        CHECK ((status='started' AND response IS NULL AND completed_at IS NULL)
            OR (status='completed' AND response IS NOT NULL AND completed_at IS NOT NULL))
    );
    CREATE TABLE economic_test_accounts (player_id TEXT PRIMARY KEY, seed_balance BIGINT NOT NULL, mgr_balance BIGINT NOT NULL);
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
      ).catch(async error => {
        if (error.code !== "42P01") throw error;
        await client.query("CREATE TABLE economic_test_ledger (entry_key TEXT PRIMARY KEY, player_id TEXT NOT NULL, amount BIGINT NOT NULL)");
        await client.query("INSERT INTO economic_test_ledger VALUES ('conversion-attempt-001','player-1',1000000)");
      });
      return { playerId: "player-1", converted: "1000000", balance: updated.rows[0].mgr_balance.toString() };
    },
  });

  // The first operation is intentionally simple and atomic; create ledger table
  // up front for all later checks.
  await pool.query("CREATE TABLE IF NOT EXISTS economic_test_ledger (entry_key TEXT PRIMARY KEY, player_id TEXT NOT NULL, amount BIGINT NOT NULL)");
  const [first, duplicate] = await Promise.all([convert(), convert()]);
  assert.equal(workCalls, 1, "Una clave concurrente debe ejecutar el efecto económico una sola vez");
  assert.equal(first.result.converted, "1000000");
  assert.equal(duplicate.replayed, true);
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

  console.log("POSTGRESQL_IDEMPOTENCY_OK");
  console.log("Doble solicitud concurrente, replay, clave reutilizada con datos distintos y rollback: OK");
} finally {
  await pool.query("DROP TABLE IF EXISTS economic_test_ledger, economic_test_accounts, operation_idempotency").catch(() => {});
  await pool.end();
  await database.close();
}
