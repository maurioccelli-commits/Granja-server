import assert from "node:assert/strict";
import { createPostgresDatabase } from "../src/db/postgres.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL es obligatorio para la prueba PostgreSQL aislada.");

const db = createPostgresDatabase({
  connectionString,
  max: 16,
  connectionTimeoutMillis: 10000,
  idleTimeoutMillis: 10000,
  applicationName: "mini-granja-postgres-concurrency-ci",
});
const stages = [100, 250, 500, 1000, 2000];

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)].toFixed(1));
}

try {
  await db.query("DROP TABLE IF EXISTS concurrency_accounts");
  await db.query("CREATE TABLE concurrency_accounts (id INTEGER PRIMARY KEY, balance BIGINT NOT NULL DEFAULT 0)");
  await db.query("INSERT INTO concurrency_accounts(id) SELECT generate_series(1, 2000)");
  const report = [];

  for (const count of stages) {
    await db.query("UPDATE concurrency_accounts SET balance = 0 WHERE id <= $1", [count]);

    // Many concurrent writes contend on the same row: none may be lost.
    const hotLatencies = [];
    const hotStart = performance.now();
    await Promise.all(Array.from({ length: count }, async () => {
      const start = performance.now();
      await db.query("UPDATE concurrency_accounts SET balance = balance + 1 WHERE id = 1");
      hotLatencies.push(performance.now() - start);
    }));
    const hotElapsed = performance.now() - hotStart;
    const hot = await db.query("SELECT balance::text AS value FROM concurrency_accounts WHERE id=1");
    assert.equal(hot.rows[0].value, String(count), `Se perdieron escrituras en fila compartida para ${count}`);

    // The same number of concurrent writes spread across independent players.
    const playerLatencies = [];
    const playerStart = performance.now();
    await Promise.all(Array.from({ length: count }, async (_, index) => {
      const start = performance.now();
      await db.query("UPDATE concurrency_accounts SET balance = balance + 1 WHERE id = $1", [index + 1]);
      playerLatencies.push(performance.now() - start);
    }));
    const playerElapsed = performance.now() - playerStart;
    const distributed = await db.query("SELECT COUNT(*)::int AS rows, SUM(balance)::text AS total FROM concurrency_accounts WHERE id <= $1", [count]);
    assert.equal(distributed.rows[0].rows, count);
    assert.equal(distributed.rows[0].total, String(count * 2), `Se perdieron escrituras distribuidas para ${count}`);

    report.push({
      simultaneousRequests: count,
      samePlayerRow: {
        batchMs: Number(hotElapsed.toFixed(1)),
        p95RequestMs: percentile(hotLatencies, 0.95),
        p99RequestMs: percentile(hotLatencies, 0.99),
        finalWrites: hot.rows[0].value,
      },
      differentPlayerRows: {
        batchMs: Number(playerElapsed.toFixed(1)),
        p95RequestMs: percentile(playerLatencies, 0.95),
        p99RequestMs: percentile(playerLatencies, 0.99),
        finalWrites: distributed.rows[0].total,
      },
    });
    console.log(`POSTGRES_CONCURRENCY_STAGE_OK ${count}`);
  }

  console.log("POSTGRESQL_CONCURRENCY_REPORT_START");
  console.log(JSON.stringify({
    environment: "PostgreSQL 16 efímero en GitHub Actions; nunca Railway ni datos reales",
    poolMax: 16,
    stages: report,
  }, null, 2));
  console.log("POSTGRESQL_CONCURRENCY_REPORT_END");
  console.log("POSTGRESQL_CONCURRENCY_OK");
} finally {
  await db.query("DROP TABLE IF EXISTS concurrency_accounts").catch(() => {});
  await db.close();
}
