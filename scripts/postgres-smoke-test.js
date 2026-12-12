import assert from "node:assert/strict";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.PG_TEST_URL;
if (!connectionString) throw new Error("Falta PG_TEST_URL: esta prueba solo debe ejecutarse contra PostgreSQL temporal de CI.");

const pool = new Pool({
  connectionString,
  max: 8,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 10000,
  application_name: "mini-granja-postgres-ci-smoke",
});

async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

try {
  const ping = await pool.query("SELECT current_database() AS db, version() AS version");
  assert.ok(ping.rows[0].db, "PostgreSQL debe identificar la base de prueba");

  await pool.query(`
    CREATE TEMP TABLE smoke_accounts (
      id integer PRIMARY KEY,
      balance_nano bigint NOT NULL CHECK (balance_nano >= 0)
    );
    CREATE TEMP TABLE smoke_ledger (
      reference text PRIMARY KEY,
      delta_nano bigint NOT NULL
    );
  `);

  const exactNano = "9007199254740993"; // supera Number.MAX_SAFE_INTEGER
  await pool.query("INSERT INTO smoke_accounts(id,balance_nano) VALUES(1,$1)", [exactNano]);
  const exact = await pool.query("SELECT balance_nano::text AS value FROM smoke_accounts WHERE id=1");
  assert.equal(exact.rows[0].value, exactNano, "BIGINT debe conservar exactitud sin pasar por Number");

  await withTransaction(async (client) => {
    await client.query("UPDATE smoke_accounts SET balance_nano = balance_nano + $1 WHERE id=1", ["7"]);
    await client.query("INSERT INTO smoke_ledger(reference,delta_nano) VALUES($1,$2)", ["commit-check", "7"]);
  });
  let row = await pool.query("SELECT balance_nano::text AS value FROM smoke_accounts WHERE id=1");
  assert.equal(row.rows[0].value, "9007199254741000");

  await assert.rejects(withTransaction(async (client) => {
    await client.query("UPDATE smoke_accounts SET balance_nano = balance_nano + 99 WHERE id=1");
    await client.query("INSERT INTO smoke_ledger(reference,delta_nano) VALUES($1,$2)", ["rollback-check", "99"]);
    throw new Error("interrupción simulada");
  }), /interrupción simulada/);
  row = await pool.query("SELECT balance_nano::text AS value FROM smoke_accounts WHERE id=1");
  assert.equal(row.rows[0].value, "9007199254741000", "ROLLBACK debe deshacer el saldo");
  const rolledBackLedger = await pool.query("SELECT 1 FROM smoke_ledger WHERE reference='rollback-check'");
  assert.equal(rolledBackLedger.rowCount, 0, "ROLLBACK debe deshacer también el asiento");

  await pool.query("INSERT INTO smoke_ledger(reference,delta_nano) VALUES('unique-check',1)");
  await assert.rejects(
    pool.query("INSERT INTO smoke_ledger(reference,delta_nano) VALUES('unique-check',1)"),
    (error) => error.code === "23505",
    "Las referencias económicas duplicadas deben rechazarse"
  );

  // Atomic SQL increments under contention: no lost updates.
  await pool.query("INSERT INTO smoke_accounts(id,balance_nano) VALUES(2,0)");
  await Promise.all(Array.from({ length: 100 }, () =>
    pool.query("UPDATE smoke_accounts SET balance_nano = balance_nano + 1 WHERE id=2")
  ));
  const concurrent = await pool.query("SELECT balance_nano::text AS value FROM smoke_accounts WHERE id=2");
  assert.equal(concurrent.rows[0].value, "100", "Las actualizaciones concurrentes no deben perderse");

  console.log("POSTGRESQL_CI_SMOKE_OK");
  console.log("Conexión, BIGINT exacto, commit, rollback, referencia única y 100 escrituras concurrentes: OK");
} finally {
  await pool.end();
}
